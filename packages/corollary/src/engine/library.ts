/**
 * The formulas' library: what a formula may name besides its reads and JavaScript's built-ins
 * (see README.md, "Formulas"). Only what most apps' formulas need is here: what JavaScript
 * lacks or makes easy to get wrong. An app's own functions are values its formulas read
 * (entries of the "function" kind, shown as their code, the arrows pointing to them), or, where
 * reading one would make what happens harder to follow, functions it imports, which nothing on
 * the sheet shows.
 */

/** Thrown where code a formula runs can't give a value (e.g. a rule the viewer wrote throwing
 * on a row, a key `strict` lacks): the value fails with its message (see CellState's "failed"),
 * and so does what reads it; the sheet goes on. Any other error a formula throws is the
 * engine's failure, not a value's: its whole item fails. */
export class CalculationError extends Error {}

/** Fails the value calculated (see CalculationError) with `message`, where an expression is:
 * JavaScript throws only as a statement. E.g. `rows.find(…) ?? fail("No such row")`. */
export const fail = (message: string): never => {
  throw new CalculationError(message);
};

/** `record` as a formula reads it strictly: reading a key it lacks (none that every object has,
 * as toString) fails the value reading it (see CalculationError) with `missing(key)`, instead of
 * giving undefined. E.g. a table's rows by a column of theirs, where a filter used in
 * calculations leaves some out: what reads one of those fails, saying so. */
export const strict = <V>(
  record: Record<string, V>,
  missing: (key: string) => string,
): Record<string, V> =>
  new Proxy(record, {
    get: (held, key) =>
      typeof key !== "string" || key in held ? Reflect.get(held, key) : fail(missing(key)),
  });

/** Dates as the date kinds hold them, ISO strings ("2026-11-21") counted in whole days whatever
 * the time zone (each its midnight in UTC), as an app's days observed may be: the days from
 * one to another, one some days after another, and a moment's date where the viewer is (e.g.
 * the date of a data entry's now, which a formula reads instead of the clock). */
export { addDays, daysBetween, localDate } from "../dates.ts";
