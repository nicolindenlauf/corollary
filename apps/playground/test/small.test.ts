/**
 * What the playground's sheets have none of, each in a small sheet of its own (see small.ts):
 * rows made slowly, filters cleared, series read again, what an app declares wrong or oddly.
 */
import {
  createEngine,
  type FilterState,
  type Observations,
  type Series,
} from "@nico.lindenlauf/corollary";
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

it("reads its own average, of a row above, where calculations are to use it", async () => {
  const { sheet, release } = await open("under", null, observed("1", "2"));
  const table = sheet.table("t");
  const below = () => valueOf(table.cell(row("p", "c"), "v"));
  // 20 and its parent's 20; the day before, 10 and 10.
  await expect.poll(below).toBe(40);
  table.average("v", { past: 1, future: 0 });
  await expect.poll(below).toBe(30);
  // Of its parent's average now: 20 and 15, the day before 10 and 10.
  table.useAverageInCalculations("v", true);
  await expect.poll(below).toBe(27.5);
  table.useAverageInCalculations("v", false);
  await expect.poll(below).toBe(30);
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

it("loads a series' newest observation again once a newer one came, or in a new version", async () => {
  /** The value of a sheet opened with the series as it is by then. */
  const read = async (of: Series, list: Observations) => {
    const { sheet, release } = await open("loading", of, list);
    const cell = sheet.table("t").cell(row("r"), "v");
    await expect.poll(() => valueOf(cell)).not.toBe("pending");
    release();
    return valueOf(cell);
  };
  const [one, two, three] = ["1", "2", "3"].map((date) => ({ date, key: `day ${date}` }));
  const second = { ...observed("1", "2", "3"), current: "2" };
  expect(await read({ observations: [one, two], newestVersion: "noon" }, second)).toBe(1);
  // The second day is over: as it became.
  expect(await read({ observations: [one, two, three], newestVersion: "noon" }, second)).toBe(2);
  // And stays so.
  expect(await read({ observations: [one, two, three], newestVersion: "eve" }, second)).toBe(2);

  const late = { observations: [{ date: "1", key: "late" }] };
  expect(await read({ ...late, newestVersion: "noon" }, observed("1"))).toBe("failed");
  expect(await read({ ...late, newestVersion: "eve" }, observed("1"))).toBe(2);
});

it("doesn't use filters in calculations that choose their rows by each other", async () => {
  const { sheet, release } = await open("crossed");
  const usable = (table: string) =>
    Object.fromEntries(
      sheet
        .table(table)
        .get()
        .columns.map(({ id, filter }: { id: string; filter: FilterState }) => [
          id,
          filter.canUseInCalculations,
        ]),
    );
  expect(usable("a")).toEqual({ id: true, n: true, x: false });
  expect(usable("b")).toEqual({ id: true, n: true, x: false });
  for (const id of ["a", "b"]) sheet.table(id).filter("x", { min: 5 });
  await expect
    .poll(() =>
      ["a", "b"].map((id) =>
        sheet
          .table(id)
          .get()
          .rows.map(({ key }) => key),
      ),
    )
    .toEqual([[row("r2")], [row("r2")]]);
  release();
});

it("takes what is entered where only a nested formula reads it", async () => {
  const { sheet, release } = await open("nested");
  const table = sheet.table("t");
  const value = () => valueOf(table.cell(row("p"), "n"));
  await expect.poll(value).toBe(5);
  table.enter("n", { [row("p")]: 9 });
  await expect.poll(value).toBe(9);
  release();
});

it("takes one input in both formulas of a slot, refusing another in one of them", async () => {
  const { sheet, release } = await open("nested", 5);
  const table = sheet.table("t");
  const values = () => [row("p"), row("p", "c")].map((key) => valueOf(table.cell(key, "n")));
  await expect.poll(values).toEqual([5, 5]);
  table.enter("n", { [row("p")]: 9, [row("p", "c")]: 7 });
  await expect.poll(values).toEqual([9, 7]);
  release();
  await expect(open("nested", 1)).rejects.toThrow("t.n reads another input in its nested formula");
});

it("sorts records by a field of any kind", async () => {
  const { sheet, release } = await open("dated");
  const table = sheet.table("t");
  table.toggleSort("of", { add: false });
  await expect
    .poll(() => table.get().rows.map(({ key }) => key))
    .toEqual([row("b"), row("c"), row("a")]);
  release();
});

it("sorts by a column with a space in its id as its values arrive", async () => {
  const { sheet, release } = await open("spaced");
  const table = sheet.table("t");
  table.toggleSort("a price", { add: false });
  await expect
    .poll(() => table.get().rows.map(({ key }) => key))
    .toEqual([row("b"), row("c"), row("a")]);
  release();
});

it("averages a part split on some observations, and a number the newest item lacks", async () => {
  const { sheet, release } = await open("mixed", null, observed("1", "2"));
  const w = sheet.widget("w");
  for (const id of ["parts", "items"]) w.average(id, { past: 1, future: 0 });
  // 10, and 20 in one split.
  await expect
    .poll(() => valueOf(w.cell("parts")))
    .toMatchObject({ parts: { p: 15 }, summary: 15 });
  await expect.poll(() => valueOf(w.cell("items"))).toMatchObject({ items: [{ id: "a", ms: 4 }] });
  release();
});
