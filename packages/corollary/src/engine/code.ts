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

/** A "function" value as it leaves the workers (see FunctionShown): each function as its code,
 * records and lists part by part, anything else as it is. */
export const shownOf = (value: unknown): unknown => {
  if (typeof value === "function") return { code: codeOf(value as () => unknown) };
  if (Array.isArray(value)) return value.map(shownOf);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, shownOf(part)]));
};
