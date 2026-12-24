/**
 * What the tests open the playground's sheets with: an engine of its page config (its own
 * calculation workers, real ones: the tests run in Chromium), each sheet's settings kept in a
 * tare of its own (in memory), and observations a test moves through. Values are waited for as
 * they come: a change of the settings or of the observation shown makes a new sheet a moment
 * later, so a test polls for what it expects rather than for "done".
 */
import {
  createEngine,
  daysBetween,
  rowKeyOf,
  type CellHandle,
  type Engine,
  type Observations,
  type SheetDef,
  type SheetHandle,
} from "@nico.lindenlauf/corollary";
import { createTare, type Tare } from "@nico.lindenlauf/tare";
import { daysUpTo } from "../src/data.ts";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { keptSheet, type KeptSheet } from "../src/settings.ts";
import type { ShopParams } from "../src/shop.ts";
import type { SheetId } from "../src/sheets.ts";
import { sheetOf } from "../src/sheets.ts";

/** An engine of the playground's config: its kinds, language, sheets and templates, its
 * workers. Closed at the end of the file's tests (see Engine.close). */
export const testEngine = (): Engine =>
  createEngine({ ...PAGE_CONFIG, dev: false, workers: { ...PAGE_CONFIG.workers, count: 2 } });

/** The shop as the tests open it: the two weeks up to a fixed day. */
export const SHOP: ShopParams = { today: "2026-12-11", days: 14 };
export const DAYS = daysUpTo(SHOP.today, SHOP.days);

export const SHOP_OBSERVATIONS: Observations = {
  list: DAYS,
  current: DAYS.at(-1)!,
  measured: { unit: "day", positions: DAYS.map((day) => daysBetween(DAYS[0], day)) },
};

export const RUNS = Array.from({ length: 20 }, (_, index) => String(index + 1));

export const DICE_OBSERVATIONS: Observations = {
  list: RUNS,
  current: RUNS.at(-1)!,
  measured: null,
};

/** A sheet opened and held, its settings kept in its own tare, the observation shown movable. */
export type Opened = {
  sheet: SheetHandle;
  kept: KeptSheet;
  registry: Tare;
  /** Shows the sheet at another of its observations. */
  observe: (current: string) => void;
  release: () => void;
};

/** Settings of a sheet declared as `def`, in a tare of their own. */
const settingsOf = (engine: Engine, id: string, def: SheetDef) => {
  const registry = createTare();
  const kept = keptSheet(registry, id, engine.defaultsOf(def));
  registry.start({ storage: null });
  return { registry, kept };
};

/** Opens a sheet an engine has, declared as `def`; in place of one opened before (`replaces`),
 * with its settings, if one is given; until `signal` aborts, if one is. */
export const openDef = async (
  engine: Engine,
  id: string,
  params: unknown,
  observations: Observations,
  def: SheetDef,
  replaces: Opened | null = null,
  signal: AbortSignal | null = null,
): Promise<Opened> => {
  const { registry, kept } = replaces ?? settingsOf(engine, id, def);
  let shown = observations;
  const listeners = new Set<() => void>();
  const sheet = await engine.open(id, params, {
    settings: kept.settings,
    observations: {
      get: () => shown,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    onRequest: kept.onRequest,
    width: () => ({ start: 100, min: 50 }),
    replaces: replaces?.sheet ?? null,
    signal,
  });
  sheet.retain();
  return {
    sheet,
    kept,
    registry,
    observe: (current) => {
      shown = { ...shown, current };
      for (const listener of listeners) listener();
    },
    release: () => {
      sheet.release();
      registry.stop();
    },
  };
};

/** Opens a sheet of the playground's. */
export const openSheet = (
  engine: Engine,
  id: SheetId,
  params: unknown,
  observations: Observations,
) => openDef(engine, id, params, observations, sheetOf(id, params));

/** A cell's value where it has one, else its status ("pending", "none", "failed"). */
export const valueOf = (cell: CellHandle): unknown => {
  const state = cell.get();
  return state.status === "ready" ? state.value : state.status;
};

/** A row's key, of the ids of the rows above it and its own. */
export const row = (...ids: string[]) => rowKeyOf(ids.slice(0, -1), ids.at(-1));

/** The mean of some numbers. */
export const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
