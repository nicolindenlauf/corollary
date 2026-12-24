/**
 * A worker's calculation of a page's values (see compute/pool.ts).
 *
 * Every value is a formula of what it declares it reads (see reads.ts): a column's of its row's
 * data, the same at every observation; of a series of its row's (see Series), at an observation
 * the series' newest observation up to it; of other columns of the same row, of related
 * rows of its table, their history, and widgets' entries. A widget is a table of one row (see
 * WidgetDef, ONE_ROW), its entries its columns: of all rows of tables, of other entries, the
 * sheet's data, or an input.
 *
 * In the terms of Mokhov, Mitchell & Peyton Jones (Build Systems à la Carte, ICFP 2018), a value
 * is a key, its formula with its reads a task (§3.2: its reads are the task's `fetch`), and its
 * reads are dynamic dependencies (§3.5: what a formula reads of a history, or of a `rows` read,
 * depends on values). An attempt (see worker/entry.ts) builds its item's target keys (see
 * protocol.ts's Target) with two schedulers (§4.1):
 * - suspending (§4.1.3), within an observation: a value reading one of its item's not calculated
 *   yet, which holds where it is read (see `across`), calculates it there and then, and goes on
 *   with it (on the call stack, as the paper's busy build system, §3.3), so each is calculated
 *   once its reads are;
 * - restarting (§4.1.2), across observations and items: a value reading what this worker doesn't
 *   have yet (a series' observation, loaded into its memory; a value another item calculates,
 *   see protocol.ts's WantedValue: an entry of another widget, or a value at another observation,
 *   as an average or a history reads them; the rows a `rows` read reads, gathered at an
 *   observation) is aborted (see Needs), the item paused until the page gives it what it needs
 *   (see protocol.ts's Task), then attempted again: what was calculated before is found in the
 *   session's store, so only the aborted values start over. The page has the values at other
 *   observations calculated by items of their own, those of each partition of the observations
 *   on a worker of its own (see compute/sheet.ts's partitionOf): in parallel (§6.2), each
 *   observation a part with its own time limit (see pool.ts).
 *
 * Its rebuilder (§4.2) uses deep constructive traces (§4.2.4, see value-keys.ts): each value is
 * kept in the session's store (calculated at most once in it: minimal, §2.1), and those that
 * change between observations (see SheetGraph.isDynamic) also in the worker's trace store (see
 * traces.ts) under their keys, which outlive the session: a new session (a setting changed)
 * finds there what the change didn't touch.
 *
 * Each value is calculated at the observation it holds since (see ObservationOrder.since: the
 * last of its change dates up to the one asked for, see changeDatesOf), and kept there: it is the
 * same at each observation until its next change date (its validity interval, the "valid time"
 * of Snodgrass & Ahn 1985), so a value that changes on few of the sheet's observations is
 * calculated on those few only, one that changes on none once.
 *
 * References (see README.md, "References"): Mokhov, Mitchell & Peyton Jones, Build Systems à la
 * Carte, ICFP 2018; Snodgrass & Ahn, A Taxonomy of Time in Databases, SIGMOD 1985.
 */
import type {
  Detailed,
  Field,
  FormulaFn,
  History,
  Inputs,
  Kind,
  Observed,
  Part,
  Read,
  ReadOf,
  Reads,
  Relation,
  Series,
  SlotDef,
  WantedObservation,
  WidgetPick,
} from "../../api.ts";
import {
  averageOf,
  averageValues,
  calcVariant,
  type How,
  shownVariant,
  variantsOf,
} from "../../engine/averages.ts";
import { codeOf } from "../../engine/code.ts";
import { Failed } from "../../engine/failed.ts";
import { cellValue, columnMatches } from "../../engine/filters.ts";
import {
  type ResolvedRead,
  type SheetGraph,
  slotKey,
  type ValuePlace,
} from "../../engine/graph.ts";
import { cellOrigin, columnKey, ONE_ROW } from "../../engine/keys.ts";
import { isLargeKind } from "../../engine/kinds.ts";
import {
  checkedAmount,
  checkedCount,
  checkedOffset,
  propagatesNone,
  type SeriesRead,
  seriesOf,
} from "../../engine/reads.ts";
import { CalculationError } from "../../engine/library.ts";
import { breakdownOf, listOf } from "../../engine/cells.ts";
import { changeDatesOf, type Span } from "../../engine/observations.ts";
import type { RowTree } from "../../engine/tree.ts";
import { type KeyInputs, ValueKeys } from "../../engine/value-keys.ts";
import type { FailedData, Task, WantedRows, WantedValue } from "../protocol.ts";
import { rowsAt, unwired, wantedKey } from "../protocol.ts";
import type { TraceStore } from "./traces.ts";
import type { ObservationStore } from "./observations.ts";

/** Thrown, not an error, by a value reading what the worker doesn't have yet: series'
 * observations, what the page gives (values other items calculate, rows gathered, see Task).
 * It aborts the value, as a restarting scheduler aborts a task fetching a key not built yet
 * (Mokhov et al. 2018, §4.1.2); its item is attempted again once it has them. */
export class Needs {
  readonly observations: WantedObservation[] = [];
  readonly values: WantedValue[] = [];
  readonly rows: WantedRows[] = [];

  /** Everything of `other` too (over a long history, too much to spread). */
  add(other: Needs) {
    for (const one of other.observations) this.observations.push(one);
    for (const one of other.values) this.values.push(one);
    for (const one of other.rows) this.rows.push(one);
  }

  /** Whether it needs anything. */
  any() {
    return this.observations.length + this.values.length + this.rows.length > 0;
  }

  /** Calculates a value; none where it needs what isn't here, added to these instead. */
  attempt<T>(calculate: () => T): { value: T } | null {
    try {
      return { value: calculate() };
    } catch (error) {
      if (!(error instanceof Needs)) throw error;
      this.add(error);
      return null;
    }
  }
}

/** Thrown by a history's `at` reading a value that is none (see History): the formula reading
 * it is none. */
class ReadNone {}
const READ_NONE = new ReadNone();

/** Thrown by a formula's read of a failed value (see Failed). */
class DependencyFailed {
  readonly failed: Failed;
  constructor(failed: Failed) {
    this.failed = failed;
  }
}

/** Thrown where a formula throws what is no value's failure (see CalculationError): the engine's
 * failure on its whole item, naming the value whose formula it is. */
class FormulaBroke extends Error {
  constructor(origin: string, error: unknown) {
    super(`${origin}: ${String(error)}`, { cause: error });
  }
  override toString() {
    return this.message;
  }
}

/** The failure a calculation's error stands for, if any: thrown as it is where what the value
 * reads of its own fails it (its series' observation, a table's rows or the sheet's own data,
 * unavailable). */
const failureOf = (error: unknown, key: string): Failed | null => {
  if (error instanceof Failed) return error;
  if (error instanceof CalculationError) return new Failed("error", key, false, error.message);
  if (error instanceof DependencyFailed) return error.failed.inheritedBy();
  return null;
};

/** A list column's fields (see Field): what its cell's groups and totals are of. */
const fieldsOfList = (spec: { id: string; fields?: Field[] }) => {
  if (!spec.fields) throw new Error(`The list ${spec.id} has no fields`);
  return spec.fields;
};

/** A slot's value as its cell (a column's, an entry's) holds it: a breakdown's parts with their
 * numbers and their summary (see Breakdown), a list's items with their groups and totals (see
 * ListCell), worked out with it (of a value with its detail, see Detailed, its cell's part); any
 * other as it is. */
const cellOf = (spec: SlotDef, value: unknown): unknown => {
  if ((spec.kind !== "breakdown" && spec.kind !== "list") || value === null || value === undefined)
    return value;
  const cell = (of: unknown) =>
    spec.kind === "breakdown"
      ? breakdownOf(spec.partSummary, of as Partial<Record<string, Part>>)
      : listOf(fieldsOfList(spec), of as unknown[]);
  if (cellValue(spec, value) === value) return cell(value);
  const { value: own, detail } = value as Detailed<unknown>;
  return { value: own === null ? null : cell(own), detail };
};

/** A value's observations as a history read reads them: each it may change on, ascending, and
 * its value at one of them as the reader reads it. */
type Timeline = { at: string[]; valueOn: (at: string) => unknown };

/** What a session's evaluator is made of: what its values' keys are (see KeyInputs), and
 * where they are kept. */
type EvaluatorInput = KeyInputs & {
  traces: TraceStore;
  /** The worker's series' observations in memory (see observations.ts). */
  observations: ObservationStore;
  /** Large values of past observations it remembers (see WorkerConfig.largeRemembered). */
  largeRemembered: number;
};

/** A slot's value of a row (an entry's of its widget's one row, see ONE_ROW) in an evaluator's
 * session store, at the observation it holds since (see Evaluator.since), by which of its
 * values it is (see How). */
const cacheKeyOf = (place: ValuePlace, rowKey: string, at: string, how: How) =>
  `${slotKey(place)}/${rowKey}@${at}${how === "average" ? "#average" : ""}`;

/** Where a slot's value of a row is, as a failure names it (see Failed.origin): a cell's (see
 * cellOrigin), an entry's key. */
const originOf = (place: ValuePlace, rowKey: string) =>
  "table" in place ? cellOrigin(place.table, place.column, rowKey) : slotKey(place);

/** Fails the value of `origin` where what it reads couldn't be loaded: the rows of a table, or a
 * piece of the sheet's own data, by its name among those that couldn't (see Unavailable). */
const failIfUnavailable = (unavailable: Record<string, string>, name: string, origin: string) => {
  if (Object.hasOwn(unavailable, name))
    throw new Failed("unavailable", origin, false, unavailable[name]);
};

export class Evaluator {
  readonly graph: SheetGraph;
  /** The observation values are shown at (see Observations.current). */
  readonly current: string;
  private readonly input: EvaluatorInput;
  /** The observations a slot's value of a row may change on (see changeDatesOf). */
  private readonly changeDates: (place: ValuePlace, rowKey: string) => string[];
  /** Its values' keys (see ValueKeys). */
  private readonly keys: ValueKeys;
  /** Each table's rows in their tree: those loaded, and those its rows column has made so far
   * (see `make`), by the row making them. */
  private readonly trees: Map<string, RowTree>;
  private readonly madeBy = new Map<string, Map<string, string[]>>();
  private readonly values = new Map<string, unknown>();
  /** Large values of past observations (see `remember`): the last few only. */
  private readonly large = new Map<string, unknown>();
  /** Values to calculate once the one being calculated is done (see readLater), and how deep
   * calculations are nested now. */
  private readonly afterwards: (() => void)[] = [];
  private depth = 0;
  private drainingLater = false;
  /** The attempt running: its item, and what the page gave it (see Task). */
  private given: Pick<Task, "target" | "values" | "rows"> | null = null;

  constructor(input: EvaluatorInput) {
    this.input = input;
    this.keys = new ValueKeys(input);
    this.graph = input.graph;
    this.current = input.order.current;
    // Only a table whose rows column makes rows has any added (see `make`).
    this.trees = new Map(
      [...input.rows].map(([table, tree]) => [
        table,
        input.graph.rowsColumnOf(table) === null ? tree : tree.copy(),
      ]),
    );
    this.changeDates = changeDatesOf({
      graph: input.graph,
      order: input.order,
      row: (table, rowKey) => this.row(table, rowKey),
      rowKeys: (table) => this.rowKeys(table),
      related: (table, rowKey, relation) => this.relatedRows(table, rowKey, relation),
      filtered: (table) => this.filteredColumns(table),
    });
  }

  // --------------------------------------------------------------------------------------
  //   Targets (see protocol.ts)
  // --------------------------------------------------------------------------------------

  /** The sheet's observations (see ObservationOrder). */
  get order() {
    return this.input.order;
  }

  /** The attempt running (see Task): what it calculates next reads what the page gave it. */
  give(given: Pick<Task, "target" | "values" | "rows">) {
    this.given = given;
  }

  private attempt() {
    if (this.given === null) throw new Error("A value calculated outside an attempt");
    return this.given;
  }

  /** A slot's value of a row (an entry's of its widget's one row, see ONE_ROW) at an
   * observation: its average over its observations around it (see averageOf), or its own. */
  value(place: ValuePlace, rowKey: string, at: string, how: How): unknown {
    return how === "average"
      ? this.averaged(place, rowKey, at)
      : this.evaluateOwn(place, rowKey, at);
  }

  /** Which of a slot's values its item holds (see variantsOf). */
  variants(slot: string): How[] {
    return variantsOf(this.graph, this.input.settings, slot);
  }

  /** A value the page has failed (e.g. past its time limit, see pool.ts): read as failed, not
   * calculated again, at every observation it holds over (see `since`; at `at` alone where that
   * needs what the worker doesn't have yet). */
  fail(place: ValuePlace, rowKey: string, at: string, how: How, failed: FailedData) {
    const since = new Needs().attempt(() => this.since(place, rowKey, at));
    this.values.set(cacheKeyOf(place, rowKey, since?.value ?? at, how), Failed.of(failed));
  }

  /** The observation a slot's value of a row at `at` holds since (see ObservationOrder.since):
   * the last of its change dates up to it, where it is calculated (see the top). */
  private since(place: ValuePlace, rowKey: string, at: string): string {
    return this.input.order.since(this.changeDates(place, rowKey), at);
  }

  // --------------------------------------------------------------------------------------
  //   Rows
  // --------------------------------------------------------------------------------------

  /** A table's rows, each before those under it: those loaded, and those its rows column makes
   * (see `make`). */
  rowKeys(table: string) {
    return this.treeOf(table)
      .childrenOf(null)
      .flatMap((top) => [top, ...this.relatedRows(table, top, "descendants")]);
  }

  /** A table's rows in their tree, those made so far among them (see `make`). */
  private treeOf(table: string): RowTree {
    const tree = this.trees.get(table);
    if (tree === undefined) throw new Error(`Unknown table ${table}`);
    return tree;
  }

  /** Whether a table has a row: loaded, or made so far (see `make`). */
  hasRow(table: string, rowKey: string): boolean {
    return this.treeOf(table).has(rowKey);
  }

  row(table: string, rowKey: string) {
    const tree = this.treeOf(table);
    if (!tree.has(rowKey)) throw new Error(`Unknown row ${table}/${rowKey}`);
    return tree.get(rowKey);
  }

  /** The rows a row's rows column makes (see TableDef), by their keys: its value evaluated
   * (where the page shows values: a table's rows are the same at every observation), each row
   * it makes added to the table's tree under it (see RowTree.add). */
  make(table: string, rowKey: string): string[] {
    const column = this.graph.rowsColumnOf(table);
    if (column === null) return [];
    let byRow = this.madeBy.get(table);
    if (byRow === undefined) this.madeBy.set(table, (byRow = new Map()));
    const known = byRow.get(rowKey);
    if (known !== undefined) return known;
    const value = this.evaluateOwn({ table, column: column.id }, rowKey, this.current);
    const tree = this.treeOf(table);
    const keys = tree.add(Array.isArray(value) ? value : [], rowKey);
    for (const key of keys) this.keys.made(table, key, tree.get(key));
    byRow.set(rowKey, keys);
    return keys;
  }

  /** The rows nested under a row, in their order: those loaded, and those made under it (by it,
   * or by a row above it, see `make`). */
  private childKeys(table: string, rowKey: string): readonly string[] {
    const tree = this.treeOf(table);
    for (const maker of [...tree.ancestorsOf(rowKey).reverse(), rowKey]) this.make(table, maker);
    return tree.childrenOf(rowKey);
  }

  /** The rows of a table related to a row (see Relation), in their order: those its rows
   * column makes among them (see `make`). */
  relatedRows(table: string, rowKey: string, relation: Relation): string[] {
    const tree = this.treeOf(table);
    switch (relation) {
      case "parent": {
        const parent = tree.parentOf(rowKey);
        return parent === null ? [] : [parent];
      }
      case "children":
        return [...this.childKeys(table, rowKey)];
      case "descendants":
        return this.childKeys(table, rowKey).flatMap((child) => [
          child,
          ...this.relatedRows(table, child, "descendants"),
        ]);
      case "ancestors":
        return tree.ancestorsOf(rowKey);
    }
  }

  // --------------------------------------------------------------------------------------
  //   Averages
  // --------------------------------------------------------------------------------------

  /** A slot's value of a row (an entry's of its widget's one row, see ONE_ROW) averaged over
   * its observations around `at` (see averageOf), as its kind averages (see averages.ts):
   * of its own values, a failed one failing the average; at the observation it holds since
   * (see `since`: around it). Traced as its own values are (see `traced`). */
  private averaged(place: ValuePlace, rowKey: string, asked: string): unknown {
    const at = this.since(place, rowKey, asked);
    const cacheKey = cacheKeyOf(place, rowKey, at, "average");
    if (this.values.has(cacheKey)) return this.values.get(cacheKey);
    const spec = this.graph.defOf(place);
    const window = averageOf(this.graph, this.input.settings, slotKey(place));
    const own: Timeline = {
      at: this.changeDates(place, rowKey),
      valueOn: (on) => this.across(place, rowKey, "own", on, at),
    };
    let value: unknown;
    try {
      const variant = `#average${window.past}+${window.future}`;
      value = this.traced(this.valueKey(place, rowKey, at, variant), spec.kind, () =>
        averageValues(
          spec,
          this.valuesAt(own, at, this.input.order.around(own.at, at, window)).map(
            // A failed one fails it (as its own, inherited): thrown, it isn't traced (a
            // failure, e.g. past the time limit, isn't what the key's inputs give).
            ({ value: observed }) => {
              if (observed instanceof Failed) throw new DependencyFailed(observed);
              return observed;
            },
          ),
        ),
      );
    } catch (error) {
      const failed = failureOf(error, originOf(place, rowKey));
      if (!failed) throw error;
      value = failed;
    }
    this.values.set(cacheKey, value);
    return value;
  }

  /** A slot's value's key (see value-keys.ts): a column's of a row, an entry's. */
  private valueKey(place: ValuePlace, rowKey: string, at: string, variant = ""): string {
    return "table" in place
      ? this.keys.cell(place.table, rowKey, place.column, at, variant)
      : this.keys.entry(place.widget, place.entry, at, variant);
  }

  // --------------------------------------------------------------------------------------
  //   Values
  // --------------------------------------------------------------------------------------

  /** A slot's value of a row as calculations see it: averaged where the average is used in
   * calculations, else its own. */
  private evaluate(place: ValuePlace, rowKey: string, at: string): unknown {
    return this.value(
      place,
      rowKey,
      at,
      calcVariant(this.graph, this.input.settings, slotKey(place)),
    );
  }

  /** A slot's own value of a row (see ownValue): calculated there and then where it isn't yet
   * (a suspending scheduler, see the top); once the outermost calculation is done, the values
   * queued to be calculated after it (see readLater). */
  private evaluateOwn(place: ValuePlace, rowKey: string, at: string): unknown {
    this.depth++;
    try {
      return this.ownValue(place, rowKey, at);
    } finally {
      this.depth--;
      if (this.depth === 0 && this.afterwards.length > 0 && !this.drainingLater) this.drainLater();
    }
  }

  /** The values queued to be calculated after the one being calculated (see readLater); one
   * that can't be yet (needing data) is left (one failing is kept as failed, see ownValue). */
  private drainLater() {
    this.drainingLater = true;
    try {
      for (let task = this.afterwards.shift(); task; task = this.afterwards.shift()) {
        try {
          task();
        } catch (error) {
          if (!(error instanceof Needs)) throw error;
        }
      }
    } finally {
      this.drainingLater = false;
    }
  }

  /** A large value of a past observation was calculated, which isn't cached: the values
   * reading it at that observation that are cached (not large themselves), of the rows they
   * read it of, are calculated right after, while it is still in memory, rather than
   * calculating it again whenever one of them is asked for (e.g. every result of a run, once
   * one of them is averaged over runs). */
  private readLater(table: string, rowKey: string, column: string, at: string) {
    const INVERSE: Record<Relation, Relation> = {
      parent: "children",
      children: "parent",
      descendants: "ancestors",
      ancestors: "descendants",
    };
    for (const { reader, relation } of this.graph.readersOf(columnKey(table, column))) {
      const node = this.graph.node(reader);
      if (node.type !== "column" || node.table !== table || isLargeKind(node.spec.kind)) continue;
      const rows =
        relation === null ? [rowKey] : this.relatedRows(table, rowKey, INVERSE[relation]);
      for (const row of rows)
        this.afterwards.push(() => {
          const place = { table, column: node.spec.id };
          if (this.values.has(cacheKeyOf(place, row, this.since(place, row, at), "own"))) return;
          this.evaluateOwn(place, row, at);
        });
    }
  }

  /** A value found in the trace store by its key (see traces.ts: constructCT), or calculated
   * and recorded there (recordCT): one depending on series or runs (see SheetGraph.isDynamic);
   * others are cheap, kept in the session's store only (`key` null). A failure is never recorded
   * (a value failing, or reading one that failed, throws, see failureOf): what failed (e.g. past
   * the time limit, its data not loaded) isn't what the key's inputs give, so a new session
   * calculates it again. */
  private traced<T>(key: string | null, kind: Kind | null, calculate: () => T): T {
    const { traces } = this.input;
    if (key !== null) {
      const found = traces.construct(key);
      if (found) return found.value as T;
    }
    const value = calculate();
    if (key !== null) traces.record(key, value, kind !== null && isLargeKind(kind));
    return value;
  }

  /** A slot's own value of a row (an entry's of its widget's one row, see ONE_ROW): its
   * formula of its reads (on a row with rows nested under it, its formula for those where it
   * has one, see ColumnDef.nested); a path column's, where the row is in its tree (see
   * RowTree.pathOf: its formula, after the row making it); at the observation it holds since
   * (see `since`). One reading its row's series is looked up anew each time (cheap), neither
   * cached nor traced: letting go of an observation frees it, and the observations are kept
   * themselves (see observations.ts). */
  private ownValue(place: ValuePlace, rowKey: string, asked: string): unknown {
    const at = this.since(place, rowKey, asked);
    const cacheKey = cacheKeyOf(place, rowKey, at, "own");
    if (this.values.has(cacheKey)) return this.values.get(cacheKey);
    if (this.large.has(cacheKey)) return this.large.get(cacheKey);
    const key = slotKey(place);
    const spec = this.graph.defOf(place);
    const fromSeries = this.graph.readsSeries(key);
    let value: unknown;
    try {
      const nested =
        "table" in place &&
        spec.nested !== undefined &&
        this.childKeys(place.table, rowKey).length > 0;
      const { formula } = nested ? spec.nested! : spec;
      const reads = this.graph.readsOf(key, nested);
      value =
        "table" in place && spec.kind === "path"
          ? this.treeOf(place.table).pathOf(rowKey)
          : this.traced(
              this.graph.isDynamic(key) && !fromSeries ? this.valueKey(place, rowKey, at) : null,
              spec.kind,
              () =>
                cellOf(
                  spec,
                  this.solve(originOf(place, rowKey), formula, reads, (read, name) =>
                    this.readValue(place, rowKey, at, read, name),
                  ),
                ),
            );
    } catch (error) {
      // A value it reads failed, or its code: it fails.
      const failed = failureOf(error, originOf(place, rowKey));
      if (!failed) throw error;
      value = failed;
    }
    if (fromSeries) return value;
    // A large value of a past observation isn't cached: a long history calculates thousands of
    // them (e.g. a series' observation filtered), each as large, only to calculate what is
    // kept from them.
    if (!isLargeKind(spec.kind) || at === this.since(place, rowKey, this.current)) {
      this.values.set(cacheKey, value);
    } else {
      this.remember(cacheKey, value);
      if ("table" in place) this.readLater(place.table, rowKey, place.column, at);
    }
    return value;
  }

  /** A series' observation at `at`, as a value reading it reads it (see reads.ts's series): the
   * newest up to then, none before its first; asked for where not loaded yet (see Needs),
   * failing the value reading it where it can't be loaded. */
  private observationAt(
    read: SeriesRead,
    table: string,
    rowKey: string,
    column: string,
    at: string,
  ): unknown {
    const series = seriesOf(read, this.row(table, rowKey));
    const observation = this.input.order.asOf(series.observations, at);
    if (observation === null) return null;
    const { observations } = this.input;
    const wanted = this.wanted(series, observation.key);
    const found = observations.get(wanted);
    if (found !== undefined) return found.value;
    if (!observations.isUnavailable(wanted)) {
      const needs = new Needs();
      needs.observations.push(wanted);
      throw needs;
    }
    throw new Failed("unavailable", cellOrigin(table, column, rowKey));
  }

  /** An observation as its loader is asked for it: a series' newest in the version the series
   * has (see Series). */
  private wanted(series: Series, key: string): WantedObservation {
    return series.observations.at(-1)?.key === key
      ? { key, version: series.newestVersion }
      : { key };
  }

  /** A large value of a past observation, for the values read of it next (e.g. a run's
   * results, each reading the run's log): the last few only. */
  private remember(cacheKey: string, value: unknown) {
    this.large.set(cacheKey, value);
    if (this.large.size > this.input.largeRemembered)
      this.large.delete(this.large.keys().next().value!);
  }

  /** The value of the formula of `origin`: its function of its declared reads' values (each
   * `valueOf`, by its name), read in turn; none, without calculating it, where a value it reads
   * is none (see reads.ts's propagatesNone). */
  private solve(
    origin: string,
    fn: FormulaFn,
    reads: Map<string, ResolvedRead>,
    valueOf: (read: ReadOf<unknown>, name: string) => unknown,
  ): unknown {
    const inputs: Record<string, unknown> = {};
    for (const [name, { spec }] of reads) {
      const value = valueOf(spec as ReadOf<unknown>, name);
      if ((value === null || value === undefined) && propagatesNone(spec)) return null;
      inputs[name] = value;
    }
    let value: unknown;
    try {
      value = fn(inputs as Inputs<Reads>);
    } catch (error) {
      if (error === READ_NONE) return null;
      // What it reads of a history may need what isn't there, or have failed, or broken itself.
      if (error instanceof Needs || error instanceof FormulaBroke || failureOf(error, origin))
        throw error;
      throw new FormulaBroke(origin, error);
    }
    if (value === undefined)
      throw new FormulaBroke(origin, `A formula gave no value: ${codeOf(fn)}`);
    return value;
  }

  /** What a read (by its name) gives (see reads.ts) to a slot's value of a row (an entry's of
   * its widget's one row). A value read from a failed one fails too. */
  private readValue(
    place: ValuePlace,
    rowKey: string,
    at: string,
    read: ReadOf<unknown>,
    name: string,
  ): unknown {
    const key = slotKey(place);
    const checked = (value: unknown) => {
      if (value instanceof Failed) throw new DependencyFailed(value);
      return value;
    };
    const ofRow = () => {
      if (!("table" in place)) throw new Error(`${key} reads a row without one`);
      return place;
    };
    switch (read.from) {
      case "observation":
        return at;
      case "input": {
        // An entry's value, a column's by row (see ColumnSettings.input).
        if (!Object.hasOwn(this.input.inputs, key)) return read.initial;
        const entered = this.input.inputs[key];
        if (!("table" in place)) return entered;
        const byRow = entered as Record<string, unknown>;
        return Object.hasOwn(byRow, rowKey) ? byRow[rowKey] : read.initial;
      }
      case "sheetData": {
        const { data, unavailable } = this.input;
        failIfUnavailable(unavailable.data, read.data, originOf(place, rowKey));
        // None while it loads.
        const loaded = data[read.data];
        return loaded === undefined ? null : (read.take(loaded as never) ?? null);
      }
      case "widget": {
        if (!read.overTime) return this.picked(read.widget, read, at);
        const entry = { widget: read.widget, entry: read.entries![0] };
        return this.historyOf(
          {
            at: this.changeDates(entry, ONE_ROW),
            valueOn: (on) => this.entryRead(entry.widget, entry.entry, on, at),
          },
          at,
        );
      }
      case "rows":
        return this.tableRows(key, name, read, at);
      case "data":
        return read.take(this.row(ofRow().table, rowKey) as never) ?? null;
      case "series":
        return this.observationAt(read, ofRow().table, rowKey, ofRow().column, at);
      case "family": {
        // What chooses it: a column of the row, or a widget's entry (as a calculation reads it).
        const { by } = read;
        const value = checked(
          "column" in by
            ? this.evaluate({ table: ofRow().table, column: by.column }, rowKey, at)
            : this.entryRead(by.widget, by.entry, at, at),
        );
        const named = value === null || value === undefined ? null : read.nameOf(value as never);
        if (named === null) return null;
        const widget = read.widgetOf(named);
        if (!read.widgets.includes(widget))
          throw new Error(`${key} reads unknown widget ${widget}`);
        return this.picked(widget, read, at);
      }
      case "column": {
        const column = { table: ofRow().table, column: read.column };
        if (read.overTime) {
          const how = calcVariant(this.graph, this.input.settings, slotKey(column));
          return this.historyOf(
            {
              at: this.changeDates(column, rowKey),
              valueOn: (on) => this.across(column, rowKey, how, on, at),
            },
            at,
          );
        }
        if (read.relation === null) return checked(this.evaluate(column, rowKey, at));
        const values = this.relatedRows(column.table, rowKey, read.relation).map((related) =>
          checked(this.evaluate(column, related, at)),
        );
        return read.relation === "parent" ? (values[0] ?? null) : values;
      }
    }
  }

  /** What a read picks of a widget's entries (see reads.ts's WidgetPick), as calculations read
   * each (see entryRead): one of them failed that it picks fails it. What any of them needs
   * that the worker doesn't have yet is asked for at once (see Needs). */
  private picked(widget: string, read: ReadOf<unknown> & WidgetPick, at: string): unknown {
    const ids = read.entries ?? this.graph.widgetSpec(widget).entries.map((entry) => entry.id);
    const needs = new Needs();
    const values: Record<string, unknown> = {};
    for (const id of ids) {
      const read = needs.attempt(() => this.entryRead(widget, id, at, at));
      if (read !== null) values[id] = read.value;
    }
    if (needs.any()) throw needs;
    for (const id of ids) {
      const value = values[id];
      if (value instanceof Failed) throw new DependencyFailed(value);
    }
    return read.one ? values[ids[0]] : values;
  }

  /** A widget's entry at `at` as a calculation at `from` reads it (see `across`): its average
   * where calculations use it (see calcVariant), else its own. */
  private entryRead(widget: string, entry: string, at: string, from: string): unknown {
    const place = { widget, entry };
    return this.across(
      place,
      ONE_ROW,
      calcVariant(this.graph, this.input.settings, slotKey(place)),
      at,
      from,
    );
  }

  /** A slot's value of a row (an entry's of its widget's one row), which of its values `how`
   * says, at `on`, as a calculation at `from` reads it. Calculated here and then (the suspending
   * scheduler, see the top) where it is local (see SheetGraph.isLocal), or where it is of this
   * item's place (see `ownsPlace`) and holds over `from` too (the same validity interval, see
   * `since`: the value at `from`'s, a value that never changes the same everywhere). Else given
   * with the attempt (see Task.values), or asked of the page (the restarting scheduler, see
   * Needs), at the observation it holds since (an entry's, the one the page shows where it holds
   * there too: its widget's item there has it): another item calculates it, those at other
   * observations in parallel (see the top). */
  private across(place: ValuePlace, rowKey: string, how: How, on: string, from: string): unknown {
    const since = this.since(place, rowKey, on);
    const local = "widget" in place && this.graph.isLocal(slotKey(place));
    if (local || (this.ownsPlace(place) && since === this.since(place, rowKey, from)))
      return this.value(place, rowKey, on, how);
    const at =
      "widget" in place && since === this.since(place, rowKey, this.current) ? this.current : since;
    const wanted = { place, row: rowKey, how, at };
    const given = this.attempt().values[wantedKey(wanted)];
    if (given !== undefined) return unwired(given);
    const needs = new Needs();
    needs.values.push(wanted);
    throw needs;
  }

  /** Whether the item this attempt calculates is of a slot's place (see protocol.ts's Target):
   * of its table (a tree of it, a ValuesTarget of its rows), of its widget (its item, a
   * ValuesTarget of it). */
  private ownsPlace(place: ValuePlace): boolean {
    const { target } = this.attempt();
    if ("table" in place)
      return (
        (target.kind === "tree" && target.table === place.table) ||
        (target.kind === "values" && "table" in target.place && target.place.table === place.table)
      );
    return (
      (target.kind === "widget" && target.id === place.widget) ||
      (target.kind === "values" && "widget" in target.place && target.place.widget === place.widget)
    );
  }

  // --------------------------------------------------------------------------------------
  //   Histories
  // --------------------------------------------------------------------------------------

  /** A value's values at its observations in a span up to `at` (see ObservationOrder.span),
   * ascending, each with how far back it lies (as History's `at` counts). Everything any of them
   * needs that the worker doesn't have yet is asked for at once (see Needs). */
  private observed(series: Timeline, at: string, span: Span): Observed<unknown>[] {
    return this.valuesAt(series, at, this.input.order.span(series.at, at, span));
  }

  /** A series' values at some of its observations (`dates`, ascending), each by how far it
   * lies from `at` (see Observed: before it back, after it forward), as `at` reads them; each
   * worked out outwards from `at` (see ObservationOrder.outwardRank), so what they need is asked
   * for in that order. */
  private valuesAt(series: Timeline, at: string, dates: string[]): Observed<unknown>[] {
    const { order } = this.input;
    // Where `at` lies among them: the last up to it.
    const here = order.upTo(dates, at).length - 1;
    const needs = new Needs();
    const read = new Map(
      order.outwards(dates, at).map((d) => [d, needs.attempt(() => series.valueOn(d))]),
    );
    if (needs.any()) throw needs;
    return dates.flatMap((d, index) => {
      const found = read.get(d);
      return found === null || found === undefined
        ? []
        : [{ at: d, offset: index - here, value: found.value }];
    });
  }

  /** A series' history as a formula evaluated at `at` reads it (see History): a value it reads
   * that failed fails it. */
  private historyOf(series: Timeline, at: string): History<unknown> {
    // The values read, for as long as the formula reading them calculates: one reading back
    // step by step reads each once (a large one of a past day isn't cached).
    const read = new Map<string, unknown>();
    const remembered: Timeline = {
      at: series.at,
      valueOn: (on) => {
        if (!read.has(on)) read.set(on, series.valueOn(on));
        return read.get(on);
      },
    };
    const list = (span: Span) =>
      this.observed(remembered, at, span).map((entry) => {
        if (entry.value instanceof Failed) throw new DependencyFailed(entry.value);
        return entry;
      });
    return {
      at: (offset) => {
        const all = this.input.order.upTo(remembered.at, at);
        const on = all[all.length - 1 + checkedOffset(offset)];
        // Further back than there is: none.
        if (on === undefined) throw READ_NONE;
        let value: unknown;
        try {
          value = remembered.valueOn(on);
        } catch (error) {
          // Walking back step by step: what lies as far back again is asked for with it.
          if (!(error instanceof Needs)) throw error;
          for (const further of all.slice(
            Math.max(0, all.length - 1 + 2 * offset),
            all.length - 1 + offset,
          ))
            error.attempt(() => remembered.valueOn(further));
          throw error;
        }
        if (value instanceof Failed) throw new DependencyFailed(value);
        if (value === null || value === undefined) throw READ_NONE;
        return value;
      },
      last: (count) => list({ last: checkedCount(count) }),
      within: (amount) => list({ within: checkedAmount(amount) }),
      all: () => list({ all: true }),
    };
  }

  // --------------------------------------------------------------------------------------
  //   Rows read
  // --------------------------------------------------------------------------------------

  /** The columns of a table whose filters are used in calculations (see CalcSettings). */
  filteredColumns(table: string): string[] {
    const { filters } = this.input.settings;
    return this.graph
      .tableSpec(table)
      .columns.flatMap((column) =>
        filters[columnKey(table, column.id)] === undefined ? [] : [column.id],
      );
  }

  /** Whether a row fails a filter used in calculations (see CalcSettings) at `at`, by its own
   * values (`variant`: as calculations read them, or as the page shows them): a failed one
   * filters as no value, as the table filters it (see rows.ts). */
  private failsFilters(
    table: string,
    rowKey: string,
    at: string,
    variant: typeof calcVariant,
  ): boolean {
    const { filters } = this.input.settings;
    return this.filteredColumns(table).some((id) => {
      const place = { table, column: id };
      const how = variant(this.graph, this.input.settings, slotKey(place));
      const value = this.value(place, rowKey, at, how);
      return !columnMatches(
        this.graph.defOf(place),
        value instanceof Failed ? null : value,
        filters[columnKey(table, id)],
        rowKey,
      );
    });
  }

  /** Whether the filters used in calculations leave a row out of what reads its table's rows
   * at `at`: it neither passes them nor is pinned (see SessionData.pinned). One shown only for
   * a row above or under it is left out too (see handles/table.ts: drawn, not counted). */
  excluded(table: string, rowKey: string, at: string): boolean {
    return !this.isPinned(table, rowKey) && this.failsFilters(table, rowKey, at, calcVariant);
  }

  /** Whether nothing asks for a row's values at `at` for itself: what reads its table's rows
   * leaves it out (see `excluded`), and the table doesn't list it, by its values as it shows
   * them (a column averaged only there may pass where its own value doesn't). */
  unasked(table: string, rowKey: string, at: string): boolean {
    return this.excluded(table, rowKey, at) && this.failsFilters(table, rowKey, at, shownVariant);
  }

  /** Whether a row is pinned (see SessionData.pinned): it counts as passing the filters. */
  private isPinned(table: string, rowKey: string): boolean {
    return this.input.pinned[table]?.includes(rowKey) ?? false;
  }

  /** Columns of every row of a table a `rows` read (`read`, by name) of the entry `key` reads,
   * by their names there: of the rows the page gathered at `at` (their values given, by
   * column, see Task.rows), those a filter used in calculations leaves out left out. Where the
   * table's rows couldn't be loaded, it fails (see Unavailable). */
  private tableRows(
    key: string,
    read: string,
    { table, columns }: Extract<Read, { from: "rows" }>,
    at: string,
  ): Record<string, unknown>[] {
    failIfUnavailable(this.input.unavailable.tables, table, key);
    const wanted = { reader: key, read, at };
    const given = this.attempt().rows[rowsAt(wanted)];
    if (given === undefined) {
      const needs = new Needs();
      needs.rows.push(wanted);
      throw needs;
    }
    const named = Object.entries(columns).map(([name, of]) => {
      if (of.from !== "column") throw new Error(`${key} reads ${name} of its rows, not a column`);
      return [name, of.column] as const;
    });
    return given.map((row) =>
      Object.fromEntries(
        named.map(([name, column]) => {
          const value = row.values[column];
          if (value === undefined)
            throw new Error(`${key} reads ${column} of its rows without being given it`);
          const crossed = unwired(value);
          if (crossed instanceof Failed) throw new DependencyFailed(crossed);
          return [name, crossed];
        }),
      ),
    );
  }
}
