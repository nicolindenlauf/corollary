import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { language, sheets } from "./sheet.ts";

runWorker({ ...WORKER_DEFAULTS, kinds: {}, language, sheets });
