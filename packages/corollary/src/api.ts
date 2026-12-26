/**
 * The engine's public types: what an app declares, configures and gets back, each declared here
 * once. The entry points re-export them beside the functions (each documented where it is
 * defined), and the engine's code imports them from here: "Implemented: …" names where what a
 * type describes is done. README.md shows a minimal app.
 *
 * Headless, as TanStack Table is: the engine holds the state and the logic, the app draws every
 * element. The app declares sheets (tables and widgets: their slots, what each reads, its
 * formula, where its data comes from), opens one with the viewer's settings, and gets back
 * handles: everything needed to draw each item, resolved (kinds, formulas, what each value
 * reads, rows listed, filter options, widths), with events when it changes, and sockets for what
 * the viewer does. A socket doesn't write: it emits what a setting is to become, and the app
 * keeps it (as TanStack's controlled state with its on…Change). Tables and widgets are items
 * alike (see ItemDef): a widget is a table of one row. Each holds its values in slots (see
 * SlotDef: a table's columns, a widget's entries, drawn one below the other), declared, set,
 * resolved and drawn the same way. What needs more than one row (sorting, filters, pinned and
 * nested rows) and a column's width are a table's alone; what the viewer enters into a slot
 * is an entry's value, or a column's by row.
 *
 * The app's templates (per kind, given once, see Templates) are what draws a value, its editor,
 * its filter control and its history, as TanStack's column templates are: the engine resolves
 * each value's when its sheet opens (checking the names it gives) and hands it back with its
 * input; the React entry's flexRender draws it. The engine draws nothing itself: a value without
 * a renderer shows as its text, and the dependency arrows are its only drawing. It keeps no
 * settings and does no language (see LanguageMap). TanStack Table and TanStack Virtual are inside
 * it: the app reaches what they do through handles and hooks.
 *
 * Three entry points, given the same declarations: formulas and loaders are functions, which
 * can't be sent to a worker, so each side imports them (see SheetLoader). The app imports the
 * engine through these only, the package's exports:
 * - the headless entry, index.ts (`@nico.lindenlauf/corollary`): createEngine, on the page, the
 *   declaration helpers and the readers;
 * - the worker entry, worker.ts (`…/worker`): runWorker, in the app's worker file;
 * - the React entry, react.ts (`…/react`): hooks, flexRender and the arrows.
 */
import type { ReactNode, RefObject } from "react";

// ═══════════════════════════════════════════════════════════════════════════ values and kinds

/** The engine's own kinds, by the type of their values. None depends on a language: a "text"
 * is a plain string; a text in the viewer's language is a kind the app registers. */
export type NativeKinds = {
  /** A plain string: the same in every language (a text in the viewer's language is a kind of
   * the app's, see KindFacts.language). */
  text: string;
  /** A function other values call, or a record of them (e.g. a step's formulas, by name):
   * inside the workers the functions themselves (each worker makes its own, they never leave
   * it), out of them each function's code (see FunctionShown). */
  function: FunctionShown;
  int: number;
  float: number;
  percent: number;
  /** Seconds (e.g. from a start, or until something happens): a number, its axis from 0 to its
   * last. */
  seconds: number;
  /** A day or a moment (ISO: a date, or a date and time), its axis from the first to the
   * last. */
  date: string;
  /** Several dates, filtered and sorted by the last. */
  dates: string[];
  /** One of several values, by its code; named by the app (see KindFacts.language). */
  choice: unknown;
  boolean: boolean;
  /** Where a row is nested (see TableDef): the ids of the rows above it, the top first, its own
   * left out (none at the top). A table's "path" column is of its row's data alone; a made
   * row's (see `rows`) is relative to the row making it, which the engine puts in front. Its
   * cell names the rows it names; its filter, by each of them (see KindFacts.parts), keeps the
   * rows under the one chosen. */
  path: unknown[];
  /** The rows a calculation makes under its row (see TableDef): rows of its table, each placed
   * under that row by its own path (see `path`), relative to it. */
  rows: unknown[];
  breakdown: Breakdown;
  record: unknown;
  list: ListCell;
};

/** A value at an observation of its sheet (see Observations), by its key. */
export type ValueAt<T> = { at: string; value: T };

/** A "function" value as it leaves the workers: a function as its code, a record of them part
 * by part. One holding functions in a Map or a Set fails: they have no part to show. Implemented:
 * engine/code.ts. */
export type FunctionShown = { code: string } | { [part: string]: unknown };

/** Every kind: the engine's and the app's, added by declaration merging:
 *
 *   declare module "@nico.lindenlauf/corollary" { interface Kinds { price: number } }
 */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface Kinds extends NativeKinds {}
/** A kind of value: how a value is shown (by its renderers), filtered, sorted, averaged and
 * charted (see KindFacts), drawn (see Templates). */
export type Kind = keyof Kinds;

/** A part of a breakdown: a number, or named numbers it is split into, which add up to it (e.g.
 * a region's sales, into its shops' and its online sales). */
export type Part = number | Partial<Record<string, number>>;

/** A breakdown as the engine holds it: its parts as its formula gave them, each part's number
 * (a split one's added up), and their summary (see SlotDef.partSummary; none without parts). What
 * its filter and sorting compare, its chart plots and formulas reading it read. Implemented:
 * engine/cells.ts. */
export type Breakdown = {
  parts: Partial<Record<string, Part>>;
  numbers: Record<string, number>;
  /** The sum of its parts' numbers, or the largest of them (none without any). */
  summary: number | null;
};

/** A list as the engine holds it: its items as its formula gave them, in groups (by a field
 * grouping them; one group without), and its totals (each summed field's values added up), each
 * group's too. Its filter tests its items, its sorting compares its sort field's total.
 * Implemented: engine/cells.ts. */
export type ListCell = {
  items: unknown[];
  groups: { name: unknown; items: unknown[]; totals: Record<string, number> }[];
  totals: Record<string, number>;
};

/** A value with a detail besides it, which a detail renderer draws (see SlotDef.detail): a
 * delivery's schedule beside its next date, a curve over a range beside its peak, a
 * simulation's schedule beside its function. Its cell shows, sorts and filters by `value`. */
export type Detailed<V = unknown, D = unknown> = { value: V; detail: D };

/** How a column is filtered: by text, a number or date range, a choice, or one of a
 * structured value's fields. */
export type FilterVariant = "text" | "numberRange" | "dateRange" | "select" | "field";

/** A filter as set (see ColumnSettings.filter): a text searched, a choice's code, a range of
 * numbers or dates (a bound left out: open), or a structured value's field, tested by the
 * filter of that field's kind (`inner`; none: the field being there). Implemented:
 * engine/filters.ts. */
export type FilterValue = string | NumberRange | DateRange | FieldFilter;
export type NumberRange = { min?: number; max?: number };
export type DateRange = { min?: string; max?: string };
/** A structured value's filter (see the "breakdown", "record" and "list" kinds): one of its
 * fields, tested by the filter of that field's kind (`inner`); without one it asks only for
 * the field to be there (e.g. a breakdown having a region). */
export type FieldFilter = { field: string; inner?: FilterValue };

/** What sorting compares (see KindFacts.sortKey): a number, a text, numbers in turn, or none
 * (last). */
export type SortKey = number | string | readonly number[] | null;

/** How a value's history is charted (when it changes from one observation to the next): a
 * line of it (a number); a line of each of its numbers by name (see KindFacts.lines); a line of
 * each of its parts (a breakdown, stacked where they add up); a line of each of its items (a
 * list: what each adds to what it sorts by, stacked); a line of what it sorts by (a record: its
 * sort field); or by its kind's own chart (see KindTemplates.history). A structured value without a
 * sort field has none. */
export type ChartVariant = "line" | "lines" | "parts" | "items" | "sorted" | "own";

/** What the engine asks of a kind: how its values compare, sort, filter, average and chart.
 * Nothing about drawing them (see Templates), nothing in a language (see LanguageMap); what its
 * values are (whole numbers or how many decimals, their unit, how far an axis of them reaches)
 * the app's drawing reads too. Implemented: engine/kinds.ts. */
export type KindFacts<V> = {
  /** Whole numbers only (its range filter steps by 1). */
  integer: boolean;
  /** Of numbers not whole (see integer): how many decimals of them mean something, those
   * shown at most (calculations use every digit); none for a kind without numbers to show (a
   * kind of numbers whose values aren't numbers says which, e.g. a chart's lines). */
  decimals?: number;
  /** How its history is charted; none for a kind without a history chart. */
  chart: ChartVariant | null;
  filter: FilterVariant | null;
  /** How far a chart's axis of values of it reaches (see AxisRange); none for a kind no
   * chart has an axis of. */
  axis?: AxisRange;
  /** What follows its numbers where they are shown: its unit, where the number alone doesn't
   * say it (e.g. " %"). */
  suffix?: string;
  /** Too large to keep for past observations (e.g. a series' observation, a run's log): kept
   * only for the current observation, the values calculated from it kept instead (see
   * compute/worker/evaluator.ts). */
  large?: boolean;
  /** How its values average over observations (see AverageWindow): numbers by their mean, a
   * breakdown part by part, a record field by field, a list item by item; none for a kind whose
   * values don't. */
  average?: "mean" | "parts" | "fields" | "items";
  /** The value a filter compares (see comparable): a number, a text, or null where
   * there is none to compare. A select filter's code, apart from any language (a kept filter
   * keeps matching after the viewer's changes); a range filter's number or date; what a text
   * filter searches, and sorting compares, unless `language` or `sortKey` says. */
  compare: (value: V) => number | string | null;
  /** What sorting compares, where not what it compares (e.g. two numbers in turn). */
  sortKey?: (value: V) => SortKey;
  /** The values a value stands for in a select filter, where it stands for several (e.g. a
   * path: the path to each row it names), each an option of its own, of its code (see
   * `compare`): a value matches by any of them. */
  parts?: (value: V) => V[];
  /** Its values' texts depend on the language (e.g. a choice's names): asked of the app (see
   * language.ts), sorting compares them in the viewer's language and a text filter searches
   * them in each, unless `sortKey` says. */
  language?: true;
  /** Of a kind charted as "lines": its numbers, each a line, by id (named and coloured by the
   * app). */
  lines?: (value: V) => Record<string, number | null>;
  /** What an input of it takes (e.g. pasted, see `input`): a value of it, as JSON;
   * none for a kind whose inputs say what they take (e.g. a choice's codes, a record's
   * fields). */
  takes?: (value: unknown) => boolean;
};

/** How far a chart's axis reaches from its data's least value (`from(min)`) and its greatest
 * (`to(max)`): decided by what the values are, the same in every chart. */
export type AxisRange = { from: (min: number) => number; to: (max: number) => number };

/** The facts of every kind the app registers (checked by the type). */
export type AppKindFacts = {
  [K in Exclude<Kind, keyof NativeKinds>]: KindFacts<Kinds[K]>;
};

/** What declares a value: a slot (a table's column or a widget's entry, see SlotDef), or a field
 * of a structured one, each with the app's meta (none for a breakdown's part). */
export type Declared = { kind: Kind; meta?: SlotMeta | FieldMeta };

/** What the engine needs of languages, and only that: a language-dependent value (see
 * KindFacts.language) in each of the app's languages, by language id ("en": "Rifle", "de":
 * "Gewehr"), given what declares it (its meta naming its codes). The viewer's language sorts
 * (see Language.viewer); a text filter searches them all, so a kept filter finds what any viewer
 * sees. Called on the page and in workers. Implemented: engine/language.ts. */
export type LanguageMap = (value: unknown, of: Declared) => Record<string, string>;

export type Language = {
  texts: LanguageMap;
  /** The viewer's language, by its id in the map: what sorting compares, read as it sorts
   * (the app draws its sheets anew when it changes). */
  viewer: () => string;
};

// ═══════════════════════════════════════════════════════════════════════════ templates

/** The app's renderers and editors besides each kind's "default", by name, with the kinds each
 * draws or enters (one or several), added by declaration merging: each module declaring those
 * it gives (by name, as one kind's can't be split across modules), a name given twice its
 * kinds' union. Implemented: engine/spec.ts.
 *
 *   declare module "@nico.lindenlauf/corollary" { interface Renderers { schematic: "function" } }
 */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface Renderers {}
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface Editors {}
/** The names of a kind's renderers (see Renderers): "default" and those declared of it. */
export type RendererOf<K extends Kind> =
  | "default"
  | { [N in keyof Renderers]: K extends Renderers[N] ? N : never }[keyof Renderers];
/** The names of a kind's editors (see Editors): "default" and those declared of it. */
export type EditorOf<K extends Kind> =
  | "default"
  | { [N in keyof Editors]: K extends Editors[N] ? N : never }[keyof Editors];

/** What draws something of the app's: called with its input (as TanStack's cell template with
 * its context), never by the engine; the React entry draws it (see flexRender). What it draws
 * with is the app's (e.g. a React node). Implemented: handles/templates.ts. */
export type Template<I> = (input: I) => unknown;

/** A kind's templates as the app gives them, each where it has one: its renderers by name (see
 * SlotDef.renderer, detail), its editors by name (see SlotDef.editor), its filter control, its
 * history chart, and how a comment of it is drawn (see Comment). Implemented:
 * handles/templates.ts. */
export type KindTemplates<K extends Kind = Kind> = {
  renderers?: { [N in RendererOf<K>]?: Template<ReadyCell<K>> };
  editors?: { [N in EditorOf<K>]?: Template<EditorState<K>> };
  filter?: Template<FilterState>;
  history?: Template<HistoryState>;
  comment?: Template<Extract<Comment, { kind: K }>>;
};

/** The app's templates, by kind (see PageConfig.templates). Implemented:
 * handles/templates.ts. */
export type Templates = { [K in Kind]?: KindTemplates<K> };

/** A slot's templates as the engine resolved them when its sheet opened, the same functions
 * while it is open. A name the slot gives that its kind has no template of refuses the sheet.
 * - cell: the renderer it names, else its kind's "default", else its text (a language-dependent
 *   value's in the viewer's language, see LanguageMap; a function's code; any other's JSON);
 * - detail: the renderer its detail names (see SlotDef.detail); none without one;
 * - editor: the editor it names, else its kind's "default", where it reads an input (the sheet
 *   is refused where its kind has neither: an input nothing enters); none where it doesn't;
 * - filter, history: its kind's, where its kind filters or charts and has one;
 * - comment: its comment's kind's (see Comment), else its comment as its text; none without one.
 * Implemented: handles/templates.ts. */
export type SlotTemplates = ItemTemplates & {
  cell: Template<ReadyCell>;
  detail: Template<ReadyCell> | null;
  editor: Template<EditorState> | null;
  filter: Template<FilterState> | null;
  history: Template<HistoryState> | null;
};

/** An item's templates, as a slot's: its comment's (see SlotTemplates.comment). Implemented:
 * handles/templates.ts. */
export type ItemTemplates = { comment: Template<Comment> | null };

/** A value as its cell renderer draws it: its cell, calculated, with a value (see CellState).
 * Implemented: handles/cell.ts. */
export type ReadyCell<K extends Kind = Kind> = Extract<CellState<K>, { status: "ready" }>;

// ═══════════════════════════════════════════════════════════════════════════ declaring

/** What the app attaches to a definition, handed back unchanged where it is resolved (a title,
 * a comment, names of codes and parts, colours): declared by the app, by declaration merging.
 * The engine reads none of it, but hands it to the LanguageMap with its value. */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface SlotMeta {}
/** What the app attaches to an item (a table or widget), as SlotMeta to a slot. */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface ItemMeta {}
/** What the app attaches to a group of slots (see ColumnGroupDef), as SlotMeta to a slot. */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface GroupMeta {}
/** Of a structured value's field (e.g. its title, its values' names, their colours). */
// oxlint-disable-next-line typescript/no-empty-object-type -- added to by declaration merging
export interface FieldMeta {}

/** A row's series, as a series read takes it of the row (see Read's "series"; a row may have
 * several): its observations, ascending by date, each by the key it is loaded by (see
 * SeriesLoader), and the version of its newest (which may be loaded again while its day lasts,
 * its values keyed anew; earlier ones never change; null where it has none). Implemented:
 * engine/reads.ts. */
export type Series = { observations: SeriesObservation[]; newestVersion: string | null };
/** An observation of a series: its date, and the key it is loaded by (see SeriesLoader). */
export type SeriesObservation = { date: string; key: string };

/** Loads data: a table's rows, or the sheet's own data (see SheetDef.data). Where it comes
 * from each read of it names (see Read). */
export type Loader<W> = { load: (signal: AbortSignal) => Promise<W> };

/** Where a table's rows come from: what `load` gives, and of each loaded the table's rows
 * (itself, or several made of it). */
export type RowsLoader<W, Row> = Loader<W[]> & { each: (loaded: W) => Row[] };

/** A sheet's own data, by name in SheetDef.data: loaded each time it opens (e.g. the moment
 * it is, when a delivery comes next), or given (e.g. what a plan costs, as fixed). */
export type SheetData = Loader<unknown> | { value: unknown };

/** Where a value comes from, named as the app names it (e.g. the real file, module or
 * endpoint: "api: /v1/products"), and the path to it there by the source's own keys (e.g.
 * ["variants", "price"]): what a formula's header shows. */
export type DataSource = { source: string; path: string[] };

/** How rows of a table relate to a row, as the table nests them (see TableDef): read whatever
 * the filters (they hide rows, not what a row is calculated from). */
export type Relation = "parent" | "children" | "descendants" | "ancestors";

/** What a value reads (its dependencies), each by the name its formula takes it by; with
 * `maybe`, given to the formula also where it is none (see `maybe`). */
export type Read = { maybe?: true } & (
  | {
      /** The row's data, as its table's rows are loaded: what `take` takes of it (a very
       * simple step at most, e.g. a unit, a fallback), from `source` (each place, for a
       * fallback). */
      from: "data";
      source: DataSource | DataSource[];
      take: (row: never) => unknown;
    }
  | {
      /** A series of the row's as of the observation: its newest observation up to it (none
       * before its first), loaded where it is read (see SeriesLoader); `take` takes the series
       * of the row (see Series), from `source`. */
      from: "series";
      source: DataSource;
      take: (row: never) => Series;
    }
  | {
      /** The sheet's own data by its name (see SheetDef.data): what `take` takes of it, none
       * while it loads; where it couldn't be loaded, the value reading it fails (see
       * FailureReason). */
      from: "sheetData";
      data: string;
      source: DataSource;
      take: (data: never) => unknown;
    }
  | {
      /** What the viewer enters into the value reading it (one at most), `initial` until they
       * do; a number within `range` (see InputRange), a value `takes` takes (see `input`). */
      from: "input";
      initial: unknown;
      range: InputRange | null;
      takes: ((value: unknown) => boolean) | null;
    }
  | {
      from: "column";
      column: string;
      /** Its values of the row's related rows instead of the row's own. */
      relation: Relation | null;
      /** Its values over time (see `history`). */
      overTime: boolean;
    }
  | {
      /** Columns (`columns`, each a column read) of every row `table` lists, filters used in
       * calculations applied: a list of each row's values, by the names of `columns`. */
      from: "rows";
      table: string;
      columns: Reads;
    }
  | ({
      from: "widget";
      widget: string;
      /** Its value over time (see `history`): of one entry (see EntryPicker's `get`). */
      overTime: boolean;
    } & WidgetPick)
  | ({
      from: "family";
      /** What names the widget, a column of the row or a widget's entry (the same for every
       * row), and how its value names it (null: none). */
      by: { column: string } | { widget: string; entry: string };
      nameOf: (value: never) => string | null;
      /** The widget it names, by that name. */
      widgetOf: (name: string) => string;
      /** Every widget it can name. */
      widgets: string[];
      /** What the chosen one is to the row, the app's (see widgetFamily). */
      meta: ItemMeta;
    } & WidgetPick)
  | {
      /** The key of the observation the value is evaluated at (see Observations): e.g. a day,
       * a run's seed. */
      from: "observation";
    }
);

/** A slot of kind `K` (see SlotDef). */
type SlotOf<K extends Kind> = {
  id: string;
  kind: K;
  reads: Reads;
  formula: FormulaFn;
  /** Its cells are drawn by this renderer of its kind's, by name, instead of its "default"
   * (see Templates): the sheet is refused where its kind has none of that name. */
  renderer?: RendererOf<K>;
  /** Its formula gives it with a detail beside it (see Detailed), which this renderer of its
   * kind's draws, by name: its cell shows, sorts and filters by its `value`. */
  detail?: RendererOf<K>;
  /** Where it reads an input (see `input`): the editor of its kind's entering it, by
   * name, instead of its "default" (see Templates): the sheet is refused where its kind has
   * none of that name (none named, no "default"). */
  editor?: EditorOf<K>;
  /** For a structured value ("record", "list"): its fields, which its filter chooses from;
   * `sortField` the one it sorts by (a list by its total, see ListCell: a summed one, see
   * Field's role). Unsorted without. */
  fields?: Field[];
  sortField?: string;
  /** For a "breakdown": the kind of its parts' numbers (float by default). */
  partKind?: Kind;
  /** The order of a breakdown's parts in its filter (e.g. the regions'); the rest after,
   * by name. */
  partOrder?: readonly string[];
  /** A breakdown's summary, worked out with its cell (see Breakdown): what it sorts by, its
   * filter offers beside its parts and its cell shows below them; their sum (its total, by
   * default), or the largest (e.g. the longest of its parts' delivery times). */
  partSummary?: "sum" | "largest";
  /** Left out of its item by auto-hiding (see SheetSettings.autoHide) as showing nothing new,
   * whatever its values (e.g. an adjusted value no setting adjusts: the value itself in every
   * row), as a slot showing nothing (in any row listed) is; the links then look through it. */
  autoHidden?: boolean;
  /** What the app says of it (e.g. the page explaining it), drawn by its kind's comment
   * template (see Templates). */
  comment?: Comment;
  /** A column's formula on every row with rows nested under it, with reads of its own (e.g.
   * its own values of the rows under it, `children`), its `formula` then on the others; its
   * header shows both. Either may read the column itself of the rows above or of those below,
   * as long as neither reads it of the other side (that could go round in circles); and an input,
   * both only the same: what is entered is the column's. */
  nested?: { reads: Reads; formula: FormulaFn };
  /** Sorting by the column lists every row on its own, ranked across levels (e.g. prices of
   * sets and parts alike), each labelled with the rows above it: nothing opens or closes.
   * Sorted by columns without it, the rows stay nested, each among its siblings. */
  sortsFlat?: boolean;
  /** What its code names on purpose besides what it reads: what it imports (e.g. the module a
   * function value comes from, README.md "Formulas"). The arrows don't show them; development's
   * check of what formulas name (see PageConfig.dev) takes them as known. */
  imports?: readonly string[];
  meta: SlotMeta;
};

/** What the app says beside a value or an item, as a value of a kind (e.g. a link to a page
 * explaining it, a plain text): drawn by its kind's comment template (see
 * KindTemplates.comment), where and how the app draws it (e.g. a link beside its title). */
export type Comment = { [K in Kind]: { kind: K; value: Kinds[K] } }[Kind];

/** A structured value's field: what it reads of an item (a list's) or of the value (a record's).
 * In a list, its items' values add up (`summed`), items alike in it are a group (`groups`), it
 * tells items apart (`key`: alike items of observations average together), or it is one of an
 * item's values per another (`ratio`: the first field per the second, by id), worked out again
 * from their averages. */
export type Field = {
  id: string;
  kind: Kind;
  read: (item: never) => unknown;
  /** In a list (see ListCell and averages.ts): its items' values add up (a total, and each
   * group's subtotal; averaged over observations, an item missing from one counts as none
   * there); items alike in it are a group (e.g. an order's lines by product); it tells items apart
   * (`key`: e.g. a size, alike items of observations average together); or it
   * is one of an item's values per another (`ratio`), worked out again from their averages. Its
   * id names the item's own value it reads. */
  role?: "summed" | "groups" | "key" | "ratio";
  /** A `ratio` field's value: the first field (by id) per the second. */
  ratio?: [string, string];
  meta?: FieldMeta;
};

/** What filters and sorts a column's values: its kind, and for structured values their fields
 * (see SlotDef.fields); whether its values come with a detail (see SlotDef.detail); its meta,
 * for its texts in a language (see LanguageMap). */
export type FieldColumn = {
  kind: Kind;
  detail?: unknown;
  fields?: Field[];
  sortField?: string;
  partKind?: Kind;
  partOrder?: readonly string[];
  partSummary?: "sum" | "largest";
  meta?: SlotMeta | FieldMeta;
};

/** A slot of an item, holding its value: a table's column (a value of each row) or a widget's
 * entry (one). Declared alike, drawn with the
 * same kinds' templates, resolved alike (see CellState). Its formula is written out, also for
 * a value taken as it is (`({ price }) => price`): its code is what its header shows. With a
 * detail, it gives the value with it, and names the renderer drawing it. One type per kind
 * (`K`: every kind unless given, a union of them), the renderers and editors it names its
 * kind's. An app keeps its kinds and the engine's to 25 at most: TypeScript matches a slot
 * whose kind is one of several (e.g. made of a field's) against a union of 25 at most.
 * Implemented: engine/spec.ts (its formula's value unchecked yet). */
export type SlotDef<K extends Kind = Kind> = K extends Kind ? SlotOf<K> : never;

/** What a table and a widget have alike, as items of a sheet: what the app says beside them
 * (see Comment), whether their links are drawn at first (see ItemSettings.links), and the app's
 * meta; and their slots (a table's columns, a widget's entries), some in groups. */
export type ItemDef = { id: string; comment?: Comment; links: boolean; meta: ItemMeta };
/** A table's slot: a value of every row. */
export type ColumnDef = SlotDef;
/** A widget's slot: one value. */
export type EntryDef = SlotDef;

/** Columns side by side under one heading (as TanStack Table's column groups): its columns,
 * and groups of them, nested as deep as wanted. It has no value of its own; its id is unique
 * among its table's columns and groups, and it holds a column at least. Its state is its
 * table's (see TableState.groups, SlotState.groups). */
export type ColumnGroupDef = {
  id: string;
  meta: GroupMeta;
  columns: (ColumnDef | ColumnGroupDef)[];
};
/** Entries one after another under one heading, as a table's columns are (see ColumnGroupDef). */
export type EntryGroupDef = { id: string; meta: GroupMeta; entries: (EntryDef | EntryGroupDef)[] };

/** A table: an item whose slots, its columns, hold a value of each row (`Row`, its rows' type:
 * see `defineTable`). It nests its rows by a column of kind "path" (one at most), placing each
 * row under the rows its path names; a column of kind "rows" (one at most) makes rows under
 * a row. A top row with every row under it (a tree) is calculated together, by one worker. */
export type TableDef<Row> = ItemDef & {
  // oxlint-disable-next-line typescript/no-explicit-any
  rows: RowsLoader<any, Row>;
  /** The column telling a row apart from its siblings (any kind; often the labelling column,
   * not always: e.g. a draft is its number, whatever the viewer names it): a row's key is its
   * path and its id (see rowKeyOf). Of its row's data alone, as its path column is: the page
   * places a row without calculating anything. Two siblings with the same id are refused. */
  ids: string;
  /** The column naming its rows (e.g. its name): kept first, never left out, naming a row
   * wherever it is named (e.g. its chart's title, the rows above a row listed on its own). */
  labels: string;
  /** The column its rows are sorted by, ascending, while the viewer sorts them by none (see
   * TableSettings.sort); its labelling column unless given. */
  sortedBy?: string;
  /** Whether its rows start expanded. */
  expanded: boolean;
  /** Whether the rows nested under a row keep their own order (as the rows come) however the
   * table is sorted (unless it lists every row on its own, see ColumnDef.sortsFlat), e.g.
   * scenarios in the order the viewer arranged them. Sorted when left out. */
  keepChildOrder?: (row: Row) => boolean;
  /** Its columns in their order, some in groups (see ColumnGroupDef). */
  columns: (ColumnDef | ColumnGroupDef)[];
};

/** A widget: an item of one row, its slots, its entries, holding values of the sheet, not of a
 * row. What it is (inputs, the sheet's data, functions, a calculation over a table) is what its
 * entries read. An entry is read whole (see WidgetPick). An entry reads other entries of its own
 * widget as a column reads its row's: never itself, never in a loop, each calculated once, as it
 * is read. */
export type WidgetDef = ItemDef & {
  /** Its entries in their order, some in groups (see EntryGroupDef). */
  entries: (EntryDef | EntryGroupDef)[];
};

/** A sheet: items calculated together, at the observations it is opened with (see
 * Observations). Where items go on a page, and how they are grouped, is the app's.
 *
 * Its ids are names, as in a file system: an id is unique among its siblings only (its tables
 * among its tables, its widgets among its widgets, an item's slots and groups among each other,
 * a row among the rows under the same row), and what names a thing is its path and its id
 * together, as a file's path does. A column is named by its table and its id ("table.column",
 * see columnKey), an entry by its widget and its id ("widget/entry", see entryKey), a row by
 * the ids of the rows above it and its own (see TableDef.ids); its settings are at its path
 * (see SettingPath). So the same id may name a table and a widget, columns of two tables, or
 * rows under two rows. An item's or slot's id holds no "." or "/", which join a path to an id;
 * the engine refuses one, and an id used twice among siblings. */
export type SheetDef = {
  // oxlint-disable-next-line typescript/no-explicit-any
  tables: TableDef<any>[];
  widgets: WidgetDef[];
  /** Its own data, by name. */
  data: Record<string, SheetData>;
};

/** A table's rows of any type, as a sheet collects its tables. */
// oxlint-disable-next-line typescript/no-explicit-any -- a sheet's tables each have their own
export type AnyRow = any;

/** What a sheet's values are observed over, as the app works it out of its own settings (e.g.
 * the days of a range up to today, or seeds from one to another, by a step): its observations
 * by key, oldest first; the one its values are shown at (`current`, one of them); and, where they
 * are measured, the unit they are measured in (one the browser names, see
 * Intl.supportedValuesOf("unit")) with each one's position in it, ascending, in the list's order.
 * Unmeasured, they are only counted. Every value is evaluated at an observation of the list, and
 * reads only as far back as the list goes (see History). Implemented: engine/observations.ts. */
export type Observations = {
  list: string[];
  current: string;
  measured: { unit: string; positions: number[] } | null;
};

/** How long a part of an item may calculate (see PageConfig.workers), in milliseconds: as it is
 * now, and when it changes. */
export type TimeLimitSource = {
  get: () => number;
  subscribe: (listener: () => void) => () => void;
};

/** A sheet's observations as the app works them out (see Observations): as they are now (the
 * same object while they stay the same), and when they change. */
export type ObservationsSource = {
  get: () => Observations;
  subscribe: (listener: () => void) => () => void;
};

/** The app's sheets, by id and what each is built from (plain data); on both sides, each
 * importing its declarations (e.g. one module per page, loaded when opened). Its id and params
 * key what the engine keeps of it (its rows, its values in the browser). Implemented:
 * config.ts. */
export type SheetLoader = (id: string, params: unknown) => Promise<SheetDef>;

// ─────────────────────────────────────────────────────────────── reads and formulas

/** A read typed by the value it gives (only for checking a formula). */
export type ReadOf<T> = Read & { readonly type?: (value: T) => T };
/** What a formula of reads `R` is given: each read's value by its name. */
export type Inputs<R extends Reads> = { [K in keyof R]: ReadValue<R[K]> };
/** The value a read gives. */
export type ReadValue<R> = R extends ReadOf<infer T> ? T : never;

/** A formula: a function of its reads' values, by their names (see Inputs). Besides them it
 * names JavaScript's built-ins and the formulas' library (CalculationError, strict), and as
 * little else as it can: the arrows show what it reads, nothing else (see README.md,
 * "Formulas"). */
export type FormulaFn<R extends Reads = Reads, V = unknown> = (inputs: Inputs<R>) => V;
/** A formula's reads, by the names it reads them by. */
// oxlint-disable-next-line typescript/no-explicit-any -- each read typed by its own value
export type Reads = Record<string, ReadOf<any>>;

/** A value's values over time, as a formula reads them (see `history`): each by how far it lies
 * back from the observation evaluated, counted in the observations of the sheet (see
 * Observations) the value may change on (its series', those of what it reads; every one, for a
 * value reading the observation), up to the one evaluated and as far back as the sheet's go.
 * Counted (`at`, `last`), measured in the observations' unit (`within`), or all of them.
 * Implemented: compute/worker/evaluator.ts. */
export type History<T> = {
  /** Its value `offset` observations back (0: the one evaluated, -1: the one before): one
   * value, so one that is none, or that lies further back than its observations go, leaves
   * the formula none (as a value read does). */
  at: (offset: number) => NonNullable<T>;
  /** Its last `count` values, ascending, the one evaluated last: fewer where there are fewer. */
  last: (count: number) => Observed<T>[];
  /** Its values less than `amount` back from the one evaluated, in the observations' unit (e.g.
   * the last 7 days), ascending: refused where the observations aren't measured (see
   * Observations.measured). */
  within: (amount: number) => Observed<T>[];
  /** All of its values, ascending. */
  all: () => Observed<T>[];
};

/** A value of a history's list: its observation, how far back that lies (as `at` counts), and
 * the value then. */
export type Observed<T> = ValueAt<T> & { offset: number };

/** What a widget read picks (see WidgetPick): all of its entries, some by id, or one (its value
 * itself, none leaving its formula none). */
export type EntryPicker<V> = {
  all: () => ReadOf<V>;
  pick: <K extends keyof V & string>(...entries: K[]) => ReadOf<Pick<V, K>>;
  get: <K extends keyof V & string>(entry: K) => ReadOf<NonNullable<V[K]>>;
};

/** A widget's reads, typed by its entries' values by id (see EntryPicker), and its id.
 * Implemented: engine/reads.ts. */
export type WidgetRef<V> = EntryPicker<V> & { id: string };

/** Widgets alike (e.g. one per scenario), one of which a value reads: the one a column of its
 * row names (`col`), or a widget's entry (`get`, the same for every row, and what a widget's
 * entry reads one by), by `nameOf` of its value (null where it names none); its entries picked
 * as a widget's (see EntryPicker). Implemented: engine/reads.ts. */
export type WidgetFamily<V> = {
  /** Read as none where the value names none (see propagatesNone). */
  by: <T>(chooser: ReadOf<T>, nameOf: (value: T) => string | null) => EntryPicker<V>;
};

// ═══════════════════════════════════════════════════════════════════════════ setup

/** What the page and its workers are both given. The kinds and the language map are the
 * realm's (the page's, a worker's): registered by the entry point given them (every engine of a
 * page given the same ones), they are what the readers read (kindOf, viewerText, …).
 * Implemented: config.ts. */
export type SharedConfig = {
  /** The app's kinds of values (see Kinds), each described. */
  kinds: AppKindFacts;
  /** The texts of language-dependent values (see LanguageMap), and the viewer's language. */
  language: Language;
  sheets: SheetLoader;
};

/** Every field required: the defaults are exported (PAGE_DEFAULTS, WORKER_DEFAULTS) for the app
 * to spread, so what it runs with is in its code. Implemented: config.ts. */
export type PageConfig = SharedConfig & {
  /** Whether the app runs in development (e.g. Vite's `import.meta.env.DEV`): then, opening a
   * sheet, the engine tells in the console each slot whose code (its formula, its `nested` one,
   * its reads' takes) names anything besides what it reads, its own locals, ECMAScript's
   * built-ins and the formulas' library, as the arrows don't show it (see README.md,
   * "Formulas"). It allows it: it only tells. Implemented: engine/unread.ts. */
  dev: boolean;
  /** What draws the app's values, by kind (see Templates): only the page draws. */
  templates: Templates;
  workers: {
    /** The calculation worker's script (the app's, calling runWorker): its address. */
    url: string;
    /** How many calculation workers there are at most. */
    count: number;
    /** How long one part of an item (a row with all its values; of a ValuesTarget, a row at
     * an observation) may calculate in an attempt before its worker is replaced, in
     * milliseconds (Infinity: as long as it takes), as the app keeps it (e.g. a setting of the
     * viewer's): as it is now, and when it changes. A value past it fails as too long (see
     * FailedData); once it changes, those are calculated again (see compute/sheet.ts's
     * retryTimedOut). */
    timeLimit: TimeLimitSource;
    /** What the workers are given when they start, for the app's own (see WorkerConfig.series):
     * plain data. */
    setup: unknown;
  };
  /** How long a table's loaded rows are shown as they are when its sheet is opened again before
   * they are loaded anew in the background, and kept while no sheet shows them. */
  rowsFreshMs: number;
  /** How long an item no sheet reads any more stays in the page's query cache. */
  valueGcMs: number;
};

export type WorkerConfig = SharedConfig & {
  /** The loader of the series' observations (see SeriesLoader), made once the worker is set up,
   * of what the page gave it (see PageConfig.workers.setup), putting what it loads `into` the
   * worker's memory. Needed where a sheet reads a series: one that does is refused without it. */
  series?: (setup: unknown, into: ObservationSink) => SeriesLoader;
  /** Series observations a worker keeps in memory at most, besides those a calculation not done
   * yet reads. */
  observationMemory: number;
  /** Values a worker's trace store keeps at most (see compute/worker/traces.ts), and large
   * ones (see KindFacts.large). */
  valueMemory: number;
  largeValueMemory: number;
  /** Large values of past observations a session remembers for the values read of them
   * next. */
  largeRemembered: number;
};

/** An observation of a row's series asked for: its key (see SeriesObservation), and where it
 * is the row's newest (which may be loaded again while its day lasts) the version wanted of it.
 * Implemented: compute/worker/observations.ts. */
export type WantedObservation = { key: string; version?: string | null };

/** Where a loader puts what it loaded: an observation's value with its version (null: none), or
 * that it can't be loaded (its values fail). Implemented: compute/worker/observations.ts. */
export type ObservationSink = {
  /** An observation's value, and its version (see Series' newestVersion; null: none). */
  loaded: (key: string, value: unknown, version: string | null) => void;
  /** An observation that can't be loaded: its values fail. */
  unavailable: (key: string) => void;
};

/** How a worker loads series' observations, the app's way: `load` resolves once every
 * observation wanted is put into its sink, loaded or unavailable; it rejects where it can't
 * load them at all (the engine's failure, not the values'). Several loads may run at once.
 * Implemented: compute/worker/observations.ts. */
export type SeriesLoader = { load: (wanted: WantedObservation[]) => Promise<void> };

/** The engine, made of the app's config: its workers, what it keeps of its sheets' rows and
 * values, and the sheets it opens. Each engine has its own (e.g. one per test), its kinds and
 * language map those of its realm (see SharedConfig). Implemented: handles/engine.ts. */
export type Engine = {
  /** Opens a sheet: its definition loaded (see SheetLoader), checked, its handles made; one in
   * place of another (see OpenOptions.replaces) with its rows and data loaded too. It loads and
   * calculates while held (see SheetHandle.retain). */
  open: (id: string, params: unknown, options: OpenOptions) => Promise<SheetHandle>;
  /** Checks a sheet as opening it does, without opening it (e.g. in a test):
   * throws on the first thing it finds wrong. */
  check: (sheet: SheetDef) => void;
  /** A sheet's settings as they are at first: for the app to keep them from. */
  defaultsOf: (sheet: SheetDef) => SheetSettings;
  /** Ends it for good (e.g. at the end of a test): what it was calculating let go of, its
   * workers stopped, what it keeps of its sheets' rows and values forgotten; opening a sheet
   * then fails. Its sheets are released first (see SheetHandle.release). */
  close: () => void;
};

/** Implemented: handles/sheet.ts. */
export type OpenOptions = {
  /** The viewer's settings as the app keeps them. */
  settings: SettingsSource;
  /** The observations its values are calculated at, as the app works them out. */
  observations: ObservationsSource;
  /** What sockets ask them to become, for the app to write. */
  onRequest: (request: SettingsRequest) => void;
  /** A column's width at first and at least (see ValueWidth). */
  width: ValueWidth;
  /** The sheet it is opened in place of: the same one (its id) as opened before, e.g. with other
   * params, which the page draws until this one opens; null: none. It opens once its rows and
   * data are there (or why not, see SheetState), and goes on from what the page drew, as after any
   * change: until a value is calculated it stands as it was last there (see CellState's `before`),
   * its row listed by it, where its slot is still drawn alike (its kind, its fields, with a detail
   * or without). What it goes on from is taken as it opens: nothing is kept of the other sheet. */
  replaces: SheetHandle | null;
  /** Gives up opening it once it aborts, e.g. as another is wanted by then: `open` rejects with its
   * reason, and what it was loading is aborted (see Loader), but for what another sheet waits for
   * too. Null: never. Of no effect once the sheet has opened. */
  signal: AbortSignal | null;
};

// ═══════════════════════════════════════════════════════════════════════════ settings

/** The viewer's settings of a sheet: the app keeps them (e.g. in its store), hands them in
 * (SettingsSource) and writes what sockets ask for (SettingsRequest); it may write them itself
 * too (e.g. resetting one). Each leaf is one setting, at a path (see SettingPath), with its
 * default from the sheet (see Engine.defaultsOf). Only what calculations read (filters,
 * averages and pins used in them, inputs) calculates anything again. Tables and widgets alike:
 * an item, and each of its slots' settings (see SlotSettings). */
export type SheetSettings = {
  /** Whether auto-hiding leaves out what shows nothing new (see SlotDef.autoHidden), and the
   * rows showing nothing but their label (but those with rows shown under them: one with a
   * single one is drawn as one with it, "Europe / Online", see RowState.path). Each slot and
   * row is decided once its values tell (shows nothing: every one of them known to; something:
   * one known to), and is as it was decided last until then, after a change too, so nothing
   * comes and goes while values are calculated again; one never decided shows. */
  autoHide: boolean;
  tables: Record<string, TableSettings>;
  widgets: Record<string, WidgetSettings>;
};

/** The observations a value is averaged over around the one evaluated (see SlotSettings): its
 * value there with those of the `past` of its observations before it and the `future` after it,
 * as far as the sheet's observations go (fewer where there are fewer). None (0 and 0): not
 * averaged. */
export type AverageWindow = { past: number; future: number };

/** What a table's column and a widget's entry have alike. */
export type SlotSettings = {
  /** What it is after: another slot of its item, START or HIDDEN (see ItemHandle.move). */
  position: string;
  /** How many of its observations before and after the one evaluated it is averaged over (see
   * AverageWindow; 0 and 0: none), and whether calculations use the average, or it is only
   * shown. */
  averagePast: number;
  averageFuture: number;
  averageInCalculations: boolean;
};

export type ColumnSettings = SlotSettings & {
  /** The width the viewer resized it to, in pixels; null at its start. */
  width: number | null;
  filter: FilterValue | null;
  /** Whether calculations use its filter (where they can, see
   * FilterState.canUseInCalculations), or it only hides rows. */
  filterInCalculations: boolean;
  /** What the viewer entered into it by row (by key, see rowKeyOf), where it reads an input
   * (see `input`): a row it leaves out reads the input's initial value. */
  input?: Record<string, unknown>;
};

/** A widget entry's: with its place, what the viewer entered into it, where it reads an input
 * (see `input`). */
export type EntrySettings = SlotSettings & { input?: unknown };

/** What a table and a widget have alike. */
export type ItemSettings = {
  /** Whether its links are drawn (see react/links): one between two items is drawn
   * where both draw theirs. */
  links: boolean;
};

export type TableSettings = ItemSettings & {
  /** The columns sorted by, in order; none at first. Sorted by none, the table is sorted by its
   * own column (TableDef.sortedBy), ascending: it is never shown unsorted. */
  sort: { id: string; desc: boolean }[];
  /** The rows expanded unlike the table's start (see TableDef.expanded), by key (see
   * rowKeyOf). While filtering, every row starts expanded, and those closed are closed for
   * these filters only: not kept. */
  toggled: string[];
  /** The rows pinned, by key: each passes the filters, drawn in its place with the rows above
   * and under it for context (see RowState.context), and listed first: of siblings, those with
   * a row pinned in or under them come first. */
  pinned: string[];
  columns: Record<string, ColumnSettings>;
};

export type WidgetSettings = ItemSettings & { entries: Record<string, EntrySettings> };

/** Where a setting is in a sheet's settings. */
export type SettingPath =
  | readonly ["autoHide"]
  | readonly ["tables" | "widgets", string, keyof ItemSettings]
  | readonly ["tables", string, "sort" | "toggled" | "pinned"]
  | readonly ["tables", string, "columns", string, keyof ColumnSettings]
  | readonly ["widgets", string, "entries", string, keyof EntrySettings];

/** What a socket asks settings to become: each written, as one change. */
export type SettingsRequest = { path: SettingPath; value: unknown }[];

/** A sheet's settings as the app keeps them: as they are now (the same object while they stay
 * the same), and when they change. */
export type SettingsSource = {
  get: () => SheetSettings;
  subscribe: (listener: () => void) => () => void;
};

/** A sheet's settings kept one by one, each at its path (e.g. a key of the app's store each),
 * which settingsByPath makes its source: each read at its path, what sockets ask for written,
 * and told when any change (which, where the app knows). */
export type SettingsByPath = {
  /** A setting as kept: `fallback`, its default (see Engine.defaultsOf), where none is
   * (undefined is taken as none). */
  read: (path: SettingPath, fallback: unknown) => unknown;
  /** Writes what a socket asks for, as one change (e.g. one undo step). */
  write: (request: SettingsRequest) => void;
  /** Hears settings change: those at `changed`, or any of them (null). */
  subscribe: (listener: (changed: readonly SettingPath[] | null) => void) => () => void;
};

// ═══════════════════════════════════════════════════════════════════════════ handles

/** Every handle: its state now (the same object while it stays the same), and events when it
 * changes. Implemented: handles/handle.ts. */
export type Handle<S, E extends string> = {
  get: () => S;
  on: (event: E, listener: () => void) => () => void;
  /** Told of each of its events. */
  subscribe: (listener: () => void) => () => void;
};

/** A sheet opened: its tables', widgets' and slots' histories' handles, each following the
 * sheet calculating now. It follows the settings in the background: a change calculations read
 * makes a new sheet a moment later (several at once, once), one they don't read none; rows and
 * data loading, and a retry of a cell (see CellHandle.retry), make one too. It loads, follows
 * the settings and calculates while retained. Implemented: handles/sheet.ts (the React
 * entry's useSheet retains it while it is drawn). */
export type SheetHandle = Handle<SheetState, SheetEvent> & {
  /** The params it was opened with (see Engine.open): e.g. what a page drawing it while the
   * sheet replacing it opens (see useSheet) draws beside it. */
  params: unknown;
  /** A table's handle: its columns and rows as the settings show them. */
  table: (id: string) => TableHandle;
  /** A widget's handle: its entries. */
  widget: (id: string) => WidgetHandle;
  /** A value's history, as its chart draws it: a new handle each time asked. */
  history: (at: HistoryTarget) => HistoryHandle;
  /** Whether auto-hiding leaves out what shows nothing new (see SheetSettings.autoHide). */
  setAutoHide: (on: boolean) => void;
  /** Held (e.g. by a mount of its page): it loads, follows the settings and calculates while
   * held at least once. */
  retain: () => void;
  /** Let go of: closed unless held again right away (React mounts a page twice in
   * development). */
  release: () => void;
};

/** What a sheet loads, a table's rows or its own data, as loaded: whether it is there, and why
 * its last load failed (a table's also where its rows can't be placed, e.g. two with the same id).
 * Loaded again when the sheet is opened again. */
export type LoadState = { complete: boolean; error: string | null };

/** What it is doing (calculating: its workers busy, or a new sheet coming; downloading: its
 * rows or data), each table's rows and its own data as loaded, the slots averaged (shown or used
 * in calculations), by key: what they read, they read over time (see SheetLinksProps), and the
 * observations its data holds. */
export type SheetState = {
  /** The sheet as declared. */
  def: SheetDef;
  activity: { calculating: boolean; downloading: boolean };
  /** Each table's rows, by its id. A value reading those of a table waits for them, and fails
   * where they couldn't be loaded (see FailureReason). */
  tables: Record<string, LoadState>;
  /** Its own data (see SheetDef.data), by name; what is given is there from the start. A value
   * reading some reads none while it loads, and fails where it couldn't be loaded. */
  data: Record<string, LoadState>;
  averaged: ReadonlySet<string>;
  /** The sheet's observations (see Observations) its rows' data holds: those any loaded row's
   * series read by a column has (see SeriesObservation), in order, as far as its rows have
   * loaded; null where no column reads a series (its values are calculated alike at each). */
  dataAt: readonly string[] | null;
};

export type SheetEvent = Exclude<keyof SheetState, "def">;

/** What a table and a widget have alike: their slots as the viewer's settings arrange them,
 * and what the viewer does to them (a table's sockets naming a column, a widget's an entry).
 * Each socket does one thing, asking for one setting (see SettingsRequest): the app puts them
 * together as its controls do (one input moving a column back and unsorting by it calls two).
 * Where one works something out (the chains a move leaves, the sort's next step), it is the
 * engine's. Implemented: handles/item.ts, what both have, and table.ts, widget.ts. */
export type ItemHandle<S, E extends string> = Handle<S, E | "slots"> & {
  /** Whether its links are drawn (see ItemSettings.links). */
  showLinks: (on: boolean) => void;
  /** Moves slots, a run in the order given, after `after`: a slot, START or HIDDEN. An item's
   * slots are two chains, the shown one from START and the hidden one from HIDDEN: each slot
   * comes after exactly one slot or start, and exactly one slot comes after each, but the last
   * of each chain. Moving sets what the run comes after, puts the slot that came after `after`
   * after the run's last, and the one that came after each moved slot after what that one came
   * after. A table's labelling column comes after START always: it doesn't move, and nothing
   * moves there (a widget keeps none first). */
  move: (slots: string[], after: string) => void;
  /** Moves a slot back to its place in the definition: after the slot before it there, or
   * where that one is hidden, after that one's, and so on (the start where none is shown). A
   * hidden one shows again. */
  resetPosition: (slot: string) => void;
  /** The observations a slot's value is averaged over around the one evaluated (see
   * AverageWindow; 0 and 0: none). */
  average: (slot: string, window: AverageWindow) => void;
  useAverageInCalculations: (slot: string, on: boolean) => void;
};

/** A table: an item whose rows the viewer's settings also sort, filter, nest and pin (TanStack
 * Table, inside). Implemented: handles/table.ts. */
export type TableHandle = ItemHandle<TableState, "rows"> & {
  /** A row's cell of a column: kept as long as the table is. */
  cell: (row: string, column: string) => CellHandle;
  /** As TanStack's sorting handler: ascending, descending, then not; with `add` (shift held)
   * after the columns sorted by already. Rows stay nested, each sorted among its siblings,
   * unless a column sorted by lists them on their own (see ColumnDef.sortsFlat). */
  toggleSort: (column: string, options: { add: boolean }) => void;
  /** Not sorted by it any more; the others keep their order. */
  clearSort: (column: string) => void;
  filter: (column: string, value: FilterValue | null) => void;
  useFilterInCalculations: (column: string, on: boolean) => void;
  /** What the viewer entered into a column reading an input, by row (see ColumnInput). */
  enter: (column: string, entered: Record<string, unknown>) => void;
  /** Opens or closes the rows under a row: while filtering, for these filters only. */
  toggleExpanded: (row: string) => void;
  /** Pins a row to the top, or unpins it. */
  pin: (row: string, pinned: boolean) => void;
  /** Starts resizing a column from its edge (TanStack's resize handler, following the drag
   * itself: `width.resizing` meanwhile); its width is asked for once let go. */
  startResize: (column: string, event: MouseEvent | TouchEvent) => void;
  /** Back to its width at first (see ValueWidth). */
  resetWidth: (column: string) => void;
  /** The rows listed from `first` to `last` are on screen: calculated first. Told by the React
   * entry's virtual rows (see useVirtualRows). */
  showing: (first: number, last: number) => void;
};

/** A column's width at first, and at least (e.g. by its kind and its title's length): the
 * app's (see OpenOptions). */
export type ValueWidth = (column: ColumnDef) => { start: number; min: number };

/** What of all its sheet loads a table's or a widget's values read, themselves, through what they
 * read, or through what the rows they read are filtered by in calculations: with SheetState's
 * `tables` and `data`, whether it still waits for some. Implemented: compute/sheet.ts's loadsOf. */
export type ItemLoads = {
  /** The tables whose rows they read: they wait for those (see SheetState.tables). */
  tables: string[];
  /** The sheet's own data they read, by name: they read none until it is there (see
   * SheetState.data). */
  data: string[];
};

export type TableState = ItemLoads & {
  id: string;
  /** The table as declared (e.g. its meta), but its columns: those are `columns` and
   * `hidden`, their groups `groups` and `hiddenGroups`. */
  def: Omit<TableDef<AnyRow>, "columns">;
  templates: ItemTemplates;
  /** Whether its links are drawn (see ItemSettings.links). */
  links: boolean;
  /** The columns shown, in order (see ItemHandle.move), those auto-hiding leaves out among them
   * (`leftOut`), and those the viewer hid, in their order. */
  columns: ColumnState[];
  hidden: ColumnState[];
  /** Of `columns`, those auto-hiding leaves out: those the page marks (see
   * ColumnDef.autoHidden), and those showing nothing in any row listed (see emptyColumns). */
  leftOut: string[];
  /** The groups over its columns drawn (`columns` but those left out), a row of them for each
   * level, the outermost first, each row the columns' runs in order (see GroupRun): as
   * TanStack's header groups, without the columns' own titles. None where they are in none. */
  groups: GroupRun[][];
  /** The same over `hidden`. */
  hiddenGroups: GroupRun[][];
  /** The rows listed that pass the filters themselves (pinned ones too: not those shown for
   * context, see RowState.context), of all it lists unfiltered; rows showing nothing counted
   * by neither. */
  count: { listed: number; total: number };
  /** Listed: filtered (with the rows above and under a row passing them, see RowState.context),
   * sorted, nested, those holding a row pinned first (see TableSettings.pinned), without rows
   * showing nothing (but those with rows shown under them, see SheetSettings.autoHide). While a
   * value is being calculated again, it lists its rows by it as it was last (see CellState's
   * `before`): sorted and filtered so, with the rows it made then. */
  rows: RowState[];
};

/** What a column and a widget's entry have alike: its definition as declared (its kind,
 * renderer, detail and meta), its formula as shown, its templates (see SlotTemplates), and its
 * average over observations (null where it has none to take). Implemented:
 * handles/value.ts. */
export type SlotState<D extends SlotDef = SlotDef> = {
  id: string;
  def: D;
  /** The groups it is in (see ColumnGroupDef), the outermost first: none in none. */
  groups: GroupState[];
  formula: Formula;
  templates: SlotTemplates;
  /** Its average over observations (see AverageWindow); null where it has none to take. */
  average: (AverageWindow & { inCalculations: boolean }) | null;
};

/** A group of slots (see ColumnGroupDef) as states carry it: its id and meta, its place among
 * the groups declared beside it (from 0: among its item's own, or its group's), and every slot
 * in it (in its groups too), in their declared order. */
export type GroupState = { id: string; meta: GroupMeta; place: number; slots: string[] };

/** Slots side by side (or one after another) in one group at a level (see TableState.groups),
 * or in none there (`group` null: in no group at that level, under the same groups above);
 * one run of a group for each place its slots are together. */
export type GroupRun = { group: GroupState | null; slots: string[] };

/** A value's formula as its header shows it: its code (see `withCode`), and
 * each read by its name in the formula with what it reads, for the app to name (e.g. by the
 * titles in their meta); a column's on rows with rows nested under them too, where it has one
 * (see ColumnDef.nested). A read of a table's rows is each of its columns, named
 * `<name>[].<column>`. Implemented: engine/graph.ts's formulaOf. */
export type Formula = FormulaCode & { nested: FormulaCode | null };
/** A formula's code and reads (see Formula). */
export type FormulaCode = { code: string; reads: { name: string; ref: FormulaRef }[] };

/** What a formula reads, resolved where the sheet is (see Read, as declared): a column with the
 * table it is in (and how it is related to the row, or read over time); a widget's entries
 * read (see WidgetPick); one of a family of widgets, chosen by a column of the row or by a
 * widget's entry; data from
 * where it comes from, with the step taking it as code (`take`); an input; the observation.
 * Implemented: engine/graph.ts. */
export type FormulaRef =
  | { of: "column"; table: string; column: string; relation: Relation | null; overTime: boolean }
  | ({ of: "widget"; widget: string; overTime: boolean } & WidgetPick)
  | ({
      of: "family";
      by: { table: string; column: string } | { widget: string; entry: string };
      widgets: string[];
      meta: ItemMeta;
    } & WidgetPick)
  | { of: "data"; sources: DataSource[]; take: string }
  | { of: "series"; source: DataSource; take: string }
  | { of: "sheetData"; data: string; source: DataSource; take: string }
  | { of: "input" }
  | { of: "observation" };

/** A column as its table shows it: its slot (see SlotState), its width, its sort, its filter,
 * and where it reads an input, what is entered into it. Its links are the arrows' (see
 * SheetLinks). */
export type ColumnState = SlotState<ColumnDef> & {
  /** Its width now, its least, and how far it is being dragged meanwhile (see startResize). */
  width: { size: number; min: number; resizing: number | null };
  /** Which way it is sorted, and its place among the columns sorted by (0 first). */
  sort: { desc: boolean; index: number } | null;
  filter: FilterState;
  input: ColumnInput | null;
};

/** A column reading an input: what is entered by row (see ColumnSettings.input), whether it
 * takes values by row (each as its read takes it, see EditorState.takes: e.g. pasted),
 * TableHandle.enter for it, bound, and a row's editor state (its `enter` entering that row's
 * over the others'), the same object while what is entered stays. Implemented:
 * handles/table.ts. */
export type ColumnInput = {
  entered: Record<string, unknown>;
  takes: (value: unknown) => value is Record<string, unknown>;
  enter: (entered: Record<string, unknown>) => void;
  editor: (row: string) => EditorState;
};

/** A column's filter, what its filter control draws (see KindTemplates.filter): its column, as
 * set, whether calculations use it, what it offers, worked out when asked (when its input is
 * opened or focused), and the table's sockets for it, bound. */
export type FilterState = {
  def: ColumnDef;
  variant: FilterVariant | null;
  value: FilterValue | null;
  inCalculations: boolean;
  /** False where calculations can't use it (see SheetGraph.refusesCalcFilter): it would be
   * circular (a widget it feeds reads its table, or another whose rows a filter could choose by
   * its), or change a table's rows between observations (a rows column reads its table's
   * rows). */
  canUseInCalculations: boolean;
  /** A select's choices of every row, sorted, those the other filters leave no row of
   * disabled (see anyFacetValues). */
  options: () => FilterOption[];
  /** Its numbers' range, of the rows the other filters leave. */
  range: () => [number, number] | undefined;
  /** A structured value's fields, with the choices of each (see fieldChoices). */
  fields: () => FieldChoice[];
  /** A choice (its code) as the column's rows have it, of a structured value's field where
   * given (see optionValue): for the app to name; undefined where no row has it. */
  optionValue: (field: Field | null, code: string) => unknown;
  /** The table's `filter` (a value filtering nothing, e.g. an empty range, as none) and
   * `useFilterInCalculations`, for this column; and its filter with a part of it reset (a
   * bound, see resetPart: right-clicked), the rest kept. */
  set: (value: FilterValue | null) => void;
  useInCalculations: (on: boolean) => void;
  resetPart: (part: string) => void;
};

/** A value as a select filter offers it: what it compares (its code, see comparable), and the
 * value itself as a row has it, for the app to name (of a value standing for several, the
 * one it stands for, see KindFacts.parts). */
export type FilterOption = {
  value: string;
  of: unknown;
  /** Offered, but no row the other filters leave has it. */
  disabled?: boolean;
};
/** A structured value's field a filter may pick, with the options of it (a choice's). */
export type FieldChoice = { field: Field; values: FilterOption[] };

/** A row as listed: how deep it is nested, how many rows are nested under it, whether they
 * show, whether it is pinned to the top, whether it is shown for context only, and the rows
 * whose labels come before its own. The same object while these stay the same. */
export type RowState = {
  key: string;
  depth: number;
  children: number;
  expanded: boolean;
  pinned: boolean;
  /** Shown for context only, where it doesn't pass the filters itself (none where it does): a
   * row above it passes them (`below`: it is under that row), or else a row under it does
   * (`above`). Drawn, not counted (see TableState.count), and left out of what reads its
   * table's rows (see `rows`); the app may draw it apart (e.g. faded). */
  context: "above" | "below" | null;
  /** The rows its label names before its own (by key, the top first): in a list of rows each
   * on its own (see ColumnDef.sortsFlat), every row above it; in the tree, the rows drawn as one
   * with it (see SheetSettings.autoHide). */
  path: string[];
};

/** A widget: an item of one row, its entries each a cell of it, calculated as a table's
 * columns are; what the viewer enters; and whether it is in view, which calculates it first.
 * Implemented: handles/widget.ts. */
export type WidgetHandle = ItemHandle<WidgetState, never> & {
  /** One of its entries' cell: kept as long as the widget is. */
  cell: (entry: string) => CellHandle;
  /** What the viewer entered into an entry reading an input (see EditorState). */
  enter: (entry: string, entered: unknown) => void;
  /** Whether it is in view: calculated first if so. Told by the React entry (see useInView). */
  showing: (inView: boolean) => void;
};

export type WidgetState = ItemLoads & {
  id: string;
  /** The widget as declared (e.g. its meta), but its entries: those are `entries` and
   * `hidden`, their groups `groups` and `hiddenGroups`. */
  def: Omit<WidgetDef, "entries">;
  templates: ItemTemplates;
  /** Whether its links are drawn (see ItemSettings.links). */
  links: boolean;
  /** The entries shown, in order (see ItemHandle.move), those auto-hiding leaves out among them
   * (`leftOut`), and those the viewer hid, in their order. */
  entries: EntryState[];
  hidden: EntryState[];
  /** Of `entries`, those auto-hiding leaves out: those the page marks (see
   * SlotDef.autoHidden), and those showing nothing (see showingOf). */
  leftOut: string[];
  /** The groups over its entries drawn, and over its hidden ones (see TableState.groups). */
  groups: GroupRun[][];
  hiddenGroups: GroupRun[][];
};

/** A widget's entry: its slot (see SlotState), and where it reads an input, what its editor
 * draws (see KindTemplates.editors). */
export type EntryState = SlotState & { editor: EditorState | null };

/** A slot reading an input as its editor draws it: what the viewer entered (its read's initial
 * value until they do), that initial value, what a number entered may be (see InputRange),
 * whether it takes a value (its kind's check, a whole number where its kind's are, its range,
 * its own check: e.g. a value pasted, before it is entered), and its handle's `enter` for it,
 * bound (a column's for its row, see ColumnInput). Implemented: handles/value.ts. */
export type EditorState<K extends Kind = Kind> = {
  def: SlotDef;
  /** Its cell (WidgetHandle.cell, a column's TableHandle.cell of its row): what its formula
   * makes of what is entered, e.g. what stands in where nothing is. */
  cell: CellHandle;
  entered: Kinds[K];
  initial: Kinds[K];
  range: InputRange | null;
  takes: (value: unknown) => value is Kinds[K];
  enter: (entered: Kinds[K]) => void;
};

/** What a number entered may be: its least and greatest, and the step its editor's arrows
 * take. */
export type InputRange = { min?: number; max?: number; step?: number };

/** Which of a widget's entries a read takes, each whole: all of them (`entries` none), or those
 * named; `one`: the one named, its value itself (else a record of them by id). */
export type WidgetPick = { entries: string[] | null; one: boolean };

/** A cell: a column's of a row, or a widget's entry. Kept as long as its table or widget is,
 * it follows the sheet calculating now and hears its own value only. Implemented:
 * handles/cell.ts. */
export type CellHandle = Handle<CellState, "change"> & {
  /** Calculates again what the engine failed on (see CellState's `retryable`). */
  retry: () => void;
};

/** A value as drawn: not calculated yet (or not again: `before`); calculated, and none (its
 * formula gave none, or a value it reads without `maybe` is none); its value (without its detail,
 * see SlotDef.detail) and its detail, what its renderers draw (see ReadyCell); or why it has none:
 * its own failure, or one of a value it reads (`inherited`, its key `origin`), calculated again on
 * asking where the engine failed on it (`retryable`). Each with its definition and whether it
 * shows its history (a failed one's: what it is calculated from). Implemented: handles/cell.ts,
 * its definition any value's. */
export type CellState<K extends Kind = Kind> = { def: SlotDef } & (
  | {
      status: "pending";
      history: boolean;
      /** What the page may draw until it is there, so what it shows changes once: the value as it
       * was last, of the settings, rows and observation as they were then (at first, in the sheet
       * its own replaces, see OpenOptions.replaces). Null before its first. */
      before: SettledCellState<K> | null;
    }
  | { status: "ready"; value: Kinds[K]; detail: unknown; history: boolean }
  | { status: "none"; history: boolean }
  | {
      status: "failed";
      reason: FailureReason;
      /** The value that failed so, by its key: this one, or one it reads (`inherited`). */
      origin: string;
      inherited: boolean;
      message: string | null;
      retryable: boolean;
      history: boolean;
    }
);

/** A value as drawn once it is calculated: its value, none, or why it has none (see CellState). */
export type SettledCellState<K extends Kind = Kind> = Exclude<CellState<K>, { status: "pending" }>;

/** Why a value has none: it took too long (its worker stopped at the time limit); the series'
 * observation it is couldn't be loaded, or the rows of a table or the sheet's own data it reads
 * (its `message` saying why, as SheetState does); code it runs failed (see CalculationError); or
 * the engine failed on it (a worker, its scripts, the engine's own code: calculated again on
 * retrying). Implemented: engine/failed.ts. */
export type FailureReason = "timeout" | "unavailable" | "error" | "engine";

/** Where a value is: a column's of a row, or a widget's. */
export type HistoryTarget =
  | { table: string; row: string; column: string }
  | { widget: string; entry: string };

/** A value's history: its value at every observation of the sheet's it changes on (see
 * Observations), the current's and the others', calculated for it while it is subscribed to.
 * Implemented: handles/history.ts. */
export type HistoryHandle = Handle<HistoryState, "change">;

/** A value's history as its chart draws it (see KindFacts.chart, KindTemplates.history): what it
 * is, its current value and the observation that is (`currentAt`: one of the sheet's, which the
 * chart marks; its history goes on past it to the sheet's last), and whether all its observations
 * are calculated. An "own" kind gets its values observed so far; the others its observations in
 * order, their lines by id (a value's own, a "lines" kind's lines, a breakdown's parts, a
 * record's sort field, a list's items with the values telling each apart), the kind of their
 * numbers, and whether they stack. Names and colours of lines are the app's (e.g. from meta). */
export type HistoryState = {
  def: SlotDef;
  current: CellState;
  currentAt: string;
  complete: boolean;
} & (
  | { chart: "own"; observations: ValueAt<unknown>[] }
  | {
      chart: Exclude<ChartVariant, "own">;
      kind: Kind;
      /** The observations, in order: each series' values are at them. */
      at: string[];
      series: HistorySeries[];
      stacked: boolean;
    }
);

/** A line of a history chart: its number at each observation (null where it has none), by id:
 * the value's own (its id), a "lines" kind's line or a breakdown's part (theirs), a record's sort
 * field (its id), a list's item (`item`: its values of the fields telling items apart, see
 * itemKeys). Implemented: handles/history.ts. */
export type HistorySeries = {
  id: string;
  values: (number | null)[];
  /** Of a list's line: its item's values of the fields telling items apart (see itemKeys), in
   * their order. */
  item?: unknown[];
};

// ═══════════════════════════════════════════════════════════════════════════ React entry

export type VirtualRowsOptions = {
  /** A row's height before it is measured (rows taller than it are measured when drawn). */
  estimate: number;
  /** Rows drawn beyond the window's view on either side, so scrolling shows no gaps. */
  overscan: number;
  /** What moves the rows down or up the page as it grows or shrinks (e.g. the page holding the
   * table, whose tables above it load their rows); where it gives none, the document's root. */
  movedBy: (body: HTMLElement) => Element | null;
};

export type VirtualRows = {
  /** The element holding the rows (e.g. the table's body): where they start on the page. */
  body: RefObject<HTMLTableSectionElement | null>;
  /** The rows drawn, each with its place among all those listed. */
  rows: { row: RowState; index: number }[];
  /** The space of the rows not drawn, before and after those drawn. */
  before: number;
  after: number;
  /** A drawn row's element, measured (it carries its place as `data-index`). */
  measure: (element: Element | null) => void;
};

/** What hovering is about, and what links join: a slot (a table's column, a widget's entry), or
 * an item (its header: all its slots). Where links meet it is the app's (see
 * SheetLinksProps.anchors); slots of one item link to each other as any others. */
export type Target =
  | { in: "table"; item: string; column?: string }
  | { in: "widget"; item: string; entry?: string };

/** How the arrows look (see SheetLinksProps.look). A colour is any CSS colour: a custom property
 * (`var(--…)`) follows the app's theme. Implemented: react/links/arrows.tsx. */
export type LinkLook = {
  /** The colour of a link a value is read along (its value), and of one it is read along over
   * time (its changes, e.g. an average's observations): its strokes and its arrowheads. */
  color: { value: string; overTime: string };
  /** A link's strokes' width, in pixels. */
  width: number;
  /** The dash of a link from what the hovered target reads, and of one to what reads it: an SVG
   * `stroke-dasharray` (e.g. "6 4"); null draws it solid. */
  dash: { dependencies: string | null; dependants: string | null };
  /** An arrowhead's length and width, in pixels: its link stops there, its tip touching what
   * reads. */
  head: number;
  /** The dots where links meet what they join: their radius and fill, and their rim's width and
   * colour. */
  anchor: { radius: number; fill: string; rim: { width: number; color: string } };
  /** Where the arrows and chips stack over the page: their CSS `z-index`. */
  layer: number;
  /** A link's opacity (its strokes, its arrowheads, its anchors' dots), of its depth (see
   * Link): links further away told apart. */
  opacity: (depth: number) => number;
};

/** A point on an element's edge where links meet it: the edge, and how far along it (from 0 at
 * its left or top end to 1 at its right or bottom end). A link meets it from beyond that edge. */
export type LinkAnchor = { edge: "top" | "right" | "bottom" | "left"; at: number };

/** Where links meet an element: those from what it reads at its inputs, those to what reads it
 * at its outputs. A link takes the input and the output nearest to each other. */
export type LinkAnchors = { inputs: LinkAnchor[]; outputs: LinkAnchor[] };

/** How the arrows run between what they join (see SheetLinksProps.routing). Implemented:
 * react/links/paths.ts. */
export type LinkRouting = {
  /** Whether links between targets side by side (e.g. a table's columns, a widget's entries) are
   * drawn as one where each of the ones reaches each of the others: its sources' branches
   * joining into a trunk, which forks into branches towards its targets. */
  bundle: boolean;
  /** How far a curve reaches out of each of its ends (leaving one, meeting the other) before it
   * bends towards the other: of how far apart its ends are, in pixels. A lone link is a curve,
   * and so is a bundle's trunk. */
  curve: (length: number) => number;
  /** How far out from a bundle's sources their branches join, and from its targets they fork: of
   * how far apart its sources' middle and its targets' are, in pixels. A branch bends half as
   * far. */
  branches: (length: number) => number;
};

/** What shows a target's links (see SheetLinksProps.shownBy): it is told shown, and the targets
 * at their other ends related (see useLinkTarget). Implemented: react/links/sheet-links.tsx. */
export type LinkTriggers = {
  /** The pointer over it: the innermost target under it. */
  hover: boolean;
  /** The keyboard's focus in it: its element, or one in it, focused visibly (CSS's
   * `:focus-visible`); the innermost target holding it. */
  focus: boolean;
  /** Keeping it (see useLinkTarget's `keep`, which the app calls, e.g. on a click): one target at
   * a time (keeping another lets the one before go), or several at once. Kept until let go. */
  keep: "one" | "several";
};

/** A link drawn: from a slot to a slot calculated from it; `overTime`: `to` reads `from` over
 * time (its changes), not only its value. A target shown is `depth` links away (see
 * SheetLinksProps.depth): at one end of it, where `depth` is 1 (`to` where `incoming`), else
 * beyond its nearer end (beyond `to` where `incoming`: what that is calculated from; else
 * beyond `from`: what is calculated from that). Implemented: react/links/sheet-links.tsx. */
export type Link = {
  from: Target;
  to: Target;
  overTime: boolean;
  incoming: boolean;
  depth: number;
};

/** What the arrows show now: the targets shown (see SheetLinksProps.shownBy), and their links,
 * each once. */
export type LinksNow = { shown: Target[]; links: Link[] };

/** What a target, or an element holding targets out of sight, is told (see useLinkTarget,
 * useLinkHolds): whether it is shown, and whether it is linked to one shown: how many links
 * away (1: at the other end of one of its links); null: not. */
export type LinkTold = { shown: boolean; related: number | null };

/** What targets are told (see SheetLinksProps.told). Implemented: react/links/context.ts. */
export type LinkRules = {
  /** A target, of what the arrows show now. */
  target: (target: Target, now: LinksNow) => LinkTold;
  /** An element holding targets out of sight, of what each of them is told. */
  holder: (held: LinkTold[]) => LinkTold;
};

/** A rectangle on the screen, in pixels from the window's top left corner (as
 * getBoundingClientRect gives it). */
export type LinkRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

/** How far in from each edge of the window what covers the page reaches (see
 * SheetLinksProps.insets), in pixels. */
export type LinkInsets = { top: number; right: number; bottom: number; left: number };

/** A point where a link meets an element (see LinkAnchor), and the way out of the element there
 * (a step of 1: `dx`, `dy`). */
export type LinkPoint = { x: number; y: number; dx: number; dy: number };

/** Where a link's end shows (see linkGeometry): its element's rectangle (of what is in sight of
 * it), where links meet it, and where it stands among its neighbours: their lane (e.g. a
 * table's column titles met the same way) and its place there, the next one's beside it; null:
 * alone. */
export type LinkEnd = {
  rect: LinkRect;
  anchors: LinkAnchors;
  lane: { id: string; index: number } | null;
};

/** What linkGeometry lays out: the links, where their ends show (null: not, its links left
 * out), the window's size and insets, an arrowhead's length (see LinkLook.head), the chips and
 * the routing (see SheetLinksProps). */
export type LinkLayout = {
  links: Link[];
  endOf: (target: Target) => LinkEnd | null;
  screen: { width: number; height: number; insets: LinkInsets };
  head: number;
  chip: Omit<SheetLinksProps["chip"], "draw">;
  routing: LinkRouting;
};

/** A link laid out: from a point where it leaves an element to one where it meets one. */
export type LinkLine = { link: Link; from: LinkPoint; to: LinkPoint };

/** A stroke to draw: an SVG path's data, the link it draws (a bundle's first), and whether it
 * ends in an arrowhead (reaching what reads). */
export type LinkStroke = { key: string; d: string; link: Link; head: boolean };

/** A chip laid out: its box, and what it stands for. */
export type LinkChipBox = { key: string; rect: LinkRect; chip: LinkChip };

/** The links laid out (see linkGeometry): each as a line, the strokes they are drawn in
 * (bundled, see LinkRouting), the chips standing for targets off the screen, and a dot at each
 * point lines meet, with the depth of the nearest link there (see Link). Implemented:
 * react/links/paths.ts. */
export type LinkGeometry = {
  lines: LinkLine[];
  strokes: LinkStroke[];
  chips: LinkChipBox[];
  dots: (LinkPoint & { depth: number })[];
};

/** What draws the arrows (see SheetLinksProps.arrows): the links shown, laid out, as `look`
 * says, the chips by their template. */
export type LinkArrows = LinkGeometry & { look: LinkLook; chip: Template<LinkChip> };

/** A chip standing for a target above or below what shows of the page (see
 * SheetLinksProps.insets), at that edge: the target, its label, and the edge. */
export type LinkChip = { target: Target; label: string; edge: "top" | "bottom" };

/** The dependency arrows of the targets shown (hovered, focused or kept, see `shownBy`), placed
 * once by the app around its page: from what each reads, and to what reads it; a target off the
 * screen as a chip at the screen's edge. The engine measures where their ends are, lays them out
 * (see linkGeometry), and draws them by `arrows` (by default over the page, as `look` says).
 * Every field required: the defaults are exported (LINKS_DEFAULTS) for the app to spread.
 * Implemented: react/links/sheet-links.tsx. */
export type SheetLinksProps = {
  /** The sheet whose links they are: the slots its items leave out are looked through, a link
   * is drawn where the items at both its ends draw theirs (see TableState.links,
   * WidgetState.links), and what its slots averaged read, they read over time (see
   * SheetState.averaged). */
  sheet: SheetHandle;
  look: LinkLook;
  chip: {
    /** Its label, of the target it stands for. */
    label: (target: Target) => string;
    /** Draws it in its box, which places it, sizes it and centres what it draws. */
    draw: Template<LinkChip>;
    /** Its box's size, in pixels. */
    size: (chip: LinkChip) => { width: number; height: number };
    /** Where links meet its box. */
    anchors: LinkAnchors;
  };
  /** Where links meet a target's element (see useLinkTarget); an element holding targets out of
   * sight (see useLinkHolds) as their item's header. */
  anchors: (target: Target) => LinkAnchors;
  routing: LinkRouting;
  shownBy: LinkTriggers;
  /** How many links away from a target shown its links are drawn: towards what it is calculated
   * from, and towards what is calculated from it (1: its own links only; Infinity: all the
   * way). */
  depth: { dependencies: number; dependants: number };
  told: LinkRules;
  /** What covers the page at each edge of the window (e.g. a sticky header), as it is now: a
   * target under what covers the top or the bottom is off the screen, its chip at that edge,
   * and chips stay between them all. */
  insets: () => LinkInsets;
  /** Draws the arrows (by default as the engine does: an SVG over the page, as `look` says,
   * and the chips' boxes), once the engine has measured where the links' ends are and laid
   * them out. */
  arrows: Template<LinkArrows>;
  children: ReactNode;
};
