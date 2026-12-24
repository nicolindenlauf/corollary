/**
 * What the playground's sheets have none of, each in a small sheet of its own (see small.ts):
 * rows made slowly, filters cleared, series read again, what an app declares wrong or oddly.
 */
import { createEngine, type Observations } from "@nico.lindenlauf/corollary";
import { afterAll, expect, it } from "vitest";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { SMALL, smallSheet } from "./small.ts";
import workerUrl from "./small.worker.ts?worker&url";
import { openDef, row, valueOf } from "./support.ts";

const engineOf = (timeLimit: number) =>
  createEngine({
    ...PAGE_CONFIG,
    ...SMALL,
    dev: false,
    workers: {
      ...PAGE_CONFIG.workers,
      url: workerUrl,
      count: 1,
      timeLimit: { get: () => timeLimit, subscribe: () => () => {} },
    },
  });
const engine = engineOf(10_000);
afterAll(() => engine.close());

const observed = (...list: string[]): Observations => ({
  list,
  current: list.at(-1)!,
  measured: null,
});

const open = (id: string, params: unknown = null, observations = observed("1"), of = engine) =>
  openDef(of, id, params, observations, smallSheet(id, params));

it.each([
  { a: 0, b: 0, made: 80 },
  { a: 150, b: 0, made: 20 },
  { a: 0, b: 150, made: 20 },
])("reads every row made, in its makers' order, whichever comes first (%o)", async (slow) => {
  const { sheet, release } = await open("making", slow);
  const all = sheet.widget("all");
  const seen = new Set<unknown>();
  all.cell("sum").subscribe(() => seen.add(valueOf(all.cell("sum"))));
  await expect.poll(() => valueOf(all.cell("ids"))).toBe("A B a1 a2 a3 b1 b2 b3");
  await expect.poll(() => sheet.get().activity.calculating).toBe(false);
  expect(valueOf(all.cell("sum"))).toBe(62);
  // Never told of another.
  await expect.poll(() => [...seen].filter((value) => value !== "pending")).toEqual([62]);
  release();
});

it("calculates the rows a filter used in calculations left out, once it is cleared", async () => {
  const { sheet, release } = await open("adding");
  const table = sheet.table("t");
  const sum = () => valueOf(sheet.widget("all").cell("sum"));
  const twice = () => ["r1", "r2", "r3", "r4"].map((id) => valueOf(table.cell(row(id), "twice")));
  table.filter("n", { min: 3 });
  await expect.poll(sum).toBe(14);
  table.filter("n", null);
  await expect.poll(sum).toBe(20);
  await expect.poll(twice).toEqual([2, 4, 6, 8]);
  release();
});

it("calculates a row listed by its average, which calculations leave out by its value", async () => {
  const { sheet, release } = await open("under", null, observed("3", "1"));
  const table = sheet.table("t");
  const below = (column: string) => valueOf(table.cell(row("p", "c"), column));
  table.average("v", { past: 1, future: 0 });
  table.filter("v", { min: 25 });
  // 20 of its own, 40 averaged.
  await expect.poll(() => below("v")).toBe(40);
  await expect.poll(() => below("twice")).toBe(40);
  expect(table.get().rows.map(({ key }) => key)).toContain(row("p", "c"));
  release();
});
