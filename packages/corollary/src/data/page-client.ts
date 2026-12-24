/**
 * An engine's query cache of its pages' rows and values (see rows.ts and compute/sheet.ts),
 * apart from the app's own (e.g. one the browser keeps between visits): far too large to keep
 * there, and too many queries (a value each) for what walks through the app's to walk through.
 * It loads whether the browser has a network or not: only the app knows what its loads need (rows
 * it has need nothing), and one failing without a network says so. (By default the library holds
 * every load back once any client in the page hears that the network is gone, e.g. one of the
 * app's own, and when it is back goes on with that client's only.)
 */
import { QueryClient } from "@tanstack/query-core";

export const createPageClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false },
    },
  });
