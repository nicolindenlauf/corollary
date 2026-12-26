/**
 * The keys values are kept under (the page's query cache, a worker's trace store, see
 * compute/worker/traces.ts): a key names everything a value depends on, so a value never changes
 * under its key, and a changed dependency is a new key. In the terms of Mokhov, Mitchell &
 * Peyton Jones (Build Systems à la Carte, ICFP 2018), a key is a deep constructive trace
 * (§4.2.4): the hash (§3.1) of a value's terminal inputs, not of the values it reads in
 * between, so a value is found without first bringing those up to date, and none is calculated
 * again where its inputs are the same; it is self-tracking (§6.5): a formula's code is one of
 * its inputs. As every deep trace, it holds only for deterministic formulas (§4.2.4, §6.4's
 * Frankenbuild: one reading the clock, or chance, would be kept as it first came out), and has
 * no early cutoff (§2.3: a value read that comes out the same as before still keys its readers
 * anew).
 *
 * A key names what the value is and where (its column and row, or its widget's entry; its
 * observation), the settings and inputs of everything it is calculated from (of those only what
 * it reads: a filter of a table whose rows it reads, an average where calculations read it; see
 * settingsHash), how each of those is calculated (its code), and the data of the rows it
 * reads: its own row's, its table's where it reads related rows, the tables' whose rows it reads
 * (see `rows` reads), itself, through what it reads, or through what these rows are filtered by
 * (see loadsOf). A row's data counts the newest observation of each series its table reads (its
 * date and version, see Series) only for observations from that one on: earlier ones never see
 * it, so a new one keys anew only what it can change (a series' earlier entries never change).
 * It counts what the viewer entered into it too (its columns reading an input, see
 * ColumnSettings.input), so a row entered keys anew only what reads it. A value reading a
 * series, or reading back (over time, or an average), counts the sheet's observations up to its
 * own (see ObservationOrder.prefixOf): which of a series' entries it can see (see asOf), and how
 * far back it can read.
 */
import type { FormulaFn, Read } from "../api.ts";
import { averageOf, calcVariant, isAveraged } from "./averages.ts";
import { columnKey, entryKey, ONE_ROW } from "./keys.ts";
import { type SeriesRead, seriesOf, slotInput } from "./reads.ts";
import { codeOf } from "./code.ts";
import type { Unavailable } from "./failed.ts";
import type { Loads, SheetGraph } from "./graph.ts";

import type { ObservationOrder } from "./observations.ts";
import type { CalcSettings } from "./settings.ts";
import type { RowTree } from "./tree.ts";

/** A short hash of a text (cyrb53). */
export const hash = (text: string) => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};

/** Each row's own data hashed (see ownHash), by what tells its table's series reads apart. */
const ownHashes = new WeakMap<object, Map<string, string>>();

/** A row's own data, as its values' keys count it: without the series its table's columns read
 * of it (`reads`, told apart by `of`: their sources and takes), whose observations count by
 * their dates instead (see ValueKeys.rowHash). A series is left out as the row holds it: the
 * object a read takes of the row, and its observations; one its take makes anew counts with the
 * row's data (a new observation then keys every value of the row anew). Hashed once per row and
 * reads. */
const ownHash = (row: unknown, reads: readonly SeriesRead[], of: string) => {
  if (typeof row !== "object" || row === null) return hash(String(row));
  let byReads = ownHashes.get(row);
  if (byReads === undefined) ownHashes.set(row, (byReads = new Map()));
  let found = byReads.get(of);
  if (found === undefined) {
    const series = new Set<unknown>(
      reads.flatMap((read) => {
        const taken = seriesOf(read, row);
        return [taken, taken.observations];
      }),
    );
    // Nothing where the row is itself the series a read takes.
    const own = JSON.stringify(row, (_key, value: unknown) =>
      series.has(value) ? undefined : value,
    ) as string | undefined;
    found = hash(own ?? "");
    byReads.set(of, found);
  }
  return found;
};

/** What a sheet's keys are made of. */
export type KeyInputs = {
  graph: SheetGraph;
  settings: CalcSettings;
  /** Each table's rows pinned, of tables a filter used in calculations filters (see
   * SessionData.pinned): what a widget reading the table reads of it. */
  pinned: Record<string, string[]>;
  /** What the viewer entered into values reading an input, by their keys (see entryKey). */
  inputs: Record<string, unknown>;
  /** The sheet's own data loaded so far, by name (see SheetDef.data). */
  data: Record<string, unknown>;
  /** Each table's rows as loaded, in their tree (see RowTree). */
  rows: ReadonlyMap<string, RowTree>;
  /** The rows and data that couldn't be loaded, and why. */
  unavailable: Unavailable;
  /** The sheet's observations (see Observations). */
  order: ObservationOrder;
};

/** What a tree's values depend on: each column's part (its settings and code, its table's rows
 * where it reads related ones, the tables whose rows it reads) and each row's data (see
 * ValueKeys.treeParts); a widget's, each entry's part and its one row's none (see
 * ValueKeys.widgetParts). */
export type TreeParts = { columns: Record<string, string>; rows: Record<string, string> };

export class ValueKeys {
  /** Rows its tables' rows columns made (see TableDef), by table and key: told as they are
   * (see `made`). */
  private readonly madeRows = new Map<string, Map<string, unknown>>();
  private readonly settingsHashes = new Map<string, string>();
  private readonly loads = new Map<string, Loads>();
  private readonly backReaders = new Map<string, boolean>();
  private readonly aheadReaders = new Map<string, boolean>();
  private readonly seriesReaders = new Map<string, boolean>();
  private readonly tableHashes = new Map<string, string>();
  private readonly columnParts = new Map<string, Record<string, string>>();
  private readonly inputColumns = new Map<string, [key: string, initial: unknown][]>();
  private readonly seriesKeys = new Map<string, string>();

  private readonly of: KeyInputs;

  constructor(of: KeyInputs) {
    this.of = of;
  }

  /** A column's value of a row at an observation; `variant` tells apart values of the same
   * cell (e.g. its average over 7 observations). */
  cell(table: string, rowKey: string, column: string, at: string, variant = ""): string {
    const key = columnKey(table, column);
    const rows = this.of.graph.readsRelated(key)
      ? this.tableHash(table, at)
      : this.rowHash(table, rowKey, at);
    return `${this.settingsHash(key)}|${rows}${this.gatheredHash(key, at)}${this.listHash(key, at, variant !== "")}|${table}/${rowKey}/${column}${variant}@${at}`;
  }

  /** A widget's entry's value at an observation (see `cell`: its one row has no data). */
  entry(widget: string, entry: string, at: string, variant = ""): string {
    const key = entryKey(widget, entry);
    return `${this.settingsHash(key)}|${this.gatheredHash(key, at)}${this.listHash(key, at, variant !== "")}|widget/${widget}/${entry}${variant}@${at}`;
  }

  /** What a tree's values at an observation depend on (see TreeParts): its values are those of
   * another tree's (e.g. of a sheet before) with the same parts of their column and row. */
  treeParts(table: string, rows: string[], at: string): TreeParts {
    const cacheKey = `${table}@${at}`;
    let columns = this.columnParts.get(cacheKey);
    if (columns === undefined) {
      columns = Object.fromEntries(
        this.of.graph.tableSpec(table).columns.map((column) => {
          const key = columnKey(table, column.id);
          const related = this.of.graph.readsRelated(key) ? `|${this.tableHash(table, at)}` : "";
          return [
            column.id,
            `${this.settingsHash(key)}${this.ownAverage(key)}${related}${this.gatheredHash(key, at)}${this.listHash(key, at, this.averaged(key))}`,
          ];
        }),
      );
      this.columnParts.set(cacheKey, columns);
    }
    return {
      columns,
      rows: Object.fromEntries(rows.map((row) => [row, this.rowHash(table, row, at)])),
    };
  }

  /** What a widget's values at an observation depend on (see TreeParts): those of a table of
   * one row, without data (see ONE_ROW). */
  widgetParts(widget: string, at: string): TreeParts {
    const columns = Object.fromEntries(
      this.of.graph.widgetSpec(widget).entries.map((entry) => {
        const key = entryKey(widget, entry.id);
        return [
          entry.id,
          `${this.settingsHash(key)}${this.ownAverage(key)}${this.gatheredHash(key, at)}${this.listHash(key, at, this.averaged(key))}`,
        ];
      }),
    );
    return { columns, rows: { [ONE_ROW]: "" } };
  }

  /** A row a table's rows column made (see TableDef): its values are keyed by its data like
   * any row's. */
  made(table: string, rowKey: string, row: unknown) {
    let ofTable = this.madeRows.get(table);
    if (ofTable === undefined) this.madeRows.set(table, (ofTable = new Map()));
    ofTable.set(rowKey, row);
  }

  /** A row's data as of `at`: its own and what is entered into it (see enteredHash), and the
   * newest observation of each series its table reads of it where `at` is from that
   * observation on. */
  private rowHash(table: string, rowKey: string, at: string): string {
    const row = this.of.rows.get(table)?.get(rowKey) ?? this.madeRows.get(table)?.get(rowKey);
    if (row === undefined) throw new Error(`Unknown row ${table}/${rowKey}`);
    const reads = this.of.graph.tableSeriesReads(table);
    const data = ownHash(row, reads, this.seriesReadsKey(table, reads));
    const own = `${data}${this.enteredHash(table, rowKey)}`;
    const { order } = this.of;
    return reads.reduce((hash, read) => {
      const series = seriesOf(read, row);
      const newest = series.observations.at(-1);
      return newest !== undefined && order.has(newest.date) && !order.before(at, newest.date)
        ? `${hash}~${newest.date}~${series.newestVersion ?? ""}`
        : hash;
    }, own);
  }

  /** What tells a table's series reads apart (see ownHash): their sources and takes, as their
   * code is written (see code.ts). */
  private seriesReadsKey(table: string, reads: readonly SeriesRead[]): string {
    let found = this.seriesKeys.get(table);
    if (found === undefined) {
      found = JSON.stringify(reads.map((read) => [read.source, codeOf(read.take)]));
      this.seriesKeys.set(table, found);
    }
    return found;
  }

  /** What is entered into a row (see ColumnSettings.input): each column of its table reading
   * an input, its value or the input's initial one; "" where none reads one. */
  private enteredHash(table: string, rowKey: string): string {
    let columns = this.inputColumns.get(table);
    if (columns === undefined) {
      columns = this.of.graph.tableSpec(table).columns.flatMap((column) => {
        const input = slotInput(column);
        return input === null ? [] : [[columnKey(table, column.id), input.initial]];
      });
      this.inputColumns.set(table, columns);
    }
    if (columns.length === 0) return "";
    const { inputs } = this.of;
    return `#${hash(
      JSON.stringify(
        columns.map(([key, initial]) => {
          const byRow = inputs[key] as Record<string, unknown> | undefined;
          return byRow !== undefined && rowKey in byRow ? byRow[rowKey] : initial;
        }),
      ),
    )}`;
  }

  /** A table's rows' data as of `at` (see rowHash), or why they couldn't be loaded. */
  private tableHash(table: string, at: string): string {
    const cacheKey = `${table}@${at}`;
    let found = this.tableHashes.get(cacheKey);
    if (found === undefined) {
      const { rows, unavailable } = this.of;
      found = Object.hasOwn(unavailable.tables, table)
        ? `!${hash(unavailable.tables[table])}`
        : hash(
            [...(rows.get(table)?.keys() ?? [])]
              .map((rowKey) => this.rowHash(table, rowKey, at))
              .join(","),
          );
      this.tableHashes.set(cacheKey, found);
    }
    return found;
  }

  /** What of all the sheet loads a value depends on (see SheetGraph.loadsOf): through the filters
   * used in calculations too (they choose the rows it reads). Its keys count it, and the page waits
   * for the tables' rows (see Sheet.waits). */
  loadsOf(key: string): Loads {
    let found = this.loads.get(key);
    if (found === undefined) {
      const { graph, settings } = this.of;
      found = graph.loadsOf(key, (column) => settings.filters[column] !== undefined);
      this.loads.set(key, found);
    }
    return found;
  }

  /** The rows' data of the tables whose rows a value depends on (see loadsOf); "" without any. */
  private gatheredHash(key: string, at: string): string {
    return [...this.loadsOf(key).tables]
      .sort()
      .map((table) => `|${table}:${this.tableHash(table, at)}`)
      .join("");
  }

  /** The sheet's observations up to `at` (see ObservationOrder.prefixOf; all of them where it
   * reads after it) where a value depends on them: it reads other observations than `at` itself
   * (`averaged`, see `averaged`), or through what it is calculated from (see readsBack), or it
   * is calculated from a series (see readsSeries: which of its entries it sees, see asOf);
   * "" where it doesn't. */
  private listHash(key: string, at: string, averaged: boolean): string {
    if (!averaged && !this.readsBack(key) && !this.readsSeries(key)) return "";
    const { order } = this.of;
    // A value reading after `at` (an average taking observations after it) reads as far as
    // the list goes.
    const ahead = (averaged && this.window(key).future > 0) || this.readsAhead(key);
    return `|<${order.prefixOf(ahead ? order.last : at)}`;
  }

  /** A slot's own average's window (see SlotSettings): what an item holding its average (see
   * variantsOf) holds depends on it, its own values don't (see settingsHash). */
  private ownAverage(key: string): string {
    return `|~${JSON.stringify(this.of.settings.average[key] ?? 0)}`;
  }

  /** Whether a slot's values are averaged over its observations (shown or calculated with). */
  private averaged(key: string): boolean {
    return isAveraged(this.of.graph, this.of.settings, key);
  }

  /** The observations a slot's value is averaged over around the one evaluated. */
  private window(key: string) {
    return averageOf(this.of.graph, this.of.settings, key);
  }

  /** Whether calculations read the average (see calcVariant) of one of a value's sources: of the
   * value itself, only where it reads itself (see readsItself). */
  private readsAverage(key: string, slot: string): boolean {
    const { graph, settings } = this.of;
    return (
      calcVariant(graph, settings, slot) === "average" && (slot !== key || this.readsItself(key))
    );
  }

  /** Whether a value reads after the observation it is evaluated at: what it is calculated
   * from (see readsBack) reads an average used in calculations taking observations after it. */
  private readsAhead(key: string): boolean {
    let found = this.aheadReaders.get(key);
    if (found === undefined) {
      found = this.sources(key).some(
        (slot) => this.readsAverage(key, slot) && this.window(slot).future > 0,
      );
      this.aheadReaders.set(key, found);
    }
    return found;
  }

  /** Whether a value reads back from the observation it is evaluated at: it, or what it is
   * calculated from (see settingsHash's), reads a value over time, or an average used in
   * calculations (see calcVariant). */
  private readsBack(key: string): boolean {
    let found = this.backReaders.get(key);
    if (found === undefined) {
      const { graph } = this.of;
      found = this.sources(key).some(
        (slot) =>
          this.readsAverage(key, slot) ||
          graph.slotReads(slot).some(({ spec }) => "overTime" in spec && spec.overTime),
      );
      this.backReaders.set(key, found);
    }
    return found;
  }

  /** Whether a value is calculated from a series (see reads.ts's series): it, or what it is
   * calculated from (see `visited`: every column of a table whose rows it reads too). */
  private readsSeries(key: string): boolean {
    let found = this.seriesReaders.get(key);
    if (found === undefined) {
      found = this.sources(key).some((slot) => this.of.graph.readsSeries(slot));
      this.seriesReaders.set(key, found);
    }
    return found;
  }

  /** A value and what it is calculated from, by key (see `visited`). */
  private sources(key: string): string[] {
    return [...this.visited(key).keys];
  }

  private readonly visits = new Map<string, { keys: Set<string>; tables: Set<string> }>();

  /** Whether a value is calculated from itself (of the rows above or below its own, over time, or
   * through a table's rows it reads, see `visited`): it reads itself, or what it reads, or what
   * that is calculated from, reads it. */
  private readsItself(key: string): boolean {
    const { graph } = this.of;
    if (graph.slotReads(key).some(({ column }) => column === key)) return true;
    const read = [
      ...graph.depsOf(key),
      ...graph
        .slotReads(key)
        .flatMap(({ spec }) =>
          spec.from === "rows"
            ? graph.tableSpec(spec.table).columns.map((column) => columnKey(spec.table, column.id))
            : [],
        ),
    ];
    return read.some((slot) => this.visited(slot).keys.has(key));
  }

  /** A value and what it is calculated from (its reads, and every column of a table whose rows
   * it reads: their filters may leave rows out), by key, and the tables whose rows it reads. */
  private visited(key: string): { keys: Set<string>; tables: Set<string> } {
    let found = this.visits.get(key);
    if (found === undefined) {
      const { graph } = this.of;
      const keys = new Set<string>();
      const tables = new Set<string>();
      const visit = (k: string) => {
        if (keys.has(k)) return;
        keys.add(k);
        for (const { spec } of graph.slotReads(k)) {
          if (spec.from !== "rows" || tables.has(spec.table)) continue;
          tables.add(spec.table);
          for (const column of graph.tableSpec(spec.table).columns)
            visit(columnKey(spec.table, column.id));
        }
        for (const dep of graph.depsOf(k)) visit(dep);
      };
      visit(key);
      found = { keys, tables };
      this.visits.set(key, found);
    }
    return found;
  }

  /** The settings and inputs a value depends on, and how each of its sources is calculated,
   * hashed: those of the values it is calculated from, and for one reading a table's rows
   * those of every column of the table and its rows pinned (they count all the same); what each
   * of them entered into an input, and took of the sheet's data (see `taken`). Of the settings,
   * only those it reads: a filter used in calculations of a table whose rows it reads (it
   * leaves rows out of them, nothing else), and an average where calculations read it (see
   * calcVariant: else they read its own value) of a value it is calculated from, its own only
   * where it reads itself (see readsItself: its average's key names its window, see the
   * evaluator's `averaged`). */
  private settingsHash(key: string): string {
    let found = this.settingsHashes.get(key);
    if (found === undefined) {
      const { graph, settings } = this.of;
      const { keys, tables } = this.visited(key);
      const sorted = [...keys].sort();
      const { filters, average } = settings;
      const relevant = sorted.map((slot) => {
        const node = graph.node(slot);
        const filtering = node.type === "column" && tables.has(node.table);
        const averaging = this.readsAverage(key, slot);
        return [
          slot,
          filtering ? (filters[slot] ?? null) : null,
          averaging ? (average[slot] ?? 0) : 0,
          averaging,
        ];
      });
      const entered = sorted.flatMap((slot) =>
        this.taken(slot, graph.node(slot).type === "column"),
      );
      const pinned = [...tables].sort().flatMap((table) => {
        const rows = this.of.pinned[table];
        return rows === undefined ? [] : [[table, [...rows].sort()]];
      });
      const formulas = sorted.map((slot) => [slot, this.formulaKey(slot)]);
      // Functions (e.g. a data read's take) by their code: a changed one is a new key.
      found = hash(
        JSON.stringify([relevant, entered, pinned, formulas], (_key, value: unknown) =>
          typeof value === "function" ? codeOf(value as FormulaFn) : value,
        ),
      );
      this.settingsHashes.set(key, found);
    }
    return found;
  }

  /** What a slot read that the viewer entered (into an input: a column's counts as its row's
   * data, see enteredHash) or the page loaded (of the sheet's data, what its read takes: a
   * slot reading only fixed data keeps its key from one visit of the page to the next, one
   * reading the moment it was opened doesn't; or why it couldn't be loaded). */
  private taken(slot: string, column: boolean): unknown[] {
    const { inputs, data, unavailable, graph } = this.of;
    return graph.slotReads(slot).flatMap(({ spec }) => {
      if (spec.from === "input")
        return column ? [] : [[slot, slot in inputs ? inputs[slot] : spec.initial]];
      if (spec.from !== "sheetData") return [];
      if (Object.hasOwn(unavailable.data, spec.data))
        return [[slot, spec.data, null, unavailable.data[spec.data]]];
      const loaded = data[spec.data];
      return [[slot, spec.data, loaded === undefined ? null : spec.take(loaded as never)]];
    });
  }

  /** How a value is calculated, as its code is written (see code.ts): its formula's (both of a
   * column's, see ColumnDef.nested), and where its data comes from (each data read's source and
   * what it takes, a series' source). */
  private formulaKey(slot: string): unknown {
    const { graph } = this.of;
    const { formula, nested } = graph.defOf(graph.slotOf(slot));
    const sources = graph.slotReads(slot).flatMap(({ spec }) => dataOf(spec));
    return [codeOf(formula), nested && codeOf(nested.formula), sources];
  }
}

/** Where a read's data comes from, as its key counts it (see formulaKey). */
const dataOf = (read: Read): unknown[] => {
  switch (read.from) {
    case "data":
    case "series":
      return [[read.source, codeOf(read.take)]];
    case "sheetData":
      return [[read.data, read.source, codeOf(read.take)]];
    default:
      return [];
  }
};
