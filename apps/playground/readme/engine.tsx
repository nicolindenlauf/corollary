import {
  createEngine,
  localDate,
  PAGE_DEFAULTS,
  withRequest,
  type SettingsRequest,
  type SheetSettings,
} from "@nico.lindenlauf/corollary";
import { language, sheets, shop } from "./sheet.ts";
// The worker script's address, as the bundler builds it (here Vite's way).
import workerUrl from "./worker.ts?worker&url";

// Every field is required: the defaults are spread, so what it runs with is in the code.
export const engine = createEngine({
  ...PAGE_DEFAULTS,
  // In development (here Vite's flag), the engine tells in the console what formulas name
  // besides their reads (see Formulas, below).
  dev: import.meta.env.DEV,
  kinds: {},
  language,
  sheets,
  // What draws values, by kind. Any kind left out shows its values as text (a function as its
  // code).
  templates: {
    float: { renderers: { default: ({ value }) => value.toFixed(2) } },
  },
  workers: {
    ...PAGE_DEFAULTS.workers,
    url: workerUrl,
    // How long one part of a calculation may take, in milliseconds: the app's to keep (here
    // fixed; a setting the viewer changes is subscribed to, and what took too long is
    // calculated again).
    timeLimit: { get: () => 10_000, subscribe: () => () => {} },
    setup: null,
  },
});

let settings: SheetSettings = engine.defaultsOf(shop);
const listeners = new Set<() => void>();

export const settingsSource = {
  get: () => settings,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const write = (request: SettingsRequest) => {
  settings = withRequest(settings, request);
  for (const listener of listeners) listener();
};

// What the sheet is observed at (see "Over time"): here, one day, today.
const today = localDate(new Date());
export const observationsSource = {
  get: () => ({ list: [today], current: today, measured: null }),
  subscribe: () => () => {},
};
