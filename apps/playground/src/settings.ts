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
import {
  settingPaths,
  settingsByPath,
  type SettingPath,
  type SettingsRequest,
  type SettingsSource,
  type SheetSettings,
} from "@nico.lindenlauf/corollary";
import { setting, type Tare } from "@nico.lindenlauf/tare";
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

/** A sheet's settings as kept (see the top): OpenOptions' `settings` and `onRequest`. */
export type KeptSheet = {
  /** Its scope: every key of it. */
  scope: string;
  settings: SettingsSource;
  /** Writes what a socket asks for, as one change (one undo step). */
  onRequest: (request: SettingsRequest) => void;
};

/** A sheet's settings kept in `registry` under `scope`, declared of their defaults. Each change
 * says its key, so only that setting is read again (see settingsByPath). */
export const keptSheet = (registry: Tare, scope: string, defaults: SheetSettings): KeptSheet => {
  const keyOf = (path: SettingPath) => `${scope}/${path.join("/")}`;
  const byKey = new Map(
    settingPaths(defaults).map(([path, fallback]) => [
      keyOf(path),
      { path, kept: registry.setting(keyOf(path), { default: fallback }) },
    ]),
  );
  const keptAt = (path: SettingPath) => {
    const of = byKey.get(keyOf(path));
    if (of === undefined) throw new Error(`No setting ${keyOf(path)}`);
    return of.kept;
  };
  return {
    scope,
    ...settingsByPath(defaults, {
      read: (path) => registry.read(keptAt(path)),
      write: (request) =>
        registry.batch(() => {
          for (const { path, value } of request) registry.write(keptAt(path), value);
        }),
      subscribe: (listener) =>
        registry.subscribe(scope, ({ key }) => {
          const of = byKey.get(key);
          listener(of === undefined ? null : [of.path]);
        }),
    }),
  };
};
