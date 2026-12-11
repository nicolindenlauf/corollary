/**
 * A value's history handle (see handle.ts): its observations as its kind's chart draws them
 * (see KindFacts.chart), from the sheet calculating now. While it is subscribed to, what it
 * shows of other observations than the current is calculated for it (see Sheet.charting), and
 * let go of once it no longer is (or it follows another sheet).
 */
import type {
  Breakdown,
  ChartVariant,
  Field,
  HistoryHandle,
  HistorySeries,
  HistoryState,
  HistoryTarget,
  SlotDef,
} from "../api.ts";
import { Failed } from "../engine/failed.ts";
import {
  byPartOrder,
  cellValue,
  columnSortKey,
  fieldOf,
  itemsOf,
  partKindOf,
} from "../engine/filters.ts";
import type { SheetGraph } from "../engine/graph.ts";
import { kindOf } from "../engine/kinds.ts";
import { ONE_ROW } from "../engine/keys.ts";

import { PENDING, type Sheet, type ShownHistory } from "../compute/sheet.ts";

import { type CellOwner, cellStateOf, SheetFollower } from "./cell.ts";

/** The fields telling a list's items apart (see Field's role: `key`, `groups`), in
 * order: what a list's line is drawn for (see HistorySeries.item). */
export const itemKeys = (def: SlotDef): Field[] =>
  (def.fields ?? []).filter((field) => field.role === "key" || field.role === "groups");

const numberOrNull = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** Where a history's values are in a sheet (see Sheet.shownHistory). */
type Source = {
  history: (sheet: Sheet, chart: object) => ShownHistory;
  current: (sheet: Sheet) => unknown;
  shows: (sheet: Sheet) => boolean;
};

export class HistoryHandleImpl extends SheetFollower implements HistoryHandle {
  private readonly def: SlotDef;
  private readonly chart: ChartVariant;
  private readonly source: Source;
  private stopValues: (() => void) | null = null;
  /** The sheet calculating its observations for it now (see Sheet.charting). */
  private charted: Sheet | null = null;
  /** Its state as last worked out, and of which sheet's values: the same object while those
   * stay the same. */
  private last: { sheet: Sheet; version: number; state: HistoryState } | null = null;

  constructor(owner: CellOwner, graph: SheetGraph, at: HistoryTarget) {
    super(owner);
    // A widget's entry is its one row's (see ONE_ROW).
    const [place, row] =
      "widget" in at
        ? [{ widget: at.widget, entry: at.entry }, ONE_ROW]
        : [{ table: at.table, column: at.column }, at.row];
    this.def = graph.defOf(place);
    this.source = {
      history: (sheet, chart) => sheet.shownHistory(place, row, chart),
      current: (sheet) => sheet.value(place, row),
      shows: (sheet) => sheet.showsHistory(place, row),
    };
    const chart = kindOf(this.def.kind).chart;
    if (chart === null) throw new Error(`${this.def.id} has no history to chart`);
    this.chart = chart;
  }

  readonly get = (): HistoryState => {
    const sheet = this.owner.sheet();
    if (sheet === null) {
      if (this.last === null) throw new Error(`${this.def.id}'s history follows no sheet`);
      return this.last.state;
    }
    const version = sheet.getVersion();
    const { last } = this;
    if (last !== null && last.sheet === sheet && last.version === version) return last.state;
    const state = this.stateOf(sheet);
    this.last = { sheet, version, state };
    return state;
  };

  private stateOf(sheet: Sheet): HistoryState {
    const { def } = this;
    const { observations, complete } = this.source.history(sheet, this);
    const raw = this.source.current(sheet);
    const current = cellStateOf(def, raw, this.source.shows(sheet));
    const common = { def, current, currentAt: sheet.current, complete };
    if (this.chart === "own")
      return {
        ...common,
        chart: "own",
        observations: observations.flatMap(({ at, value }) =>
          value === PENDING || value instanceof Failed || value === null || value === undefined
            ? []
            : [{ at, value }],
        ),
      };
    // An observation whose value is pending or failed has none to draw.
    const values = observations.map(({ value }) =>
      value === PENDING || value instanceof Failed ? null : cellValue(def, value),
    );
    const { chart } = this;
    return {
      ...common,
      chart,
      kind:
        chart === "parts"
          ? partKindOf(def)
          : chart === "items" || chart === "sorted"
            ? sortFieldOf(def).kind
            : def.kind,
      at: observations.map((observation) => observation.at),
      series: seriesOf(def, chart, values),
      // A breakdown's parts adding up (a list's items too): stacked, their top its total.
      stacked: (chart === "parts" && def.partSummary !== "largest") || chart === "items",
    };
  }

  /** Has the sheet followed now calculate its observations for it, and hears its values (any
   * value: its observations' come in one by one; its event: one arrived, or the sheet it follows
   * changed). */
  protected follow() {
    const sheet = this.owner.sheet();
    if (sheet === this.charted) return;
    this.unfollow();
    if (sheet === null) return;
    sheet.charting(this);
    this.stopValues = sheet.subscribe(() => this.tell());
    this.charted = sheet;
  }

  protected unfollow() {
    this.stopValues?.();
    this.stopValues = null;
    this.charted?.unchart(this);
    this.charted = null;
  }
}

/** The lines a value's history chart draws (see ChartVariant), from its value at each
 * observation: a number itself, its kind's lines (see KindFacts.lines), a breakdown's parts in
 * their order, a list's items (see itemSeries), a record's sort field. */
const seriesOf = (
  def: SlotDef,
  chart: Exclude<ChartVariant, "own">,
  values: unknown[],
): HistorySeries[] => {
  switch (chart) {
    case "line":
      return [{ id: def.id, values: values.map(numberOrNull) }];
    case "lines": {
      const { lines } = kindOf(def.kind);
      if (lines === undefined) throw new Error(`Kind ${def.kind} charted as lines names none`);
      const each = values.map((value) =>
        value === null || value === undefined ? {} : lines(value as never),
      );
      const ids = [...new Set(each.flatMap((one) => Object.keys(one)))];
      return ids.map((id) => ({ id, values: each.map((one) => numberOrNull(one[id] ?? null)) }));
    }
    case "parts": {
      const parts = [
        ...new Set(
          values.flatMap((value) =>
            value === null || value === undefined ? [] : Object.keys((value as Breakdown).numbers),
          ),
        ),
      ].sort(byPartOrder(def));
      return parts.map((id) => ({
        id,
        values: values.map((value) =>
          numberOrNull((value as Breakdown | null)?.numbers[id] ?? null),
        ),
      }));
    }
    case "items":
      return itemSeries(def, values);
    case "sorted":
      return [
        {
          id: def.sortField!,
          values: values.map((value) => numberOrNull(columnSortKey(def, value))),
        },
      ];
  }
};

/** What a list or record charted sorts by (see SheetGraph.hasHistory). */
const sortFieldOf = (def: SlotDef): Field => {
  const field = def.sortField === undefined ? null : fieldOf(def, def.sortField);
  if (field === null) throw new Error(`${def.id} has no sort field to chart`);
  return field;
};

/** A list's lines (see the "items" chart): one for each of its items, told apart by the fields
 * telling them apart (see itemKeys); each the item's sort field at each observation (none of it
 * where the list hasn't the item), so they stack to what the list sorts by. */
const itemSeries = (def: SlotDef, values: unknown[]): HistorySeries[] => {
  const keys = itemKeys(def);
  const sorted = sortFieldOf(def);
  const lines = new Map<string, HistorySeries & { values: (number | null)[] }>();
  values.forEach((value, at) => {
    // An observation without a value (pending, failed or none) has no items: a gap in each line.
    if (value === null || value === undefined) return;
    for (const item of itemsOf(def.kind, value)) {
      const read = keys.map((field) => field.read(item as never));
      const id = JSON.stringify(read);
      let line = lines.get(id);
      if (!line) {
        line = {
          id,
          item: read,
          values: values.map((one) => (one === null || one === undefined ? null : 0)),
        };
        lines.set(id, line);
      }
      line.values[at] = (line.values[at] ?? 0) + (numberOrNull(sorted.read(item as never)) ?? 0);
    }
  });
  return [...lines.values()];
};
