import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { SMALL } from "./small.ts";

/** How often each observation was asked for: its value. */
const asked = new Map<string, number>();

runWorker({
  ...WORKER_DEFAULTS,
  ...SMALL,
  series: (_setup, into) => ({
    load: async (wanted) => {
      for (const { key, version } of wanted) {
        const times = (asked.get(key) ?? 0) + 1;
        asked.set(key, times);
        // One named so isn't there yet the first time.
        if (key.startsWith("late") && times === 1) into.unavailable(key);
        else into.loaded(key, times, version ?? null);
      }
    },
  }),
});
