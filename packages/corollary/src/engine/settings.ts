/**
 * The viewer's settings of a sheet. The app keeps them (e.g. in its store) and hands them in
 * (SettingsSource), read only; the engine's sockets ask what some are to become
 * (SettingsRequest), and the app writes that; it may write them itself too (e.g. resetting
 * one). Each leaf is one setting, at a path (see SettingPath), with its default from the sheet
 * (see defaultsOf). Only what calculations read (see calcSettingsOf: filters and averages used
 * in them, rows pinned, inputs) calculates anything again.
 */
import type {
  AnyRow,
  AverageWindow,
  FilterValue,
  SettingPath,
  SettingsByPath,
  SettingsRequest,
  SettingsSource,
  SheetSettings,
  SlotSettings,
} from "../api.ts";
import { isActive } from "./filters.ts";
import type { SheetGraph } from "./graph.ts";
import { columnKey, entryKey } from "./keys.ts";
import { tellAll } from "./listeners.ts";
import { originalPosition } from "./positions.ts";
import { slotInput } from "./reads.ts";
import type { SheetSpec, TableSpec, WidgetSpec } from "./spec.ts";

/** What calculations read of a sheet's settings (see calcSettingsOf), by slot
 * (see slotKey): the filters used in calculations, by column (only those filtering anything),
 * and each slot's average. A filter not used in calculations only hides rows; one used in
 * calculations also leaves the rows it hides out of every widget reading their table. */
export type CalcSettings = {
  filters: Record<string, FilterValue | undefined>;
  /** By slot: the observations its value is averaged over (see averageOf), and whether the
   * average is used in calculations (else it is only shown). */
  average: Record<string, AverageWindow>;
  averageCalc: Record<string, boolean>;
};

/** Settings as `request` leaves them, the rest the same objects: for an app keeping them as
 * they are (e.g. in memory, see README.md); one keeping them its own way writes each path
 * itself. A path the settings have no setting at is refused. */
export const withRequest = (settings: SheetSettings, request: SettingsRequest): SheetSettings =>
  request.reduce((left, { path, value }) => {
    const set = (at: Record<string, unknown>, step: number): Record<string, unknown> => {
      const name = path[step];
      if (!Object.hasOwn(at, name)) throw new Error(`No setting at ${path.join("/")}`);
      return {
        ...at,
        [name]:
          step === path.length - 1 ? value : set(at[name] as Record<string, unknown>, step + 1),
      };
    };
    return set(left as unknown as Record<string, unknown>, 0) as unknown as SheetSettings;
  }, settings);

/** Every setting of `settings` (each leaf, see SettingPath), with its value there: e.g. for an
 * app keeping each on its own to declare them, of their defaults (see Engine.defaultsOf). */
export const settingPaths = (settings: SheetSettings): [SettingPath, unknown][] => {
  const paths: [SettingPath, unknown][] = [[["autoHide"], settings.autoHide]];
  const slots = (
    of: "tables" | "widgets",
    item: string,
    kind: "columns" | "entries",
    all: Record<string, object>,
  ) => {
    for (const [slot, each] of Object.entries(all))
      for (const [name, value] of Object.entries(each))
        paths.push([[of, item, kind, slot, name] as unknown as SettingPath, value]);
  };
  for (const [table, of] of Object.entries(settings.tables)) {
    for (const name of ["links", "sort", "toggled", "pinned"] as const)
      paths.push([["tables", table, name], of[name]]);
    slots("tables", table, "columns", of.columns);
  }
  for (const [widget, of] of Object.entries(settings.widgets)) {
    paths.push([["widgets", widget, "links"], of.links]);
    slots("widgets", widget, "entries", of.entries);
  }
  return paths;
};

/** A path as one string (no step holds a line break). */
const pathKey = (path: SettingPath) => path.join("\n");

const settingAt = (settings: SheetSettings, path: SettingPath): unknown =>
  path.reduce<unknown>((at, step) => (at as Record<string, unknown>)[step], settings);

/** Whether a setting is as it was: the same value, or a record or list alike (a store may read
 * one anew, e.g. parsed). */
const sameSetting = (a: unknown, b: unknown) =>
  Object.is(a, b) ||
  (typeof a === "object" &&
    a !== null &&
    typeof b === "object" &&
    b !== null &&
    JSON.stringify(a) === JSON.stringify(b));

/** `settings` with each path's value as given: only what holds one copied, the rest the same
 * objects. */
const withValues = (
  settings: SheetSettings,
  values: readonly [SettingPath, unknown][],
): SheetSettings => {
  const root = { ...settings } as unknown as Record<string, unknown>;
  const copied = new Set<object>([root]);
  for (const [path, value] of values) {
    let at = root;
    for (const step of path.slice(0, -1)) {
      let next = at[step] as Record<string, unknown>;
      if (!copied.has(next)) {
        next = { ...next };
        copied.add(next);
        at[step] = next;
      }
      at = next;
    }
    at[path[path.length - 1]] = value;
  }
  return root as unknown as SheetSettings;
};

/** A sheet's settings kept one by one (see SettingsByPath) as its source and the writer of what
 * its sockets ask for (OpenOptions' `settings` and `onRequest`): each read at its path, its
 * default where none is kept. It follows them from the first read on (a sheet's items each read
 * them as it opens, before any listens) until the last listener leaves, reading again only those
 * told changed (all where it isn't told which), and keeps what stays the same the same objects
 * (an item's, a slot's settings), telling the sheet of a change only. What a socket asks for is
 * read again as it is written, so the next one (also within one change) reads it. Left by all,
 * each read reads them anew. A path told that the sheet has no setting at is passed over (e.g. of
 * another sheet kept alike). */
export const settingsByPath = (
  defaults: SheetSettings,
  kept: SettingsByPath,
): { settings: SettingsSource; onRequest: (request: SettingsRequest) => void } => {
  const all = settingPaths(defaults);
  const fallbacks = new Map(all.map(([path, fallback]) => [pathKey(path), fallback]));
  let current: SheetSettings | null = null;
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;

  /** Reads `paths` again (null: every one), over the settings read last: whether any changed. */
  const reread = (paths: readonly SettingPath[] | null): boolean => {
    const base = current ?? defaults;
    const reading =
      paths === null || current === null
        ? all
        : paths.flatMap((path): [SettingPath, unknown][] => {
            const key = pathKey(path);
            return fallbacks.has(key) ? [[path, fallbacks.get(key)]] : [];
          });
    const changed = reading.flatMap(([path, fallback]): [SettingPath, unknown][] => {
      const read = kept.read(path, fallback);
      const value = read === undefined ? fallback : read;
      return sameSetting(value, settingAt(base, path)) ? [] : [[path, value]];
    });
    const was = current;
    current = changed.length === 0 ? base : withValues(base, changed);
    return current !== was;
  };
  const tell = () => {
    tellAll([...listeners]);
  };
  const follow = () => {
    stop = kept.subscribe((changed) => {
      if (reread(changed)) tell();
    });
    reread(null);
  };

  return {
    settings: {
      get: () => {
        if (current === null) follow();
        // Left, a change goes unheard: read anew (the same object where nothing changed).
        else if (stop === null) reread(null);
        return current!;
      },
      subscribe: (listener) => {
        if (stop === null) follow();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
          if (listeners.size > 0) return;
          stop?.();
          stop = null;
        };
      },
    },
    onRequest: (request) => {
      kept.write(request);
      if (stop !== null && reread(request.map(({ path }) => path))) tell();
    },
  };
};

/** An item's slots in their order, a table's labelling column first (see positions.ts). */
export const slotOrder = (item: TableSpec<AnyRow> | WidgetSpec): string[] =>
  "labels" in item
    ? [
        item.labels,
        ...item.columns.flatMap((column) => (column.id === item.labels ? [] : [column.id])),
      ]
    : item.entries.map((entry) => entry.id);

/** Where an item's slots are (see positions.ts), by id, of their settings. */
export const positionsOf = (slots: Record<string, SlotSettings>): Record<string, string> =>
  Object.fromEntries(Object.entries(slots).map(([id, of]) => [id, of.position]));

/** A slot's settings at first: at its place in `order` (see slotOrder), not averaged. */
const slotDefaults = (order: string[], slot: string): SlotSettings => ({
  position: originalPosition(order, slot),
  averagePast: 0,
  averageFuture: 0,
  averageInCalculations: false,
});

/** A sheet's settings as they are at first: each item's links drawn as it says, each table
 * sorted by none (so by its own column, see TableDef.sortedBy), every slot at its place (a
 * column at its width), without filters or averages (a filter used in calculations once set),
 * nothing pinned or toggled; what each entry reading an input reads at first, nothing entered
 * into a column reading one. */
export const defaultsOf = (spec: SheetSpec): SheetSettings => ({
  autoHide: true,
  tables: Object.fromEntries(
    spec.tables.map((table) => {
      const order = slotOrder(table);
      const byId = new Map(table.columns.map((column) => [column.id, column]));
      return [
        table.id,
        {
          links: table.links,
          sort: [],
          toggled: [],
          pinned: [],
          columns: Object.fromEntries(
            order.map((id) => [
              id,
              {
                ...slotDefaults(order, id),
                width: null,
                filter: null,
                filterInCalculations: true,
                ...(slotInput(byId.get(id)!) === null ? {} : { input: {} }),
              },
            ]),
          ),
        },
      ];
    }),
  ),
  widgets: Object.fromEntries(
    spec.widgets.map((widget) => {
      const order = slotOrder(widget);
      return [
        widget.id,
        {
          links: widget.links,
          entries: Object.fromEntries(
            widget.entries.map((entry) => [
              entry.id,
              {
                ...slotDefaults(order, entry.id),
                ...(slotInput(entry) === null ? {} : { input: slotInput(entry)!.initial }),
              },
            ]),
          ),
        },
      ];
    }),
  ),
});

/** What calculations read of the settings (see CalcSettings): the filters used in them that
 * filter anything (see isActive), where that can be (see SheetGraph.refusesCalcFilter),
 * not those only hiding rows, and every slot's average. */
export const calcSettingsOf = (settings: SheetSettings, graph: SheetGraph): CalcSettings => {
  const result: CalcSettings = { filters: {}, average: {}, averageCalc: {} };
  const averaged = (key: string, of: SlotSettings) => {
    result.average[key] = { past: of.averagePast, future: of.averageFuture };
    result.averageCalc[key] = of.averageInCalculations;
  };
  for (const table of graph.spec.tables)
    for (const column of table.columns) {
      const key = columnKey(table.id, column.id);
      const of = settings.tables[table.id].columns[column.id];
      if (
        of.filterInCalculations &&
        of.filter !== null &&
        isActive(of.filter) &&
        !graph.refusesCalcFilter(table.id, column.id)
      )
        result.filters[key] = of.filter;
      averaged(key, of);
    }
  for (const widget of graph.spec.widgets)
    for (const entry of widget.entries)
      averaged(entryKey(widget.id, entry.id), settings.widgets[widget.id].entries[entry.id]);
  return result;
};

/** The rows pinned calculations count (see SessionData.pinned): those of tables a filter used
 * in calculations filters (elsewhere every row is calculated and counted anyway). */
export const calcPinsOf = (settings: SheetSettings, calc: CalcSettings): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(settings.tables).flatMap(([table, { pinned }]) =>
      pinned.length > 0 && Object.keys(calc.filters).some((key) => key.startsWith(`${table}.`))
        ? [[table, pinned]]
        : [],
    ),
  );

/** What is entered into each slot reading an input, by its key (see entryKey, columnKey): an
 * entry's value, a column's by row (see ColumnSettings.input). */
export const inputsOf = (settings: SheetSettings): Record<string, unknown> =>
  Object.fromEntries([
    ...Object.entries(settings.tables).flatMap(([table, { columns }]) =>
      Object.entries(columns).flatMap(([column, of]) =>
        "input" in of ? [[columnKey(table, column), of.input]] : [],
      ),
    ),
    ...Object.entries(settings.widgets).flatMap(([widget, { entries }]) =>
      Object.entries(entries).flatMap(([entry, of]) =>
        "input" in of ? [[entryKey(widget, entry), of.input]] : [],
      ),
    ),
  ]);
