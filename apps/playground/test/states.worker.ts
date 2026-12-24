import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { SLOW } from "./states.ts";

runWorker({ ...WORKER_DEFAULTS, ...SLOW });
