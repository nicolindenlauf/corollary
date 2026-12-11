/**
 * An engine's query cache of its pages' rows and values (see rows.ts and compute/sheet.ts),
 * apart from the app's own (e.g. one the browser keeps between visits): far too large to keep
 * there, and too many queries (a value each) for what walks through the app's to walk through.
 */
import { QueryClient } from "@tanstack/query-core";

export const createPageClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
