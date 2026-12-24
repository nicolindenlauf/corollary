/**
 * A long table opens in a time growing as its rows do: were every row looked through for each, or
 * the page drawing in every frame while the workers wait for it, this many would take far longer
 * than they are given here.
 */
import { createEngine, rowKeyOf } from "@nico.lindenlauf/corollary";
import { expect, it } from "vitest";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { LONG } from "./long.ts";
import workerUrl from "./long.worker.ts?worker&url";
import { DICE_OBSERVATIONS, valueOf } from "./support.ts";

const ROWS = 8000;

it("opens a long table, every row calculated and listed in order", async () => {
  const engine = createEngine({
    ...PAGE_CONFIG,
    ...LONG,
    dev: false,
    workers: { ...PAGE_CONFIG.workers, url: workerUrl, count: 2 },
  });
  const defaults = engine.defaultsOf(await LONG.sheets("long", ROWS));
  const sheet = await engine.open("long", ROWS, {
    settings: { get: () => defaults, subscribe: () => () => {} },
    observations: { get: () => DICE_OBSERVATIONS, subscribe: () => () => {} },
    onRequest: () => {},
    width: () => ({ start: 100, min: 50 }),
    replaces: null,
    signal: null,
  });
  sheet.retain();
  const table = sheet.table("long");
  // As a table drawn: its rows worked out each time it is told of values.
  const unsubscribe = table.subscribe(() => table.get());
  const double = (index: number) => valueOf(table.cell(rowKeyOf([], `row ${index}`), "double"));
  await expect
    .poll(() => sheet.get().tables.long.complete && !sheet.get().activity.calculating, {
      timeout: 10_000,
    })
    .toBe(true);
  expect([0, 4321, ROWS - 1].map(double)).toEqual([0, 8642, (ROWS - 1) * 2]);
  // The last to arrive are listed too.
  const names = Array.from({ length: ROWS }, (_, index) => rowKeyOf([], `row ${index}`));
  await expect.poll(() => table.get().rows.length).toBe(ROWS);
  await expect.poll(() => table.get().rows.map(({ key }) => key)).toEqual(names);
  unsubscribe();
  sheet.release();
  engine.close();
});
