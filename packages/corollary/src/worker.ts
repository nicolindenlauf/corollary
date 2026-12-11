/**
 * The engine's worker entry: what the app's worker script runs (runWorker, with its config), and
 * how it loads its series' observations. One of its three entry points, with index.ts and
 * react.ts. The types are declared in api.ts.
 */

export { runWorker } from "./compute/worker/entry.ts";
export { WORKER_DEFAULTS } from "./config.ts";
export type { ObservationSink, SeriesLoader, WantedObservation, WorkerConfig } from "./api.ts";
