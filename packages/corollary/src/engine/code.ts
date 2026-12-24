/**
 * A formula's code: formulas are plain functions, and what the app shows of how a value is
 * calculated is the function's own text (see graph.ts's Formula). The app's build is to keep
 * names and code as written (not minified), so the text reads as the source does.
 */

/** Functions made of code they don't show as their own text (e.g. a rule the viewer wrote,
 * compiled and wrapped), by the code they show (see withCode). */
const madeOf = new WeakMap<(...args: never[]) => unknown, string>();

/** A function made of `code` (e.g. compiled from it), shown as that code. */
export const withCode = <F extends (...args: never[]) => unknown>(fn: F, code: string): F => {
  madeOf.set(fn, code);
  return fn;
};

/** A function's text: what it was made of (see withCode), else its own. */
export const codeOf = (fn: (...args: never[]) => unknown): string =>
  madeOf.get(fn) ?? fn.toString();

/** What of an object is copied with it as it leaves the workers: its own parts, a Map's or a Set's
 * members. Numbers alone (e.g. a Float64Array) aren't gone through, however many. */
const partsOf = (value: object): unknown[] => {
  if (ArrayBuffer.isView(value)) return [];
  if (value instanceof Map) return [...value].flat();
  return value instanceof Set ? [...value] : Object.values(value);
};

/** Whether a value holds functions anywhere, which don't leave the workers (see shownOf). */
export const holdsFunctions = (value: unknown): boolean =>
  typeof value === "function" ||
  (typeof value === "object" && value !== null && partsOf(value).some(holdsFunctions));

/** Whether an object is made of its parts (a record, an object of a class), not one of JavaScript's
 * own that is more than those (e.g. a Date, a Map). */
const isOfParts = (value: object) => Object.prototype.toString.call(value) === "[object Object]";

/** A "function" value as it leaves the workers (see FunctionShown): each function as its code, a
 * list, a record or an object of a class part by part (one without functions too: a strict record,
 * see library.ts, can't be sent as it is), anything else as it is (e.g. a Date). A Map or a Set of
 * functions has no parts to show: it is left as it is, for what sends it to refuse. */
export const shownOf = (value: unknown): unknown => {
  if (typeof value === "function") return { code: codeOf(value as () => unknown) };
  if (Array.isArray(value)) return value.map(shownOf);
  if (value === null || typeof value !== "object" || !isOfParts(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, shownOf(part)]));
};
