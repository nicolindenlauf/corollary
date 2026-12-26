/**
 * What a table's handle and a widget's have alike (see api.ts's ItemHandle): their links drawn
 * or not, their slots arranged by the settings (see positions.ts), moved and averaged by their
 * sockets; the sheet
 * they follow (the one calculating now) and the settings, their state worked out again once
 * either changes (see `schedule`); and their cells, following that sheet (see CellHandleImpl).
 */
import type {
  AverageWindow,
  GroupRun,
  GroupState,
  ItemHandle,
  ItemLoads,
  SettingsSource,
  SlotDef,
  SlotSettings,
} from "../api.ts";
import type { Sheet } from "../compute/sheet.ts";
import type { ItemSockets } from "../data/sockets.ts";
import type { ValuePlace } from "../engine/graph.ts";
import { type Arranged, arrange } from "../engine/positions.ts";
import { positionsOf } from "../engine/settings.ts";
import type { ItemGroups } from "../engine/spec.ts";

import { CellHandleImpl, type CellOwner } from "./cell.ts";
import { Emitter } from "./handle.ts";
import type { LastValues } from "./last.ts";

/** No slots (or rows): one list for all, so states keeping it stay the same. */
export const NONE: string[] = [];

/** An item's slots as their settings arrange them (see positions.ts): `original` in their
 * order (see slotOrder), `first` the one it keeps first, if any. */
export const arrangedOf = (
  original: string[],
  first: string | null,
  slots: Record<string, SlotSettings>,
): Arranged => arrange(original, first, positionsOf(slots));

/** The slots auto-hiding leaves out whatever their values: those the page marks (see
 * SlotDef.autoHidden); none with it off. */
export const markedOf = (slots: SlotDef[], autoHide: boolean): string[] =>
  autoHide ? slots.filter((slot) => slot.autoHidden).map((slot) => slot.id) : NONE;

/** What auto-hiding decided last of each of an item's slots, or of a table's rows (see
 * SheetSettings.autoHide): whether it shows nothing. Each is kept while what decides it is
 * still calculating, after a change too (the new sheet's values decide again once there), so
 * nothing comes and goes as they do; one never decided shows. */
export class Decided {
  private readonly empty = new Map<string, boolean>();

  /** A copy, of those `has` says. */
  of(has: (key: string) => boolean): Decided {
    const copy = new Decided();
    copy.decide([...this.empty].filter(([key]) => has(key)));
    return copy;
  }

  /** Takes what is known now (see rows.ts's emptyRows), one not known yet (null) keeping its
   * last decision: whether any decision changed. */
  decide(known: Iterable<[string, boolean | null]>): boolean {
    let changed = false;
    for (const [key, empty] of known) {
      if (empty === null || this.empty.get(key) === empty) continue;
      this.empty.set(key, empty);
      changed = true;
    }
    return changed;
  }

  /** Whether it is left out: decided last to show nothing. */
  has(key: string): boolean {
    return this.empty.get(key) === true;
  }

  /** Forgets every decision (auto-hiding turned off): whether there were any. */
  clear(): boolean {
    const had = this.empty.size > 0;
    this.empty.clear();
    return had;
  }
}

/** A slot in no group. */
export const NO_GROUPS: GroupState[] = [];
const NO_RUNS: GroupRun[][] = [];

/** The groups over `slots` (an item's, in their order), as its state carries them (see
 * TableState.groups): a row for each level of groups any of them is in, the outermost first,
 * each the slots' runs in order. A run goes on while the next slot is in the same group at
 * that level under the same groups above, or in none there under the same groups above. */
export const groupRuns = (slots: readonly string[], groupsOf: ItemGroups): GroupRun[][] => {
  const paths = slots.map((slot) => groupsOf.get(slot) ?? NO_GROUPS);
  const levels = Math.max(0, ...paths.map((path) => path.length));
  if (levels === 0) return NO_RUNS;
  return Array.from({ length: levels }, (_, level) => {
    const runs: GroupRun[] = [];
    let last: string | null = null;
    slots.forEach((slot, index) => {
      const path = paths[index];
      const key = JSON.stringify([path.slice(0, level).map((group) => group.id), path[level]?.id]);
      if (key === last) runs[runs.length - 1].slots.push(slot);
      else runs.push({ group: path[level] ?? null, slots: [slot] });
      last = key;
    });
    return runs;
  });
};

/** An item's groups as its state carries them (see TableState.groups and hiddenGroups): over
 * the slots shown (but those left out, see TableState.leftOut) and over those hidden. */
export const arrangedGroups = (
  arranged: Arranged,
  leftOut: readonly string[],
  groupsOf: ItemGroups,
): { groups: GroupRun[][]; hiddenGroups: GroupRun[][] } => ({
  groups: groupRuns(
    arranged.shown.filter((slot) => !leftOut.includes(slot)),
    groupsOf,
  ),
  hiddenGroups: groupRuns(arranged.hidden, groupsOf),
});

/** Whether two lists hold the same items in the same order (a state's, to keep it). */
export const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, i) => item === b[i]);

/** Whether two of an item's states read the same of what its sheet loads. */
export const sameLoads = (a: ItemLoads, b: ItemLoads) =>
  sameList(a.tables, b.tables) && sameList(a.data, b.data);

/** `S` its state, `E` its events besides "slots", `K` its sockets (an item's and its own). */
export abstract class ItemHandleImpl<
  S,
  E extends string,
  K extends ItemSockets = ItemSockets,
> implements ItemHandle<S, E> {
  protected readonly events = new Emitter<E | "slots">();
  readonly on = this.events.on;
  readonly subscribe = this.events.subscribe;
  protected readonly source: SettingsSource;
  protected readonly sockets: K;
  /** The sheet it follows: the one calculating now (see `attach`). */
  protected sheet: Sheet | null = null;
  private stopSettings: (() => void) | null = null;
  private scheduled = false;
  /** Told when the sheet it follows changes: its cells follow it. */
  private readonly sheets = new Emitter<"sheet">();
  /** What its cells follow (see CellOwner). */
  protected readonly owner: CellOwner;

  /** Where the values of one of its slots are. */
  private readonly placeOf: (slot: string) => ValuePlace;
  /** Its cells (see CellHandleImpl), by row (a widget's: its one, see ONE_ROW) and slot: each kept
   * as long as it is. */
  private readonly cells = new Map<string, Map<string, CellHandleImpl>>();

  constructor(
    source: SettingsSource,
    sockets: K,
    last: LastValues,
    placeOf: (slot: string) => ValuePlace,
  ) {
    this.source = source;
    this.sockets = sockets;
    this.placeOf = placeOf;
    this.owner = {
      sheet: () => this.sheet,
      onSheet: (listener) => this.sheets.on("sheet", listener),
      last,
    };
  }

  /** A row's cell of a slot, made once. */
  protected cellAt(row: string, def: SlotDef): CellHandleImpl {
    let ofRow = this.cells.get(row);
    if (ofRow === undefined) this.cells.set(row, (ofRow = new Map()));
    let cell = ofRow.get(def.id);
    if (cell === undefined) {
      cell = new CellHandleImpl(this.owner, { def, place: this.placeOf(def.id), row });
      ofRow.set(def.id, cell);
    }
    return cell;
  }

  abstract readonly get: () => S;

  /** Works its state out again, of the sheet followed and the settings as they are now. */
  protected abstract refresh(): void;

  /** Starts following `sheet` (its own listening to it). */
  protected abstract follow(sheet: Sheet): void;

  /** Stops following its sheet (its own listening to it). */
  protected abstract unfollow(): void;

  readonly showLinks = (on: boolean) => this.sockets.showLinks(on);
  readonly move = (slots: string[], after: string) => this.sockets.move(slots, after);
  readonly resetPosition = (slot: string) => this.sockets.resetPosition(slot);
  readonly average = (slot: string, window: AverageWindow) => this.sockets.average(slot, window);
  readonly useAverageInCalculations = (slot: string, on: boolean) =>
    this.sockets.useAverageInCalculations(slot, on);

  /** Follows `sheet` (the sheet calculating now), and the settings, until detached. */
  attach(sheet: Sheet) {
    this.sheet = sheet;
    this.stopSettings ??= this.source.subscribe(() => this.schedule());
    this.follow(sheet);
    this.sheets.emit("sheet");
  }

  /** No longer follows its sheet or the settings (its state stays as it was). */
  detach() {
    this.unfollow();
    this.stopSettings?.();
    this.stopSettings = null;
    this.sheet = null;
  }

  /** Works its state out again once what it is worked out from has changed (several changes
   * at once, e.g. a request writing several settings, once). */
  protected schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.sheet !== null) this.refresh();
    });
  }
}
