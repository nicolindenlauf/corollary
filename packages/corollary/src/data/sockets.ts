/**
 * What the viewer does to a sheet's settings, a socket each: it works out what the settings it
 * asks for are to become, from them as they are now (see SettingsSource), and emits that (see
 * SettingsRequest), for the app to write. Each does one thing: the app puts them together as its
 * controls do (e.g. one putting a column back and unsorting by it calls two, as one change).
 */
import type {
  FilterValue,
  ItemHandle,
  SettingPath,
  SettingsRequest,
  SettingsSource,
  SlotSettings,
  TableSettings,
} from "../api.ts";
import { moved, restored } from "../engine/positions.ts";
import { positionsOf, slotOrder } from "../engine/settings.ts";

import { slotInput } from "../engine/reads.ts";
import type { SheetSpec } from "../engine/spec.ts";

export type Sockets = ReturnType<typeof socketsOf>;

/** An item's sockets alike for a table's and a widget's (see ItemHandle): drawing its links
 * or not, moving its slots (see positions.ts), and averaging them. */
export type ItemSockets = Pick<
  ItemHandle<unknown, never>,
  "showLinks" | "move" | "resetPosition" | "average" | "useAverageInCalculations"
>;

export const socketsOf = (
  spec: SheetSpec,
  source: SettingsSource,
  emit: (request: SettingsRequest) => void,
) => {
  /** An item's sockets: `item` where its settings are, `order` its slots in their order (see
   * slotOrder), `first` the one it keeps first (see positions.ts), `slots` their settings now,
   * `at` where a slot's setting is. */
  const itemSockets = (
    item: readonly ["tables" | "widgets", string],
    order: string[],
    first: string | null,
    slots: () => Record<string, SlotSettings>,
    at: (slot: string, setting: keyof SlotSettings) => SettingPath,
  ): ItemSockets => {
    const emitPositions = (changed: Record<string, string>) =>
      emit(
        Object.entries(changed).map(([slot, position]) => ({
          path: at(slot, "position"),
          value: position,
        })),
      );
    return {
      showLinks: (on) => emit([{ path: [...item, "links"], value: on }]),
      move: (moving, after) =>
        emitPositions(moved(order, first, positionsOf(slots()), moving, after)),
      resetPosition: (slot) => emitPositions(restored(order, first, positionsOf(slots()), slot)),
      average: (slot, { past, future }) =>
        emit([
          { path: at(slot, "averagePast"), value: past },
          { path: at(slot, "averageFuture"), value: future },
        ]),
      useAverageInCalculations: (slot, on) =>
        emit([{ path: at(slot, "averageInCalculations"), value: on }]),
    };
  };
  const tableSockets = (table: string) => {
    const def = spec.tables.find((known) => known.id === table);
    if (def === undefined) throw new Error(`Unknown table ${table}`);
    const now = () => source.get().tables[table];
    const column = <K extends keyof TableSettings["columns"][string]>(
      id: string,
      setting: K,
      value: TableSettings["columns"][string][K],
    ) => emit([{ path: ["tables", table, "columns", id, setting], value }]);
    return {
      ...itemSockets(
        ["tables", table],
        slotOrder(def),
        def.labels,
        () => now().columns,
        (column, setting) => ["tables", table, "columns", column, setting],
      ),
      /** The width the viewer resized a column to; null: back to its start. */
      resize: (id: string, width: number | null) => column(id, "width", width),
      /** The columns sorted by, in order (as TanStack's sorting works them out). */
      sort: (sort: TableSettings["sort"]) =>
        emit([{ path: ["tables", table, "sort"], value: sort }]),
      /** Not sorted by a column any more; the others keep their order. */
      clearSort: (id: string) =>
        emit([
          {
            path: ["tables", table, "sort"],
            value: now().sort.filter((sort) => sort.id !== id),
          },
        ]),
      filter: (id: string, value: FilterValue | null) => column(id, "filter", value),
      useFilterInCalculations: (id: string, on: boolean) => column(id, "filterInCalculations", on),
      /** What the viewer entered into a column reading an input, by row: a row entered its
       * initial value is left out (it reads that anyway). */
      enter: (id: string, entered: Record<string, unknown>) => {
        const known = def.columns.find((column) => column.id === id);
        const input = known === undefined ? null : slotInput(known);
        if (input === null) throw new Error(`${table}.${id} reads no input`);
        const initial = JSON.stringify(input.initial);
        column(
          id,
          "input",
          Object.fromEntries(
            Object.entries(entered).filter(([, value]) => JSON.stringify(value) !== initial),
          ),
        );
      },
      /** The rows expanded unlike the table's start (as TanStack's expanding works them out). */
      toggle: (rows: string[]) => emit([{ path: ["tables", table, "toggled"], value: rows }]),
      /** Pins a row to the top, or unpins it. */
      pin: (row: string, pinned: boolean) =>
        emit([
          {
            path: ["tables", table, "pinned"],
            value: [...now().pinned.filter((key) => key !== row), ...(pinned ? [row] : [])],
          },
        ]),
    };
  };
  const widgetSockets = (widget: string) => {
    const def = spec.widgets.find((known) => known.id === widget);
    if (def === undefined) throw new Error(`Unknown widget ${widget}`);
    return {
      ...itemSockets(
        ["widgets", widget],
        slotOrder(def),
        null,
        () => source.get().widgets[widget].entries,
        (entry, setting) => ["widgets", widget, "entries", entry, setting],
      ),
      /** What the viewer entered into an entry reading an input. */
      enter: (entry: string, entered: unknown) =>
        emit([{ path: ["widgets", widget, "entries", entry, "input"], value: entered }]),
    };
  };
  /** Each item's sockets made once, as first asked for. */
  const once = <T>(make: (id: string) => T) => {
    const made = new Map<string, T>();
    return (id: string): T => {
      let of = made.get(id);
      if (of === undefined) made.set(id, (of = make(id)));
      return of;
    };
  };
  return {
    setAutoHide: (on: boolean) => emit([{ path: ["autoHide"], value: on }]),
    /** A table's sockets. */
    table: once(tableSockets),
    /** A widget's sockets. */
    widget: once(widgetSockets),
  };
};
