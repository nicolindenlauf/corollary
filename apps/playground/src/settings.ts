/**
 * What the playground keeps in tare (in the browser's storage, as deviations from defaults):
 * what it shows (the sheet, the language, how far the arrows reach, the days the shop is observed
 * over, the day and the run shown),
 * and each sheet's settings (see SheetSettings), each one key at its path under the sheet's id:
 *
 *   <sheet>/autoHide
 *   <sheet>/tables/<table>/links|sort|toggled|pinned
 *   <sheet>/tables/<table>/columns/<column>/position|width|filter|…|input
 *   <sheet>/widgets/<widget>/links
 *   <sheet>/widgets/<widget>/entries/<entry>/position|averagePast|…|input
 *
 * A sheet's keys are its scope: undone, redone and reset as one. The engine reads them as its
 * settings' source, and what its sockets ask for is written here, each request one change.
 */
import type {
  SettingPath,
  SettingsRequest,
  SettingsSource,
  SheetSettings,
} from "@nico.lindenlauf/corollary";
import { setting, type Setting, type Tare } from "@nico.lindenlauf/tare";
import type { LanguageId } from "./kinds.ts";
import type { SheetId } from "./sheets.ts";

export const SHEET = setting<SheetId>("view/sheet", { default: "shop" });
export const VIEWER = setting<LanguageId>("view/language", { default: "en" });
/** How many links away from a value its arrows reach, each way. */
export const LINK_DEPTH = setting("view/linkDepth", { default: 1 });
/** How many days up to today the shop is observed over: its sheet's params, opened anew. */
export const DAYS = setting("view/days", { default: 14 });
/** The day the shop shows, as days before today; the run the dice show, by its seed. */
export const DAYS_BACK = setting("view/daysBack", { default: 0 });
export const RUN = setting("view/run", { default: 30 });

/** A sheet's settings as kept (see the top). */
export type KeptSheet = {
  /** Its scope: every key of it. */
  scope: string;
  source: SettingsSource;
  /** Writes what a socket asks for, as one change (one undo step). */
  apply: (request: SettingsRequest) => void;
};

/** A sheet's settings kept in `registry` under `scope`, declared of their defaults. */
export const keptSheet = (registry: Tare, scope: string, defaults: SheetSettings): KeptSheet => {
  const keyOf = (path: SettingPath) => `${scope}/${path.join("/")}`;
  const leaves: [SettingPath, Setting<unknown>][] = [];
  const add = (path: SettingPath, fallback: unknown) =>
    leaves.push([path, registry.setting(keyOf(path), { default: fallback })]);
  add(["autoHide"], defaults.autoHide);
  for (const [table, of] of Object.entries(defaults.tables)) {
    for (const name of ["links", "sort", "toggled", "pinned"] as const)
      add(["tables", table, name], of[name]);
    for (const [column, settings] of Object.entries(of.columns))
      for (const [name, fallback] of Object.entries(settings))
        add(["tables", table, "columns", column, name as keyof typeof settings], fallback);
  }
  for (const [widget, { links, entries }] of Object.entries(defaults.widgets)) {
    add(["widgets", widget, "links"], links);
    for (const [entry, settings] of Object.entries(entries))
      for (const [name, fallback] of Object.entries(settings))
        add(["widgets", widget, "entries", entry, name as keyof typeof settings], fallback);
  }
  const byKey = new Map(leaves.map(([path, kept]) => [keyOf(path), kept]));

  // The settings as kept, read anew once one of them changed (by a request, or otherwise: an
  // undo, a reset, another tab's).
  let current: SheetSettings | null = null;
  const listeners = new Set<() => void>();
  registry.subscribe(scope, () => {
    current = null;
    for (const listener of listeners) listener();
  });
  const read = (): SheetSettings => {
    const settings = structuredClone(defaults) as unknown as Record<string, unknown>;
    for (const [path, kept] of leaves) {
      let at = settings;
      for (const step of path.slice(0, -1)) at = at[step] as Record<string, unknown>;
      at[path.at(-1)!] = registry.read(kept);
    }
    return settings as unknown as SheetSettings;
  };
  return {
    scope,
    source: {
      get: () => (current ??= read()),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    apply: (request) =>
      registry.batch(() => {
        for (const { path, value } of request) {
          const kept = byKey.get(keyOf(path));
          if (kept === undefined) throw new Error(`No setting ${keyOf(path)}`);
          registry.write(kept, value);
        }
        // Read anew by the next socket, also inside a change of several.
        current = null;
      }),
  };
};
