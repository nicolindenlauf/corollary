/**
 * A page's tables' rows as the page loads them (see RowsLoader): each table's as it loads them,
 * each row with its series' observations (their keys; what they hold loads where a value reads it,
 * see compute/worker/observations.ts). Kept in the query cache: a table loaded less than
 * PageConfig.rowsFreshMs ago (`freshMs`) is shown as it is when its sheet is opened again, else
 * loaded again in the background.
 */
import type { AnyRow } from "../api.ts";
import type { TableSpec } from "../engine/spec.ts";

/** The query of a table's loaded rows (see RowsLoader: the rows each gives are the table's), of
 * the sheet `sheet` (its key, see sheetKey). */
export const rowsQuery = (sheet: string, table: TableSpec<AnyRow>, freshMs: number) => ({
  queryKey: ["rows", sheet, table.id],
  queryFn: ({ signal }: { signal: AbortSignal }): Promise<unknown[]> => table.rows.load(signal),
  staleTime: freshMs,
  // Kept while it is fresh, its sheet shown again or not.
  gcTime: freshMs,
  structuralSharing: false,
});
