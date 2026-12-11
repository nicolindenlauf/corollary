/**
 * A sheet's observations as the engine reads them (see Observations: the app works them out):
 * each one's place in the list, and what a value reads of its own observations (see History) in
 * one place: those up to the one it is evaluated at, counted back (the last few), measured back
 * in the observations' unit (those less than an amount back), or all of them; and those an
 * average takes around it (see AverageWindow), before and after it. Nothing here knows
 * what an observation is (a day, a run): only its key, its place, and where measured its
 * position.
 *
 * A value's observations are its change dates (see changeDatesOf): those a value it reads has
 * (a series' entries, every one where it reads the observation itself). A value holds from one
 * of them until the next (its validity interval: the "valid time" of temporal databases,
 * Snodgrass & Ahn 1985), so it is calculated at the one it holds since (see
 * ObservationOrder.since), and is the same at every observation until the next: what it reads
 * back (a history, an average) is measured from there too. Its change dates are its static
 * dependencies' (Mokhov et al. 2018, §3.7): where a read chooses at run time among several (a
 * family's widget, the rows a filter lets through), each it may choose counts, as Excel
 * over-approximates INDIRECT (§2.2): never fewer than the value has, so a value is never kept
 * past a change.
 *
 * References (see README.md, "References"): Mokhov, Mitchell & Peyton Jones, Build Systems à la
 * Carte, ICFP 2018; Snodgrass & Ahn, A Taxonomy of Time in Databases, SIGMOD 1985.
 */
import type { AverageWindow, Observations, Relation } from "../api.ts";
import { type SheetGraph, slotKey, type ValuePlace } from "./graph.ts";
import { columnKey, ONE_ROW } from "./keys.ts";
import { seriesOf } from "./reads.ts";
import { hash } from "./value-keys.ts";

/** What a read takes of a value's observations up to the one evaluated (see History): its last
 * `last`, those less than `within` back in the observations' unit, or all of them. */
export type Span = { last: number } | { within: number } | { all: true };

export class ObservationOrder {
  readonly list: readonly string[];
  /** The observation values are shown at (see Observations.current). */
  readonly current: string;
  /** The unit the observations are measured in; null where they are only counted. */
  readonly unit: string | null;
  private readonly places: Map<string, number>;
  private readonly positions: readonly number[] | null;
  /** Each observation's key of the list up to it (see prefixOf), worked out as asked. */
  private readonly prefixes: string[] = [];

  /** Checks them: keys, each once; the current one of them; where measured, a position each,
   * ascending. */
  constructor(of: Observations) {
    if (of.list.length === 0) throw new Error("A sheet is observed at no observation");
    this.list = of.list;
    this.current = of.current;
    this.places = new Map(of.list.map((key, place) => [key, place]));
    if (this.places.size !== of.list.length)
      throw new Error("A sheet's observations name one twice");
    // A value at an observation is named `…@observation` (see protocol.ts's valueAt).
    const named = of.list.find((key) => key.includes("@"));
    if (named !== undefined) throw new Error(`An observation's key holds "@": ${named}`);
    if (!this.places.has(of.current))
      throw new Error(`The current observation ${of.current} isn't one of the sheet's`);
    this.unit = of.measured?.unit ?? null;
    this.positions = of.measured?.positions ?? null;
    const { positions } = this;
    if (positions !== null) {
      if (positions.length !== of.list.length)
        throw new Error("A sheet's observations are measured, but not each of them");
      if (positions.some((position, i) => i > 0 && !(position >= positions[i - 1])))
        throw new Error("A sheet's observations are measured out of their order");
    }
  }

  /** Whether `key` is one of the observations. */
  has(key: string): boolean {
    return this.places.has(key);
  }

  /** An observation's place in the list (0: the first). */
  placeOf(key: string): number {
    const place = this.places.get(key);
    if (place === undefined) throw new Error(`${key} isn't one of the sheet's observations`);
    return place;
  }

  /** Whether observation `a` lies before `b`. */
  before(a: string, b: string): boolean {
    return this.placeOf(a) < this.placeOf(b);
  }

  /** The observations of several lists that are the sheet's, each once, in its order (others,
   * e.g. a series' observations outside them, left out: nothing reads them). */
  ordered(lists: readonly (readonly string[])[]): string[] {
    const found = new Set<string>();
    for (const list of lists) for (const key of list) if (this.places.has(key)) found.add(key);
    return [...found].sort((a, b) => this.placeOf(a) - this.placeOf(b));
  }

  /** The observation a value at `at` holds since (see the top), of its change dates (see
   * `ordered`): the last of them up to `at`; before its first, the first observation (nothing
   * it reads has an observation yet: it is the same at each). */
  since(dates: readonly string[], at: string): string {
    const place = this.placeOf(at);
    let low = 0;
    let high = dates.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.placeOf(dates[middle]) <= place) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? this.list[0] : dates[low - 1];
  }

  /** A value's observations (see `ordered`) up to `at` (inclusive). */
  upTo(observations: readonly string[], at: string): string[] {
    const place = this.placeOf(at);
    return observations.filter((key) => this.placeOf(key) <= place);
  }

  /** A value's observations in a span up to `at` (see Span), ascending. */
  span(observations: readonly string[], at: string, span: Span): string[] {
    const upTo = this.upTo(observations, at);
    if ("all" in span) return upTo;
    if ("last" in span) return span.last >= upTo.length ? upTo : upTo.slice(-span.last);
    const { positions } = this;
    if (positions === null)
      throw new Error("Observations only counted are read back by count, not within an amount");
    const from = positions[this.placeOf(at)] - span.within;
    return upTo.filter((key) => positions[this.placeOf(key)] > from);
  }

  /** A value's observations (see `ordered`) an average at `at` takes (see AverageWindow): `at`
   * itself where it is one of them, the last `past` before it and the first `future` after it,
   * fewer where there are fewer; ascending. */
  around(observations: readonly string[], at: string, { past, future }: AverageWindow): string[] {
    const place = this.placeOf(at);
    const before = observations.filter((key) => this.placeOf(key) <= place);
    const after = observations.filter((key) => this.placeOf(key) > place);
    const own = before.length > 0 && before[before.length - 1] === at ? 1 : 0;
    return [...before.slice(Math.max(0, before.length - own - past)), ...after.slice(0, future)];
  }

  /** Where an observation comes in calculating outwards from `from` (e.g. a chart's, from the
   * current one): `from` first (0), then those around it evenly, one before it (1), one after
   * it (2), two before (3), two after (4), and so on. */
  outwardRank(key: string, from: string): number {
    const distance = this.placeOf(key) - this.placeOf(from);
    return distance === 0 ? 0 : 2 * Math.abs(distance) - (distance < 0 ? 1 : 0);
  }

  /** Observations in the order they are calculated in outwards from `from` (see outwardRank). */
  outwards(observations: readonly string[], from: string): string[] {
    return [...observations].sort((a, b) => this.outwardRank(a, from) - this.outwardRank(b, from));
  }

  /** The last observation: what tells the whole list apart (see prefixOf) where a value reads
   * after the one it is evaluated at. */
  get last(): string {
    return this.list[this.list.length - 1];
  }

  /** What tells the list up to `at` apart (its keys and positions), worked out once each: what
   * a value reading back from `at` depends on. */
  prefixOf(at: string): string {
    const place = this.placeOf(at);
    for (let i = this.prefixes.length; i <= place; i++) {
      const position = this.positions === null ? "" : `:${this.positions[i]}`;
      this.prefixes.push(
        hash(`${this.prefixes[i - 1] ?? this.unit ?? ""}|${this.list[i]}${position}`),
      );
    }
    return this.prefixes[place];
  }

  /** The newest of a series' observations (ascending, by their keys, see SeriesObservation) up
   * to `at` that is one of the sheet's: none before its first (others aren't read). */
  asOf<T extends { date: string }>(series: readonly T[], at: string): T | null {
    const place = this.placeOf(at);
    for (let i = series.length - 1; i >= 0; i--) {
      const found = this.places.get(series[i].date);
      if (found !== undefined && found <= place) return series[i];
    }
    return null;
  }
}

/** What a value's change dates are worked out of (see changeDatesOf): the sheet's graph and
 * observations, its rows as known where they are worked out (the page's, a worker's): each
 * table's, and those related to a row (see Relation); and the columns of a table whose filters
 * are used in calculations (see CalcSettings: they choose the rows a `rows` read reads). */
type ChangeDatesInput = {
  graph: SheetGraph;
  order: ObservationOrder;
  row: (table: string, rowKey: string) => unknown;
  rowKeys: (table: string) => readonly string[];
  related: (table: string, rowKey: string, relation: Relation) => readonly string[];
  filtered: (table: string) => readonly string[];
};

/** The observations a slot's value of a row may change on (its change dates, see the top), of
 * the sheet's (see ObservationOrder.ordered: a series' entry on another isn't read, see asOf),
 * in order, each worked out once: its row's series' where it reads them, every one where it
 * reads the observation itself, and those of each value it reads, of the rows it reads it of:
 * its own row's, those related to it (itself too, of other rows), every row of a table it reads
 * (with the columns whose filters used in calculations choose them), its widgets' one row (see
 * ONE_ROW). */
export const changeDatesOf = ({
  graph,
  order,
  row,
  rowKeys,
  related,
  filtered,
}: ChangeDatesInput) => {
  const known = new Map<string, string[]>();
  const changeDates = (place: ValuePlace, rowKey: string): string[] => {
    const key = slotKey(place);
    const cacheKey = `${key}/${rowKey}`;
    let dates = known.get(cacheKey);
    if (dates === undefined) {
      const table = "table" in place ? place.table : null;
      /** Those of the values of `keys` (an entry's of its one row, a column's of `rows`). */
      const of = (keys: readonly string[], rows: () => readonly string[]) =>
        keys.flatMap((dep) => {
          const read = graph.slotOf(dep);
          return "table" in read
            ? rows().map((other) => changeDates(read, other))
            : [changeDates(read, ONE_ROW)];
        });
      dates = order.ordered([
        ...(table !== null
          ? graph
              .seriesReadsOf(key)
              .map((read) =>
                seriesOf(read, row(table, rowKey)).observations.map(({ date }) => date),
              )
          : []),
        ...(graph.readsObservation(key) ? [order.list] : []),
        ...graph.slotReads(key).flatMap(({ spec, keys, column }) => {
          switch (spec.from) {
            // Of its own row, or of those related to it: itself too (see ResolvedRead.column).
            case "column":
              return of([column!], () =>
                spec.relation === null ? [rowKey] : related(table!, rowKey, spec.relation),
              );
            // Every row of a table: what it reads of each, and what chooses them.
            case "rows":
              return of(
                [...keys, ...filtered(spec.table).map((column) => columnKey(spec.table, column))],
                () => rowKeys(spec.table),
              );
            // A widget's entries; a family's, and the column of its row naming the widget.
            default:
              return of(keys, () => [rowKey]);
          }
        }),
      ]);
      known.set(cacheKey, dates);
    }
    return dates;
  };
  return changeDates;
};
