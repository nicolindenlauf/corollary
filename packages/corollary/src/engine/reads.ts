/**
 * What a value reads, declared once: each read by a name of the formula's own, typed by the
 * value it gives. The sheet's graph, its arrows and the values highlighted are all worked out
 * from these declarations, and a formula is a function of exactly what it declares, so what is
 * shown to be read is what is read. Every value is a formula of its reads, also one taking its
 * data as it is.
 *
 * - `data(source, take)`: the row's data; `series(source)`: the row's series as of the
 *   observation (its newest observation up to it); `sheetData(name, source, take)`: the
 *   sheet's own data (see SheetDef.data); `input(initial, { range, takes })`: what the viewer
 *   enters into the value (`initial` until they do).
 * - `col(id)`: a column of the same row; `parent(…)`, `children(…)`, `descendants(…)` and
 *   `ancestors(…)` of it: its values of related rows (see Relation); `history(…)` of it, or of
 *   a widget's entry: its values over time, for the formula to compare; `rows(table,
 *   columns)`: columns of every row a table lists, for a widget's entry.
 * - A widget's entries (`widget(id)`): all of them, the ones picked by id, or one (`get`),
 *   each read whole. What is picked is exactly what is highlighted.
 * - One of a family of widgets, chosen by a column of the row or by a widget's entry
 *   (`widgetFamily`): e.g. the scenario a row is calculated in, of the several the viewer set
 *   up; the one the viewer chose to see.
 * - The observation a value is evaluated at (`observation()`, its key, see Observations): e.g.
 *   a day, or a run's seed (a random draw, made anew for each).
 */
import type {
  DataSource,
  EntryPicker,
  WidgetFamily,
  WidgetRef,
  FormulaFn,
  History,
  InputRange,
  Inputs,
  ItemMeta,
  Read,
  ReadOf,
  Reads,
  Relation,
  Series,
  SlotDef,
  WidgetPick,
} from "../api.ts";

/** An offset a history is read at (see History's `at`): a whole number, 0 or less. */
export const checkedOffset = (offset: number) => {
  if (!Number.isInteger(offset) || offset > 0)
    throw new Error(`A history is read back (a whole number, 0 or less), not ${offset}`);
  return offset;
};

/** How many of its last values a history's `last` reads: a whole number, 1 or more. */
export const checkedCount = (count: number) => {
  if (!Number.isInteger(count) || count < 1)
    throw new Error(`A history's last values are counted from 1 (a whole number), not ${count}`);
  return count;
};

/** How far back a history's `within` reads, in its observations' unit: a number above 0. */
export const checkedAmount = (amount: number) => {
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error(`A history is read within an amount above 0, not ${amount}`);
  return amount;
};

/** A read whose value the formula is given also where it is none (see Read's `maybe`). */
export const maybe = <T>(read: ReadOf<T>): ReadOf<T | null> =>
  ({ ...read, maybe: true }) as ReadOf<T | null>;

/** The key of the observation a value is evaluated at (see Read, Observations). */
export const observation = (): ReadOf<string> => ({ from: "observation" });

/** Whether none read by it leaves a formula none (see Read's `maybe`): a value read is, a list
 * of related rows' values, a history and the observation aren't. */
export const propagatesNone = (read: Read) =>
  !read.maybe &&
  ((read.from === "widget" && !read.overTime) ||
    read.from === "family" ||
    read.from === "data" ||
    read.from === "series" ||
    read.from === "sheetData" ||
    (read.from === "column" &&
      !read.overTime &&
      (read.relation === null || read.relation === "parent")));

/** A value reading only its row's data (see `data`), of `row`: its formula of what it takes
 * of it, none where a read is (unless read with `maybe`) or where the formula fails; undefined
 * for a value reading anything else. For a row the workers didn't calculate (e.g. one a filter
 * used in calculations hides, for the options of its filter). */
export const ofRowData = (value: { reads: Reads; formula: FormulaFn }, row: unknown): unknown => {
  const reads = Object.entries(value.reads);
  if (reads.length === 0) return undefined;
  const inputs: Record<string, unknown> = {};
  let none = false;
  for (const [name, read] of reads) {
    if (read.from !== "data") return undefined;
    const taken = read.take(row as never) ?? null;
    if (taken === null && propagatesNone(read)) none = true;
    inputs[name] = taken;
  }
  if (none) return null;
  try {
    return value.formula(inputs as never) ?? null;
  } catch {
    return null;
  }
};

/** A value's reads and its formula of them, typed together (spread into a SlotDef). */
export const formula = <R extends Reads, V>(
  reads: R,
  fn: FormulaFn<R, V>,
): { reads: R; formula: FormulaFn } => ({ reads, formula: fn as FormulaFn });

// oxlint-disable-next-line typescript/no-explicit-any
type AnyRead = ReadOf<any>;

/** The row's data: what `take` takes of it, from `source` (see Read). */
export const data = <Row, T>(
  source: DataSource | DataSource[],
  take: (row: Row) => T,
): ReadOf<NonNullable<T>> => ({
  from: "data",
  source,
  take: take as (row: never) => unknown,
});

/** A series of the row's as of the observation (see Read): the one `take` takes of it, from
 * `source`. */
export const series = <Row, T>(source: DataSource, take: (row: Row) => Series): ReadOf<T> => ({
  from: "series",
  source,
  take: take as (row: never) => Series,
});

export type SeriesRead = Extract<Read, { from: "series" }>;

/** The series a series read takes of `row` (see Series): one it takes none of is refused. */
export const seriesOf = (read: SeriesRead, row: unknown): Series => {
  const series = read.take(row as never) as Series | null | undefined;
  if (series === null || series === undefined)
    throw new Error(`A series read takes no series of a row (from ${read.source.source})`);
  return series;
};

/** The sheet's own data `name` (see SheetDef.data): what `take` takes of it, from `source`. */
export const sheetData = <D, T>(
  name: string,
  source: DataSource,
  take: (data: D) => T,
): ReadOf<NonNullable<T>> => ({
  from: "sheetData",
  data: name,
  source,
  take: take as (data: never) => unknown,
});

/** What the viewer enters into the value (its editor's, see SlotDef.editor), `initial` until
 * they do: a number within `range`; a value its kind takes (see KindFacts.takes) and `takes`
 * does, each where given (one or the other at least: the graph refuses an input nothing
 * checks). */
export const input = <T>(
  initial: T,
  of: { range?: InputRange; takes?: (value: unknown) => value is T } = {},
): ReadOf<T> => ({ from: "input", initial, range: of.range ?? null, takes: of.takes ?? null });

/** An input read (see `input`). */
export type InputRead = Extract<Read, { from: "input" }>;

/** The input a slot reads (one at most), of its reads; none where it reads none. */
export const inputOf = (reads: Reads): InputRead | null =>
  Object.values(reads).find((read): read is InputRead => read.from === "input") ?? null;

/** Whether two inputs are alike: in what stands until one is entered, and in what they take. */
export const sameInput = (a: InputRead, b: InputRead): boolean =>
  a.takes === b.takes &&
  JSON.stringify([a.initial, a.range]) === JSON.stringify([b.initial, b.range]);

/** The input a slot reads, in its formula or in the one it has for rows with rows nested under
 * them (see ColumnDef.nested): what is entered is the slot's, whichever reads it (where both do,
 * the same: the graph refuses another). */
export const slotInput = (slot: Pick<SlotDef, "reads" | "nested">): InputRead | null =>
  inputOf(slot.reads) ?? (slot.nested === undefined ? null : inputOf(slot.nested.reads));

/** Columns of every row `table` lists (see Read): each row's values by the names of
 * `columns`. */
export const rows = <C extends Reads>(table: string, columns: C): ReadOf<Inputs<C>[]> => ({
  from: "rows",
  table,
  columns,
});

/** A column of the row. */
export const col = <T>(column: string): ReadOf<T> => ({
  from: "column",
  column,
  relation: null,
  overTime: false,
});

const columnOf = (read: AnyRead, as: string) => {
  if (read.from !== "column" || read.relation !== null || read.overTime)
    throw new Error(`${as} reads a column of the row (see col)`);
  return read.column;
};

const related = (relation: Relation, read: AnyRead): Read => ({
  from: "column",
  column: columnOf(read, relation),
  relation,
  overTime: false,
});

/** A column's value of the row's parent (none for a top row: a formula reading it is none
 * there, unless it reads it with `maybe`). */
export const parent = <T>(read: ReadOf<T>): ReadOf<T> => related("parent", read);
/** A column's values of the row's children, in their order (none where a child's is none). */
export const children = <T>(read: ReadOf<T>): ReadOf<(T | null)[]> => related("children", read);
/** A column's values of all rows below the row, each before those below it. */
export const descendants = <T>(read: ReadOf<T>): ReadOf<(T | null)[]> =>
  related("descendants", read);
/** A column's values of all rows above the row, the nearest first. */
export const ancestors = <T>(read: ReadOf<T>): ReadOf<(T | null)[]> => related("ancestors", read);

/** A value's values on each observation it may have changed on up to the evaluated one (see
 * History): a column's of the row (see `col`), or a widget's entry's (see EntryPicker's `get`).
 * Only for values changing from one observation to the next (a series', the observation's,
 * directly or through others); the formula waits until every observation of a series it reads
 * is loaded. */
export const history = <T>(read: ReadOf<T>): ReadOf<History<T>> => {
  if (read.from === "widget" && read.one && !read.overTime)
    return {
      from: "widget",
      widget: read.widget,
      entries: read.entries,
      one: true,
      overTime: true,
    };
  if (read.from !== "column" || read.relation !== null || read.overTime)
    throw new Error("history reads a column of the row (see col) or a widget's entry (see get)");
  return { from: "column", column: read.column, relation: null, overTime: true };
};

const picker = <V>(spec: (pick: WidgetPick) => Read): EntryPicker<V> => ({
  all: () => spec({ entries: null, one: false }),
  pick: (...entries) => spec({ entries, one: false }),
  get: (entry) => spec({ entries: [entry], one: true }),
});

/** A widget's entries (see WidgetPick), typed by their values by id: all of them, some, or one,
 * its value itself; and its id. */
export const widget = <V>(id: string): WidgetRef<V> => ({
  id,
  ...picker<V>((pick) => ({ from: "widget", widget: id, overTime: false, ...pick })),
});

/** What chooses one of a family of widgets: a column of the row, or a widget's entry. */
const chooserOf = (read: AnyRead): { column: string } | { widget: string; entry: string } => {
  if (read.from === "widget" && read.one && !read.overTime)
    return { widget: read.widget, entry: read.entries![0] };
  if (read.from !== "column" || read.relation !== null || read.overTime)
    throw new Error(
      "a widget family is chosen by a column of the row (see col) or a widget's entry (see get)",
    );
  return { column: read.column };
};

/** `names`: what the chooser can name; `widgetOf`: the widget of a name; `of.meta`: what the
 * chosen one is to the value reading it (the app's, handed back where a formula reads it, e.g.
 * its name there). */
export const widgetFamily = <V>(
  names: string[],
  widgetOf: (name: string) => string,
  of: { meta: ItemMeta },
): WidgetFamily<V> => ({
  by: (chooser, nameOf) => {
    const by = chooserOf(chooser);
    return picker<V>((pick) => ({
      from: "family",
      by,
      nameOf: nameOf as (value: never) => string | null,
      widgetOf,
      widgets: names.map(widgetOf),
      meta: of.meta,
      ...pick,
    }));
  },
});

/** The widgets a read reads (none for a column). */
export const widgetsRead = (read: Read): string[] =>
  read.from === "widget" ? [read.widget] : read.from === "family" ? read.widgets : [];
