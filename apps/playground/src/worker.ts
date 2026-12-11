import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { seriesLoader } from "./data.ts";
import { SHARED } from "./sheets.ts";

// The sheets, and the loader of their series' observations.
runWorker({ ...WORKER_DEFAULTS, ...SHARED, series: seriesLoader });
