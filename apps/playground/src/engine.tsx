/**
 * The engine on the page, and how the playground opens its sheets: each with its settings as
 * tare keeps them (see settings.ts), and the observations it is opened at (the shop's days, the
 * dice's runs), the one shown also kept in tare.
 */
import {
  createEngine,
  daysBetween,
  localDate,
  PAGE_DEFAULTS,
  type Observations,
  type ObservationsSource,
  type OpenOptions,
  type PageConfig,
  type SheetHandle,
} from "@nico.lindenlauf/corollary";
import { tare, type Setting } from "@nico.lindenlauf/tare";
import { daysUpTo } from "./data.ts";
import { DAYS, DAYS_BACK, keptSheet, RUN, type KeptSheet } from "./settings.ts";
import type { ShopParams } from "./shop.ts";
import { SHARED, sheetOf, type SheetId } from "./sheets.ts";
import { TEMPLATES } from "./templates.ts";
// The worker script's address, as the bundler builds it (here Vite's way).
import workerUrl from "./worker.ts?worker&url";

/** The page's config (every field required: the defaults spread), for the app and its tests. */
export const PAGE_CONFIG: PageConfig = {
  ...PAGE_DEFAULTS,
  ...SHARED,
  // In development (Vite's flag), the engine tells what formulas name besides their reads.
  dev: import.meta.env.DEV,
  templates: TEMPLATES,
  workers: {
    ...PAGE_DEFAULTS.workers,
    url: workerUrl,
    // How long one part of a calculation may take, in milliseconds (here fixed).
    timeLimit: { get: () => 10_000, subscribe: () => () => {} },
    setup: null,
  },
};

export const engine = createEngine(PAGE_CONFIG);

/** A column's width at first and at least: by its title's length, wider for the names
 * labelling rows (nested, with their tools) and values drawn with their detail. */
const width: OpenOptions["width"] = (column) => ({
  start:
    column.id === "name"
      ? 230
      : Math.max(90, 24 + column.meta.title.length * 8) + (column.detail === undefined ? 0 : 50),
  min: 60,
});

/** Observations whose list stays, the one shown worked out of a setting (see Observations):
 * the same object while it stays the same. */
const observationsOf = (
  of: Omit<Observations, "current">,
  shown: Setting<number>,
  currentOf: (kept: number) => string,
): ObservationsSource => {
  let last: Observations | null = null;
  return {
    get: () => {
      const current = currentOf(tare.read(shown));
      if (last?.current !== current) last = { ...of, current };
      return last;
    },
    subscribe: (listener) => tare.subscribe(shown, () => listener()),
  };
};

/** A sheet as the playground opens it: its id and params, what its observations are to the
 * viewer (and the setting choosing the one shown), its settings as kept, and what it is opened
 * with (the same objects while it is shown, see useSheet). */
export type SheetSetup = {
  id: SheetId;
  title: string;
  params: unknown;
  /** The setting choosing the observation shown, within [min, max]; `back` where it counts
   * back from the last (a slider shows it the other way round, later to the right). */
  over: { name: string; setting: Setting<number>; min: number; max: number; back: boolean };
  kept: KeptSheet;
  options: Omit<OpenOptions, "replaces" | "signal">;
};

const setupOf = (
  id: SheetId,
  title: string,
  params: unknown,
  over: SheetSetup["over"],
  observations: ObservationsSource,
  kept = keptSheet(tare, id, engine.defaultsOf(sheetOf(id, params))),
): SheetSetup => ({
  id,
  title,
  params,
  over,
  kept,
  options: { settings: kept.settings, observations, onRequest: kept.onRequest, width },
});

const today = localDate(new Date());
const RUNS = 30;

/** Within [min, max]: a kept value of a range that changed since. */
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The shop over as many days up to today (measured in days): one sheet opened with other
 * params, its settings the same, however many. */
const shopOver = (count: number, kept?: KeptSheet): SheetSetup => {
  const days = daysUpTo(today, count);
  const last = count - 1;
  return setupOf(
    "shop",
    "Shop",
    { today, days: count } satisfies ShopParams,
    { name: "Day", setting: DAYS_BACK, min: 0, max: last, back: true },
    observationsOf(
      {
        list: days,
        measured: { unit: "day", positions: days.map((day) => daysBetween(days[0], day)) },
      },
      DAYS_BACK,
      (back) => days[last - clamp(back, 0, last)],
    ),
    kept,
  );
};

/** The playground's sheets as first shown: the shop over the last two weeks, and the dice over
 * 30 runs (their seeds, only counted). */
export const SETUPS: Record<SheetId, SheetSetup> = {
  shop: shopOver(DAYS.default),
  dice: setupOf(
    "dice",
    "Dice",
    null,
    { name: "Run", setting: RUN, min: 1, max: RUNS, back: false },
    observationsOf(
      { list: Array.from({ length: RUNS }, (_, index) => String(index + 1)), measured: null },
      RUN,
      (run) => String(clamp(run, 1, RUNS)),
    ),
  ),
};

/** The shop's setups by their days, each made once. */
const shops = new Map([[DAYS.default, SETUPS.shop]]);

/** The shop over as many days (see shopOver): the same object each time it is asked for. */
export const shopSetup = (count: number): SheetSetup => {
  let setup = shops.get(count);
  if (setup === undefined) shops.set(count, (setup = shopOver(count, SETUPS.shop.kept)));
  return setup;
};

/** The setup a sheet drawn was opened with (see SheetHandle.params): another than the page asks
 * for now, while that one opens (see useSheet). */
export const setupOfDrawn = (id: SheetId, { params }: SheetHandle): SheetSetup =>
  id === "shop" ? shopSetup((params as ShopParams).days) : SETUPS[id];
