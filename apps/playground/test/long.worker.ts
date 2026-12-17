import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { LONG } from "./long.ts";

runWorker({ ...WORKER_DEFAULTS, ...LONG });
