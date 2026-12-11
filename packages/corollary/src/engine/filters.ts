/**
 * How a column filters and sorts, decided by the kind of its values. A filter hides rows;
 * whether it also counts for calculations is a page setting (see CalcSettings).
 */
import type {
  Breakdown,
  DateRange,
  Detailed,
  Field,
  FieldColumn,
  FieldFilter,
  FilterValue,
  Kind,
  ListCell,
  NumberRange,
  SortKey,
} from "../api.ts";
import { kindOf } from "./kinds.ts";
import { isLanguageKind, textsOf, viewerText } from "./language.ts";
import { placeOfKey } from "./tree.ts";

import { unreachable } from "../utils/unreachable.ts";

/** A breakdown's summary (its total, or its largest part, see SlotDef.partSummary), as a
 * field of it beside its parts. */
export const TOTAL_FIELD = "__total__";

/** A column's value as its cell shows it, sorts and filters by: without its detail, for a
 * column with one (see SlotDef.detail). */
export const cellValue = (column: Pick<FieldColumn, "detail">, value: unknown): unknown =>
  column.detail !== undefined &&
  typeof value === "object" &&
  value !== null &&
  "value" in value &&
  "detail" in value
    ? (value as Detailed).value
    : value;

/** The kind of a breakdown's parts' numbers (see SlotDef.partKind): floats unless it says. */
export const partKindOf = (column: Pick<FieldColumn, "partKind">): Kind =>
  column.partKind ?? "float";

/** A breakdown's part (or its summary) as a field: a number of the column's part kind, as its
 * cell holds it (see Breakdown); named by its column's meta. */
const partField = (column: FieldColumn, part: string): Field => ({
  id: part,
  kind: partKindOf(column),
  read: (breakdown: Breakdown) =>
    part === TOTAL_FIELD ? breakdown.summary : (breakdown.numbers[part] ?? null),
});

/** The fields a column's structured values can be filtered by: a record's or list's, as
 * declared; a breakdown's summary and each part any of `values` has. */
export const fieldsOf = (column: FieldColumn, values: unknown[]): Field[] => {
  if (column.kind !== "breakdown") return column.fields ?? [];
  const parts = new Set<string>();
  for (const value of values.map((found) => cellValue(column, found)))
    if (typeof value === "object" && value !== null)
      for (const part of Object.keys((value as Breakdown).numbers)) parts.add(part);
  const ordered = [...parts].sort(byPartOrder(column));
  return [TOTAL_FIELD, ...ordered].map((part) => partField(column, part));
};

/** A breakdown's parts in their order (see SlotDef.partOrder): those it orders first, the
 * rest after, by name. */
export const byPartOrder =
  (column: { partOrder?: readonly string[] }) =>
  (a: string, b: string): number => {
    const rank = (part: string) => {
      const index = column.partOrder?.indexOf(part) ?? -1;
      return index < 0 ? Infinity : index;
    };
    return rank(a) - rank(b) || a.localeCompare(b);
  };

/** A structured value's field by id (from its definition, no values needed): a record's or a
 * list's as declared, a breakdown's part (its summary TOTAL_FIELD) as a number of its parts'
 * kind; none where it has no such field. */
export const fieldOf = (column: FieldColumn, id: string): Field | null =>
  column.kind === "breakdown"
    ? partField(column, id)
    : (column.fields?.find((field) => field.id === id) ?? null);

/** The items of a structured value its filter tests: a list's each (see ListCell), a record or
 * breakdown itself. */
export const itemsOf = (kind: Kind, value: unknown): unknown[] =>
  kind === "list" ? (value as ListCell).items : [value];

/** The value a filter compares: a number, a string, or null when missing (see
 * KindFacts.compare). */
export const comparable = (kind: Kind, value: unknown): number | string | null =>
  value === null || value === undefined ? null : kindOf(kind).compare(value as never);

/** A select filter's codes of a present value: those of the values it stands for (see
 * KindFacts.parts), else the one it compares (`key`). */
const codesOf = (kind: Kind, value: unknown, key: number | string): string[] =>
  partsOf(kind, value)?.map((part) => String(comparable(kind, part))) ?? [String(key)];

/** The values a value stands for in a select filter (see KindFacts.parts); none of a kind
 * whose values stand for themselves. */
export const partsOf = (kind: Kind, value: unknown): unknown[] | undefined =>
  kindOf(kind).parts?.(value as never);

/** What a value sorts by: its kind's sort key (see KindFacts.sortKey), else a language-dependent
 * one by its text in the viewer's language (see language.ts), the rest by their comparable
 * value. */
export const sortKeyOf = (column: FieldColumn, value: unknown): SortKey => {
  if (value === null || value === undefined) return null;
  const { sortKey: of } = kindOf(column.kind);
  if (of !== undefined) return of(value as never);
  if (isLanguageKind(column.kind)) return viewerText(column, value);
  return comparable(column.kind, value);
};

/** Two present keys in order: numbers by size, keys of several numbers by each in turn,
 * anything else as text (its numbers by size). */
const ascending = (a: Exclude<SortKey, null>, b: Exclude<SortKey, null>): number => {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let index = 0; index < Math.min(a.length, b.length); index++)
      if (a[index] !== b[index]) return a[index] - b[index];
    return a.length - b.length;
  }
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
};

/** Ascending; missing values always last. */
export const compareKeys = (a: SortKey, b: SortKey, desc: boolean) => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const order = ascending(a, b);
  return desc ? -order : order;
};

export const isActive = (filter: FilterValue | undefined) => {
  if (filter === undefined) return false;
  if (typeof filter === "string") return filter !== "";
  if ("field" in filter) return filter.field !== "";
  return filter.min !== undefined || filter.max !== undefined;
};

/** What a text filter searches of a column's value: a language-dependent one's texts in each of
 * the app's languages (see language.ts), so it finds what any viewer sees, the same on the page
 * and in its workers; any other's comparable value. */
const searchedTexts = (column: FieldColumn, value: unknown): string[] =>
  isLanguageKind(column.kind)
    ? Object.values(textsOf(column, value))
    : [String(comparable(column.kind, value))];

/** Whether a column's value (without its detail, see cellValue) passes its filter. A missing
 * value fails every active filter. */
const matches = (column: FieldColumn, value: unknown, filter: FilterValue | undefined) => {
  if (!isActive(filter)) return true;
  if (value === null || value === undefined) return false;
  const variant = kindOf(column.kind).filter;
  if (variant === "text") {
    const searched = (filter as string).toLowerCase();
    return searchedTexts(column, value).some((shown) => shown.toLowerCase().includes(searched));
  }
  const key = comparable(column.kind, value);
  if (key === null) return false;
  switch (variant) {
    case "select":
      return codesOf(column.kind, value, key).includes(filter as string);
    case "numberRange": {
      const { min, max } = filter as NumberRange;
      return (
        (min === undefined || (key as number) >= min) &&
        (max === undefined || (key as number) <= max)
      );
    }
    case "dateRange": {
      const { min, max } = filter as DateRange;
      const day = String(key).slice(0, 10);
      return (min === undefined || day >= min) && (max === undefined || day <= max);
    }
    // A structured value passes by its field's filter (see columnMatches); a kind without a
    // filter, always.
    case "field":
    case null:
      return true;
    default:
      return unreachable(variant);
  }
};

/** Whether a row's value of a column (as calculated: with its detail, if any) passes its
 * filter: a structured one (see FieldFilter) when its field does, of any item of a list; any
 * other by its kind (see matches). A path is filtered as the row's place, its path and its own
 * id (see placeOfKey), so choosing a row keeps it and every row under it. */
export const columnMatches = (
  column: FieldColumn,
  detailed: unknown,
  given: FilterValue | undefined,
  rowKey: string,
) => {
  const value = column.kind === "path" ? placeOfKey(rowKey) : cellValue(column, detailed);
  if (kindOf(column.kind).filter !== "field") return matches(column, value, given);
  const filter = given as FieldFilter | undefined;
  if (filter === undefined || !isActive(filter)) return true;
  if (value === null || value === undefined) return false;
  const field = fieldOf(column, filter.field);
  if (field === null) throw new Error(`A filter by ${filter.field}, which its column hasn't`);
  return itemsOf(column.kind, value).some((item) => {
    const found = field.read(item as never);
    if (found === null || found === undefined) return false;
    return matches(field, found, filter.inner);
  });
};

/** What a column sorts by: a breakdown by its summary (its total, or largest part), a record
 * by its sort field, a list by its sort field's total; any other by its kind (see sortKey). */
export const columnSortKey = (column: FieldColumn, detailed: unknown): SortKey => {
  const value = cellValue(column, detailed);
  if (kindOf(column.kind).filter !== "field") return sortKeyOf(column, value);
  if (value === null || value === undefined) return null;
  if (column.kind === "breakdown") return (value as Breakdown).summary;
  const field = column.sortField === undefined ? null : fieldOf(column, column.sortField);
  if (field === null) return null;
  // A list by its sort field's total, worked out with its cell (see ListCell); an empty one as
  // missing.
  if (column.kind === "list") {
    const { items, totals } = value as ListCell;
    if (!(field.id in totals)) throw new Error(`A list sorts by a summed field, not ${field.id}`);
    return items.length > 0 ? totals[field.id] : null;
  }
  const numbers = itemsOf(column.kind, value)
    .map((item) => field.read(item as never))
    .filter((found): found is number => typeof found === "number" && Number.isFinite(found));
  return numbers.length > 0 ? numbers.reduce((sum, found) => sum + found, 0) : null;
};

/** A range filter with its bound `part` ("min" or "max") unset; none where neither bound is
 * left, or it is no range. */
export const resetPart = (
  current: FilterValue | undefined,
  part: string,
): FilterValue | undefined => {
  if ((part !== "min" && part !== "max") || typeof current !== "object" || "field" in current)
    return undefined;
  const next = { ...current, [part]: undefined };
  return next.min === undefined && next.max === undefined ? undefined : next;
};
