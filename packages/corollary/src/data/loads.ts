/**
 * What a sheet loads: its tables' rows (see rows.ts), and its own data that isn't given (see
 * SheetDef.data), each time it opens. Each is a query of the engine's cache, loaded once it is
 * subscribed to: as the sheet is held, or before, where it opens with all of it there (see
 * `loaded`).
 */
import { type QueryClient, QueryObserver } from "@tanstack/query-core";
import type { LoadState } from "../api.ts";
import type { SheetSpec } from "../engine/spec.ts";
import { rowsQuery } from "./rows.ts";

/** A query of what a sheet loads, by its key. */
export type Loading<T> = QueryObserver<T, Error, T, T, string[]>;

export type Loads = {
  /** Each table's rows, in the tables' order. */
  rows: Loading<unknown[]>[];
  /** Its own data, by name. */
  data: ReadonlyMap<string, Loading<unknown>>;
};

/** What the sheet `sheet` (its key, see sheetKey) loads: its rows unless they were less than
 * `freshMs` ago (see rowsQuery). */
export const loadsOf = (
  client: QueryClient,
  sheet: string,
  { tables, data }: SheetSpec,
  freshMs: number,
): Loads => ({
  rows: tables.map((table) => new QueryObserver(client, rowsQuery(sheet, table, freshMs))),
  data: new Map(
    Object.entries(data).flatMap(([name, of]) =>
      "load" in of
        ? [
            [
              name,
              new QueryObserver<unknown, Error, unknown, unknown, string[]>(client, {
                queryKey: ["data", sheet, name],
                queryFn: ({ signal }) => of.load(signal),
              }),
            ] as const,
          ]
        : [],
    ),
  ),
});

/** Loads all of it: done once each is there, or failed to load (one the cache has is there, and
 * loaded again in the background where it is old). It stays subscribed to until what this gives is
 * called: a sheet held by then doesn't load it again; or until `signal` aborts (see
 * OpenOptions.signal), which rejects this: a load nothing is subscribed to any more is aborted. */
export const loaded = async (
  { rows, data }: Loads,
  signal: AbortSignal | null,
): Promise<() => void> => {
  const queries = [...rows, ...data.values()];
  const stops = queries.map((query) => query.subscribe(() => {}));
  const letGo = () => {
    for (const stop of stops) stop();
  };
  signal?.addEventListener("abort", letGo);
  await Promise.all(
    queries
      .filter((query) => query.getCurrentResult().data === undefined)
      // The load running: why it failed is the query's (see loadStateOf).
      .map((query) =>
        query
          .getCurrentQuery()
          .fetch()
          .catch(() => {}),
      ),
  );
  signal?.removeEventListener("abort", letGo);
  signal?.throwIfAborted();
  return letGo;
};

/** What a query has loaded, as the sheet's state tells it; undefined, what is given is there. */
export const loadStateOf = <T>(query: Loading<T> | undefined): LoadState => {
  if (query === undefined) return { complete: true, error: null };
  const { data, status, error } = query.getCurrentResult();
  // What it threw may be anything.
  const why = error instanceof Error ? error.message : String(error);
  return { complete: data !== undefined, error: status === "error" ? why : null };
};
