/**
 * What each kind of value is (see Kind): whether it is a whole number, how it is filtered,
 * compared, sorted, averaged and charted. The engine's own kinds are described here, an app's in
 * SharedConfig.kinds (see Kinds): everything handling values by their kind asks here.
 */
import type { AppKindFacts, AxisRange, Kind, KindFacts, Kinds, NativeKinds } from "../api.ts";
import { registeredOf } from "../config.ts";

/** Moments (dates): from the first to the last. */
export const EXTENT: AxisRange = { from: (min) => min, to: (max) => max };
/** Time from a start: from the start to the last. */
export const ELAPSED: AxisRange = { from: (min) => Math.min(min, 0), to: (max) => max };
/** Values close to each other (e.g. prices): around them, 5 % either way, never below 0. */
export const AROUND: AxisRange = {
  from: (min) => Math.max(min * 0.95, 0),
  to: (max) => max * 1.05,
};
/** Amounts (counts, chances): from 0 to 5 % past the greatest, and past the least of negative
 * ones; 0 on it whichever they are. */
export const FROM_ZERO: AxisRange = {
  from: (min) => Math.min(min * 1.05, 0),
  to: (max) => Math.max(max * 1.05, 0),
};

/** Whether a value is a string (see KindFacts.takes). */
const isString = (value: unknown) => typeof value === "string";

/** A plain number: three decimals of it meaning something, charted as a line from 0, filtered
 * by a range, averaged by its mean; an input of it takes a finite number (a whole one where its
 * kind's are, see inputTakes). */
export const NUMBER = {
  integer: false,
  decimals: 3,
  chart: "line",
  filter: "numberRange",
  axis: FROM_ZERO,
  average: "mean",
  compare: (value: number) => (Number.isFinite(value) ? value : null),
  takes: (value: unknown) => typeof value === "number" && Number.isFinite(value),
} as const satisfies KindFacts<number>;

/** Shown and searched, not compared otherwise (a value a filter's kind has nothing to compare
 * of, e.g. a structured value, compared by its fields). */
const NONE = () => null;

const BUILT_IN: { [K in keyof NativeKinds]: KindFacts<NativeKinds[K]> } = {
  // A plain string: what sorting compares, a text filter searches.
  text: { integer: false, chart: null, filter: "text", compare: (value) => value, takes: isString },
  // Functions (see code.ts): shown as their code, not compared, filtered or charted.
  function: { integer: false, chart: null, filter: null, compare: NONE },
  int: { ...NUMBER, integer: true },
  float: NUMBER,
  percent: { ...NUMBER, suffix: " %" },
  seconds: { ...NUMBER, axis: ELAPSED, suffix: " s" },
  date: {
    integer: false,
    chart: null,
    filter: "dateRange",
    axis: EXTENT,
    compare: String,
    takes: isString,
  },
  // Several dates, filtered and sorted by the last.
  dates: {
    integer: false,
    chart: null,
    filter: "dateRange",
    compare: (dates) => dates.at(-1) ?? null,
  },
  // By its code (a choice of another value, e.g. a number, as its JSON), sorted by its name
  // (the app's, e.g. from its column's meta).
  choice: {
    integer: false,
    chart: null,
    filter: "select",
    compare: (value) => (typeof value === "string" ? value : JSON.stringify(value)),
    language: true,
  },
  // Yes or no: a choice of the two, sorted by their names.
  boolean: {
    integer: false,
    chart: null,
    filter: "select",
    compare: (value) => (value === true ? "true" : "false"),
    language: true,
    takes: (value) => typeof value === "boolean",
  },
  // Where a row is nested (see TableDef): its filter chooses a row it names, by the path to it
  // (compared as that row's key, see rowKeyOf), keeping the rows under it; sorted by its ids.
  path: {
    integer: false,
    chart: null,
    filter: "select",
    compare: (path) => JSON.stringify(path),
    parts: (path) => path.map((_id, index) => path.slice(0, index + 1)),
  },
  // The rows a calculation makes under its row (see TableDef): compared by how many, not
  // filtered (the rows themselves are), not averaged (a table's rows are the same at every
  // observation).
  rows: { integer: false, chart: null, filter: null, compare: (rows) => rows.length },
  // Structured values, filtered by one of their fields (see Field, fieldsOf): named
  // numbers, its parts' history a line each; one record's fields; items with the same fields,
  // any of which may match.
  breakdown: { integer: false, chart: "parts", filter: "field", average: "parts", compare: NONE },
  record: { integer: false, chart: "sorted", filter: "field", average: "fields", compare: NONE },
  list: { integer: false, chart: "items", filter: "field", average: "items", compare: NONE },
};

/** Everything about `kind` (see KindFacts): the engine's own, or the app's (see AppKindFacts). */
export const kindOf = <K extends Kind>(kind: K): KindFacts<Kinds[K]> => {
  const app = () => registeredOf().kinds;
  const spec = Object.hasOwn(BUILT_IN, kind)
    ? BUILT_IN[kind as keyof NativeKinds]
    : Object.hasOwn(app(), kind)
      ? app()[kind as keyof AppKindFacts]
      : undefined;
  if (spec === undefined) throw new Error(`No kind ${kind}`);
  return spec as unknown as KindFacts<Kinds[K]>;
};

export const isLargeKind = (kind: Kind) => kindOf(kind).large === true;
/** How values of `kind` average over observations (see KindFacts.average); null: they don't. */
export const averageKind = (kind: Kind) => kindOf(kind).average ?? null;
