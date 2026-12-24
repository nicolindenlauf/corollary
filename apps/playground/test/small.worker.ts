import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { SMALL } from "./small.ts";

runWorker({ ...WORKER_DEFAULTS, ...SMALL });
