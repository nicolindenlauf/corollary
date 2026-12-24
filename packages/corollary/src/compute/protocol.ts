/**
 * What the page and its calculation workers send each other (see pool.ts and worker/entry.ts).
 * Everything crossing is plain data, copied: values as they are, failures as FailedData, a
 * "function" value as its code (see code.ts's shownOf).
 */
import type { Observations } from "../api.ts";
import { Failed, type FailedData } from "../engine/failed.ts";
import type { How } from "../engine/averages.ts";
import { slotKey, type ValuePlace } from "../engine/graph.ts";
import type { CalcSettings } from "../engine/settings.ts";

/** What a worker is given when it starts: the app's own (see PageConfig.workers.setup). */
export type WorkerSetup = { app: unknown };

/** A sheet by its id and what it is built from (see SheetLoader): the workers build it as the
 * page does. */
export type SheetRequest = { id: string; params: unknown };

/** A sheet's key (see SheetRequest): what tells its values apart from another's (their tables'
 * ids may be the same), in the page's query cache and a worker's trace store alike. */
export const sheetKey = ({ id, params }: SheetRequest) => JSON.stringify([id, params]);

/** A sheet as the workers calculate it: the page, its settings and inputs, and the loaded rows
 * its tables' rows come from (each worker has them all; which values each calculates is the
 * pool's). Immutable: a change of any of it is a new session. */
export type SessionData = {
  id: string;
  sheet: SheetRequest;
  settings: CalcSettings;
  /** Each table's rows pinned (see TableSettings.pinned), of tables a filter used in
   * calculations filters: each passing the filters, so counted by what reads their table's rows
   * (see Evaluator.excluded), the rows above and under it calculated for context. */
  pinned: Record<string, string[]>;
  /** What the viewer entered into values reading an input, by their keys (see entryKey); one
   * not there reads its initial value. */
  inputs: Record<string, unknown>;
  /** The sheet's own data loaded so far, by name (see SheetDef.data). */
  data: Record<string, unknown>;
  /** Tables whose rows couldn't be loaded, by id: why (see LoadState). What reads their rows
   * fails with it (see Evaluator.tableRows). */
  unavailable: Record<string, string>;
  /** The observations its values are calculated at, as the app works them out. */
  observations: Observations;
  /** The loaded rows its tables' rows come from (see Wires). */
  wires: string;
};

/** A page's loaded rows by table, as loaded (see RowsLoader: the rows of a table each gives
 * are worked out by each worker, e.g. a product's variants): sent to the workers once, by
 * id, for every session using them. */
export type Wires = { id: string; tables: Record<string, unknown[]> };

/** What a worker calculates in one go (an item of the pool's queue, see pool.ts): its target
 * keys (Mokhov et al. 2018, §3.1: a build brings its target keys, and everything they depend on,
 * up to date):
 * - a tree at an observation (a top row with every row under it, `rows` those loaded, see
 *   RowTree): every value of its rows and of those its rows column makes (see valueId), each
 *   column's own and, where it is averaged, its average; of a row the filters used in
 *   calculations hide (as the table hides it: neither it, nor a row above or under it, passes
 *   them or is pinned), only the values its filters read, its label (see TableDef.labels: it
 *   names the row wherever it is named, e.g. in a path) and its rows column (the rows it makes
 *   are the table's whatever passes, see compute/sheet.ts's `full`). The table shows them all;
 * - a widget at an observation: those of a tree of one row (see ONE_ROW), each entry's own value
 *   and, where it is averaged, its average;
 * - the values asked for of a table or a widget at other observations (see ValuesTarget). */
export type Target =
  | { kind: "tree"; table: string; rows: string[]; at: string }
  | { kind: "widget"; id: string; at: string }
  | ValuesTarget;

/** The values asked for at other observations than the one the page shows (a chart's, those a
 * calculation reads there: see WantedValue, WantedRows), and only they, with what they are
 * calculated from: demanded, as Adapton (Hammer et al. 2014) calculates only what is demanded,
 * not each observation's whole tree; of one partition of the observations (see
 * compute/sheet.ts's partitionOf), so those of a chart or an average are calculated by several
 * workers at once. Of a table's rows (`rows`, of one tree: rows made under them are a tree's
 * too) or a widget's one row (ONE_ROW), the values `slots` names (each by which of its values it is, see
 * How), at each of `at` (in the sheet's order). `gathered`: the rows a `rows` read reads (see
 * WantedRows): with those its rows column makes under them, each row's columns whose filters
 * are used in calculations first, the others only of the rows passing them (see
 * Evaluator.excluded). Each value by its id at its observation (see valueAt). */
export type ValuesTarget = {
  kind: "values";
  place: { table: string } | { widget: string };
  rows: string[];
  slots: { id: string; how: How }[];
  at: string[];
  gathered: boolean;
};

/** A row of a table as the page gathered it for a `rows` read: its key, and the values the read
 * reads of it, by column. */
export type GatheredRow = { key: string; values: Record<string, Wired> };

/** What an attempt asks the page for (see FromWorker's `paused`), given with its next attempt
 * (see Task) by its key (see wantedKey, rowsAt): a slot's value of a row (an entry's of its
 * widget's one row, ONE_ROW), which of its values it is, at an observation, where another item
 * calculates it: an entry of another widget (one not local, see SheetGraph.isLocal), or a value
 * at an observation outside the validity interval of the one reading it (see
 * Evaluator.across); */
export type WantedValue = { place: ValuePlace; row: string; how: How; at: string };

/** and the rows a `rows` read of an entry (`reader`, its key, see entryKey; `read`, its name)
 * reads, gathered at an observation (see GatheredRow). */
export type WantedRows = { reader: string; read: string; at: string };

/** A wanted value's key (see WantedValue). */
export const wantedKey = ({ place, row, how, at }: WantedValue) =>
  JSON.stringify([slotKey(place), row, how, at]);

/** Wanted rows' key (see WantedRows). */
export const rowsAt = ({ reader, read, at }: WantedRows) => `rows:${reader}:${read}@${at}`;

/** A value of a tree by its place in it: its row's key (see rowKeyOf; a widget's, ONE_ROW), its
 * column (a widget's entry), which of its values it is. */
export const valueId = (rowKey: string, column: string, how: How) => `${rowKey}/${column}#${how}`;

/** A value of a tree by its id (see valueId): its row and column. */
export const parseId = (id: string) => {
  const how = id.lastIndexOf("#");
  const column = id.lastIndexOf("/", how);
  return { row: id.slice(0, column), column: id.slice(column + 1, how) };
};

/** A value of a ValuesTarget by its place in it: its id (see valueId) at its observation (one
 * holds no "@", see ObservationOrder). */
export const valueAt = (rowKey: string, column: string, how: How, at: string) =>
  `${valueId(rowKey, column, how)}@${at}`;

/** A value of a ValuesTarget by its id (see valueAt): its row, column, which of its values it
 * is, and its observation. */
export const parseValueAt = (id: string) => {
  const at = id.lastIndexOf("@");
  const value = id.slice(0, at);
  return {
    ...parseId(value),
    how: value.slice(value.lastIndexOf("#") + 1) as How,
    at: id.slice(at + 1),
  };
};

/** An attempt at an item: its target, what the page gives it of what it asked for (see
 * WantedValue, WantedRows; by their keys): the values it reads that other items calculate
 * (`values`), the rows `rows` reads read (`rows`, those a filter used in calculations leaves out
 * left out); the values of it the page has already (see valueId; not calculated again), and
 * those the page failed (e.g. past their time limit): what reads them fails rather than
 * calculating them again. */
export type Task = {
  id: number;
  target: Target;
  values: Record<string, Wired>;
  rows: Record<string, GatheredRow[]>;
  has: string[];
  failed: Record<string, FailedData>;
};

export type { FailedData };

/** A value as it crosses: as it is, or its failure. */
export type Wired = { value: unknown } | { failed: FailedData };

/** A value as it crosses (see Wired). */
export const wired = (value: unknown): Wired =>
  value instanceof Failed ? { failed: value.toData() } : { value };

/** A value as it crossed (see Wired), its failure as a Failed again. */
export const unwired = (crossed: Wired): unknown =>
  "failed" in crossed ? Failed.of(crossed.failed) : crossed.value;

export type ToWorker =
  | { type: "setup"; setup: WorkerSetup }
  | { type: "wires"; wires: Wires }
  /** Loaded rows no session uses any more. */
  | { type: "drop-wires"; id: string }
  | { type: "session"; session: SessionData }
  /** A session no longer used (its sheet is gone and none of its items is left). */
  | { type: "close"; session: string }
  /** An attempt at an item, the one it calculates next. */
  | { type: "item"; session: string; task: Task }
  /** An item no longer wanted while it waited: what it loaded may go. */
  | { type: "drop"; item: number }
  /** Its turn to load scripts (see FromWorker's `load`). */
  | { type: "load" };

export type FromWorker =
  /** It has nothing to calculate: it takes the next item. */
  | { type: "ready" }
  /** Values of an item calculated so far (see valueId, valueAt; a "function" entry's as its
   * code, see shownOf: calculations read it where it is calculated, see SheetGraph.isLocal), and
   * the part of it it calculates next (a row, of a ValuesTarget at an observation: `row@at`;
   * null: none): its clock runs while it does (see pool.ts). */
  | { type: "progress"; item: number; values: [string, Wired][]; next: string | null }
  /** The attempt has calculated all it could: what is left needs what the page gives (values
   * other items calculate, `values`, and rows gathered, `rows`: given with the next attempt, see
   * Task), and data it loads (`loading`: told by `loaded-data` when it has). */
  | {
      type: "paused";
      item: number;
      values: WantedValue[];
      rows: WantedRows[];
      loading: boolean;
    }
  /** The data a paused item waited for has loaded. */
  | { type: "loaded-data"; item: number }
  /** The item is complete. */
  | { type: "done"; item: number }
  /** Not a value's failure but the engine's: the item's values not calculated fail with it. */
  | { type: "failed"; item: number; message: string }
  /** It would load scripts (a sheet's, see SheetLoader): once no other worker does (see pool.ts's
   * pageLoads), it is told to (ToWorker's `load`). */
  | { type: "load" }
  /** It has loaded its scripts: its own (once started), or a page's in its turn. */
  | { type: "loaded" };
