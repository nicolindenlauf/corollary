/**
 * The defaults of what an app gives the engine (api.ts's SharedConfig, PageConfig and
 * WorkerConfig: every field required, given to its entry points, on the page, see
 * createEngine, and in its calculation workers, see compute/worker/entry.ts's runWorker; the
 * arrows' are the React entry's, see react/links/defaults.ts).
 * Nothing defaults silently: the defaults are exported for the app to spread where it takes
 * them (`{ ...PAGE_DEFAULTS, valueGcMs: 60_000 }`), so what it runs with is in its code.
 *
 * The app's kinds and its language map are its realm's (the page's, or a worker's): registered
 * by the entry point given them (each engine made on a page, given the same ones), they are what
 * the readers (kindOf, viewerText, …) read.
 */
import type { PageConfig, SharedConfig, WorkerConfig } from "./api.ts";

export const WORKER_DEFAULTS: Omit<WorkerConfig, keyof SharedConfig | "series"> = {
  observationMemory: 500,
  valueMemory: 100_000,
  largeValueMemory: 64,
  largeRemembered: 32,
};

/** The page's defaults (see the top): its workers, as many as the browser has cores to spare
 * (one for the page), one at least. Their time limit has none: the app keeps it (see
 * PageConfig.workers.timeLimit). */
export const PAGE_DEFAULTS: {
  workers: Pick<PageConfig["workers"], "count">;
} & Pick<PageConfig, "rowsFreshMs" | "valueGcMs"> = {
  workers: {
    count: Math.max(
      1,
      ((typeof navigator === "undefined" ? 0 : navigator.hardwareConcurrency) || 2) - 1,
    ),
  },
  rowsFreshMs: 10 * 60 * 1000,
  valueGcMs: 10 * 60 * 1000,
};

/** The app's kinds and language map, as its realm's entry point registered them. */
let registered: Pick<SharedConfig, "kinds" | "language"> | null = null;

/** Registers the app's kinds and language map in a realm (see the top): again, the same ones
 * only. */
export const register = ({ kinds, language }: SharedConfig) => {
  if (registered !== null && (registered.kinds !== kinds || registered.language !== language))
    throw new Error("The app's kinds and language are given again, other than before");
  registered = { kinds, language };
};

/** The app's kinds and language map (see register). */
export const registeredOf = () => {
  if (registered === null)
    throw new Error("The app's kinds and language aren't given yet (see createEngine, runWorker)");
  return registered;
};
