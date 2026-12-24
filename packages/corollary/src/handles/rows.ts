/**
 * A table's rows as its columns filter and sort them (see table.ts): each row's value
 * of a column as they compare it and as its filter offers it, a structured column's fields, and
 * what shows nothing: the columns for the rows listed, the rows in their columns.
 */
import type {
  ColumnDef,
  Field,
  FieldChoice,
  FieldColumn,
  FilterOption,
  FilterValue,
  SortKey,
} from "../api.ts";
import { columnKey } from "../engine/keys.ts";

import { Failed } from "../engine/failed.ts";
import { PENDING, type Sheet } from "../compute/sheet.ts";
import {
  cellValue,
  columnMatches,
  columnSortKey,
  comparable,
  compareKeys,
  fieldsOf,
  itemsOf,
  partsOf,
  sortKeyOf,
} from "../engine/filters.ts";
import { kindOf } from "../engine/kinds.ts";
import { ofRowData } from "../engine/reads.ts";
import { showingOf } from "./value.ts";

/** A row's value of a column as its table lists the row by it: as it stands (see LastValues), so
 * a row whose value is being calculated again stays where it is, passing the filters it passed,
 * until it is there; PENDING before its first, and where it isn't calculated. */
export type Standing = (rowKey: string, column: ColumnDef) => unknown;

/** A row's value of a column as filters and sorting compare it (without its detail, see
 * cellValue), or PENDING. */
const plainValue = (standing: Standing, rowKey: string, column: ColumnDef) => {
  const found = standing(rowKey, column);
  // A failed calculation (see Failed) sorts and filters as no value.
  if (found instanceof Failed) return null;
  if (found === PENDING) return found;
  return cellValue(column, found);
};

/** Whether a row passes a column's filter: a value never calculated yet doesn't hide its row; a
 * failed one filters as no value. */
export const rowMatches = (
  standing: Standing,
  rowKey: string,
  column: ColumnDef,
  filter: FilterValue,
) => {
  const found = standing(rowKey, column);
  if (found === PENDING) return true;
  return columnMatches(column, found instanceof Failed ? null : found, filter, rowKey);
};

/** What a row sorts by in a column (see columnSortKey): nothing, sorting it last, before its
 * value's first. */
export const rowSortKey = (standing: Standing, rowKey: string, column: ColumnDef): SortKey => {
  const current = plainValue(standing, rowKey, column);
  return current === PENDING ? null : columnSortKey(column, current);
};

/** What `calculate` gives for a column of a sheet, worked out once per sheet as its values
 * stand (again when more have arrived, see Sheet.getVersion; kept in `cache`). */
const perSheet = <T>(
  cache: WeakMap<Sheet, Map<string, { version: number; value: T }>>,
  sheet: Sheet,
  key: string,
  calculate: () => T,
): T => {
  let ofSheet = cache.get(sheet);
  if (ofSheet === undefined) cache.set(sheet, (ofSheet = new Map()));
  const version = sheet.getVersion();
  let found = ofSheet.get(key);
  if (found === undefined || found.version !== version) {
    found = { version, value: calculate() };
    ofSheet.set(key, found);
  }
  return found.value;
};

/** A value as its column's filter offers it: a select filter's options (see FilterOption: one,
 * or one per value it stands for, see KindFacts.parts), a range's number; none for a missing
 * one. */
const facetsOf = (column: FieldColumn, value: unknown): (FilterOption | number)[] => {
  const compared = comparable(column.kind, value);
  if (compared === null || compared === "") return [];
  if (kindOf(column.kind).filter !== "select")
    return typeof compared === "number" ? [compared] : [];
  return (partsOf(column.kind, value) ?? [value]).map((part) => ({
    value: String(comparable(column.kind, part)),
    of: part,
  }));
};

/** A row's value of a column as its filter offers it (see facetsOf); none where it was never
 * calculated yet, or has none. What a filter's options and a range's bounds are worked out of
 * (see FilterState). */
export const facetValues = (standing: Standing, rowKey: string, column: ColumnDef) => {
  const current = plainValue(standing, rowKey, column);
  return current === PENDING ? [] : facetsOf(column, current);
};

/** A row's value of a column as its filter offers it (see facetValues), of any row: one never
 * calculated (a filter used in calculations hides it, see Evaluator.excluded) of a column
 * reading only its row's data as that (`row`) has it (see ofRowData); of any other column none. */
export const anyFacetValues = (
  standing: Standing,
  rowKey: string,
  row: unknown,
  column: ColumnDef,
) => {
  const current = plainValue(standing, rowKey, column);
  if (current !== PENDING) return facetsOf(column, current);
  const taken = ofRowData(column, row);
  return taken === undefined ? [] : facetsOf(column, cellValue(column, taken));
};

/** A select filter's value (its code, see comparable) as the column's rows (`rows`) have it, of a
 * structured column's `field` where given: as the first row having it has it; undefined where
 * none has it (e.g. never calculated yet). */
export const optionValue = (
  standing: Standing,
  rows: readonly string[],
  column: ColumnDef,
  field: Field | null,
  code: string,
): unknown => {
  for (const rowKey of rows) {
    const current = plainValue(standing, rowKey, column);
    if (current === PENDING || current === null || current === undefined) continue;
    const values = field
      ? itemsOf(column.kind, current).map((item) => field.read(item as never))
      : [current];
    for (const value of values)
      for (const facet of facetsOf(field ?? column, value))
        if (typeof facet === "object" && facet.value === code) return facet.of;
  }
  return undefined;
};

/** Options of a column's (or field's) select filter (see FilterOption), each once, as its
 * values sort (see sortKeyOf: by their names in the viewer's language), or by `sortKey`. */
export const optionsOf = (
  column: FieldColumn,
  facets: (FilterOption | number)[],
  sortKey = (of: unknown) => sortKeyOf(column, of),
): FilterOption[] =>
  [
    ...new Map(
      facets.flatMap((facet) => (typeof facet === "object" ? [[facet.value, facet] as const] : [])),
    ).values(),
  ].sort((a, b) => compareKeys(sortKey(a.of), sortKey(b.of), false));

const fieldsBySheet = new WeakMap<Sheet, Map<string, { version: number; value: FieldChoice[] }>>();

/** The fields of a structured column's filter (a breakdown's: the parts its rows have), with
 * the values of each that is a choice; worked out once per sheet. */
export const fieldChoices = (
  sheet: Sheet,
  table: string,
  standing: Standing,
  column: ColumnDef,
): FieldChoice[] =>
  perSheet(fieldsBySheet, sheet, columnKey(table, column.id), () => {
    const values = sheet
      .rowKeys(table)
      .map((rowKey) => plainValue(standing, rowKey, column))
      .filter((current) => current !== PENDING && current !== null && current !== undefined);
    const items = values.flatMap((value) => itemsOf(column.kind, value));
    return fieldsOf(column, values).map((field) => ({
      field,
      values: optionsOf(
        field,
        items.flatMap((item) => facetsOf(field, field.read(item as never))),
      ),
    }));
  });

/** What a row's cell of a column shows (see showingOf). */
const showing = (sheet: Sheet, table: string, rowKey: string, column: ColumnDef) =>
  showingOf(column, sheet.value({ table, column: column.id }, rowKey));

/** How far along a line of cells (a column's rows listed, a row's columns told) each is known
 * to show nothing, by sheet and what it is told of (see knownOf): -1 for one known to show
 * something. A value never changes under a sheet, so either stays so. */
type Scanned<K extends object> = WeakMap<Sheet, WeakMap<K, Map<string, number>>>;

/** What is known of the lines `of` (see Scanned) under a sheet. */
const knownOf = <K extends object>(scanned: Scanned<K>, sheet: Sheet, of: K) => {
  let ofSheet = scanned.get(sheet);
  if (ofSheet === undefined) scanned.set(sheet, (ofSheet = new WeakMap()));
  let known = ofSheet.get(of);
  if (known === undefined) ofSheet.set(of, (known = new Map()));
  return known;
};

/** How far along a line of `length` cells (`showingAt` each) is known to show nothing, from
 * `from` on: up to one still calculating, or -1 at one showing something. */
const scanEmpty = (
  from: number,
  length: number,
  showingAt: (index: number) => ReturnType<typeof showingOf>,
) => {
  let at = from;
  while (at >= 0 && at < length) {
    const shown = showingAt(at);
    if (shown === "pending") break;
    at = shown === "something" ? -1 : at + 1;
  }
  return at;
};

/** What auto-hiding knows of a line of cells (see scanEmpty): that it shows nothing (true), that
 * it shows something (false), or nothing yet (null: one before any showing something is still
 * calculating). */
const decidedOf = (at: number, length: number): boolean | null =>
  at < 0 ? false : at === length ? true : null;

const columnsScanned: Scanned<readonly string[]> = new WeakMap();

/** Whether each column of `columns` shows nothing but "—" in every row listed (`rows`), as far
 * as known (see decidedOf; one showing nothing so far may in a row still to come, see
 * Sheet.rowsKnown): told from the top (rows are calculated from those on screen on).
 * Telling takes each column's values for every listed row, not only those on screen; asked
 * again (as values arrive), it goes on from the first row not known to show nothing. */
export const emptyColumns = (
  sheet: Sheet,
  table: string,
  columns: ColumnDef[],
  rows: readonly string[],
): Map<string, boolean | null> => {
  const known = knownOf(columnsScanned, sheet, rows);
  const all = sheet.rowsKnown(table);
  return new Map(
    columns.map((column) => {
      const at = scanEmpty(known.get(column.id) ?? 0, rows.length, (index) =>
        showing(sheet, table, rows[index], column),
      );
      known.set(column.id, at);
      const empty = decidedOf(at, rows.length);
      return [column.id, empty === true && !all ? null : empty];
    }),
  );
};

const rowsScanned: Scanned<readonly ColumnDef[]> = new WeakMap();

/** Whether each of `rows` shows nothing but "—" in every one of `columns`, as far as known (see
 * decidedOf): of rows whose values arrived (see Sheet.arrivedRows), a row's values told until
 * one shows something; asked again, it goes on from the first value not known to show
 * nothing. */
export const emptyRows = (
  sheet: Sheet,
  table: string,
  columns: readonly ColumnDef[],
  rows: Iterable<string>,
): Map<string, boolean | null> => {
  const decided = new Map<string, boolean | null>();
  // A table with no column to tell them by: no row is told to show nothing.
  if (columns.length === 0) return decided;
  const known = knownOf(rowsScanned, sheet, columns);
  for (const rowKey of rows) {
    if (decided.has(rowKey)) continue;
    const at = scanEmpty(known.get(rowKey) ?? 0, columns.length, (index) =>
      showing(sheet, table, rowKey, columns[index]),
    );
    known.set(rowKey, at);
    decided.set(rowKey, decidedOf(at, columns.length));
  }
  return decided;
};
