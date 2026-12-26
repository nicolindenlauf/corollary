/**
 * What the playground's sheets have none of, each in a small sheet of its own (see small.ts):
 * rows made slowly, filters cleared, series read again, what an app declares wrong or oddly.
 */
import {
  createEngine,
  FROM_ZERO,
  type CellHandle,
  type FilterState,
  type ItemLoads,
  type Observations,
  type Series,
  type SheetHandle,
} from "@nico.lindenlauf/corollary";
import { afterAll, expect, it, onTestFinished, vi } from "vitest";
import { cdp } from "vitest/browser";
import { createPageClient } from "../../../packages/corollary/src/data/page-client.ts";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { arrive, failLast, goingLoads, SMALL, smallSheet } from "./small.ts";
import workerUrl from "./small.worker.ts?worker&url";
import { openDef, type Opened, row, valueOf } from "./support.ts";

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

it("tells of values after a listener of the app's threw", async () => {
  const reported = vi.spyOn(window, "reportError").mockImplementation(() => {});
  const { sheet, release } = await open("entering");
  const [quick, later] = [sheet.widget("w").cell("twice"), sheet.widget("later").cell("thrice")];
  const seen: unknown[] = [];
  quick.subscribe(() => {
    throw new Error("The app's");
  });
  // Told in the same frame, and in one after it.
  quick.subscribe(() => seen.push(valueOf(quick)));
  later.subscribe(() => seen.push(valueOf(later)));
  await expect.poll(() => seen).toEqual([2, 3]);
  expect(reported).toHaveBeenCalledWith(new Error("The app's"));
  release();
  reported.mockRestore();
});

it("leaves out a column showing nothing in any row, not one whose rows aren't there", async () => {
  const { sheet, release } = await open("late");
  const table = sheet.table("t");
  const seen = new Set<string>();
  table.subscribe(() => seen.add(table.get().leftOut.join()));
  await expect.poll(() => table.get().leftOut).toEqual(["none"]);
  expect([...seen]).toEqual(["", "none"]);
  release();
});

it("says which of its own data is there, and why what isn't, failing what reads that", async () => {
  const { sheet, release } = await open("holding");
  const there = { complete: true, error: null };
  const coming = { complete: false, error: null };
  expect(sheet.get().data).toEqual({
    given: there,
    loaded: coming,
    gone: coming,
    thrown: coming,
  });
  const told = vi.fn();
  sheet.on("data", told);
  const w = sheet.widget("w");
  // None as long as it loads.
  await expect
    .poll(() => ["given", "loaded", "gone", "thrown"].map((entry) => valueOf(w.cell(entry))))
    .toEqual([1, 2, "failed", "none"]);
  failLast();
  const gone = { complete: false, error: "No such data" };
  const thrown = { complete: false, error: "404" };
  await expect.poll(() => sheet.get().data).toEqual({ given: there, loaded: there, gone, thrown });
  expect(told.mock.calls.length).toBeLessThanOrEqual(3);
  const failed = { status: "failed", reason: "unavailable", inherited: false };
  const ofGone = { ...failed, message: "No such data", origin: "w/gone" };
  const ofRow = sheet.table("t").cell(row("a"), "times");
  await expect
    .poll(() =>
      [w.cell("thrown"), w.cell("gone"), w.cell("maybe"), w.cell("twice"), ofRow].map((cell) =>
        cell.get(),
      ),
    )
    .toMatchObject([
      { ...failed, message: "404", origin: "w/thrown" },
      ofGone,
      { ...ofGone, origin: "w/maybe" },
      { ...ofGone, inherited: true },
      { ...ofGone, origin: `t.times/${row("a")}` },
    ]);
  release();
});

/** What of all its sheet loads an item of `choosing` reads (see ItemLoads). */
const loadsOf = ({ get }: { get: () => ItemLoads }): ItemLoads => {
  const { tables, data } = get();
  return { tables, data };
};

it("names what of all it loads each table and widget reads", async () => {
  const { sheet, release } = await open("choosing");
  expect([
    ...["a", "b", "c"].map((id) => loadsOf(sheet.table(id))),
    ...["ofA", "ofB", "ofC"].map((id) => loadsOf(sheet.widget(id))),
  ]).toEqual([
    { tables: ["b"], data: [] },
    { tables: [], data: [] },
    { tables: [], data: ["rate"] },
    { tables: ["a"], data: [] },
    { tables: ["b"], data: [] },
    { tables: ["c"], data: [] },
  ]);
  release();
});

it("waits for what a filter used in calculations reads, too", async () => {
  const { sheet, release } = await open("choosing");
  const cell = sheet.widget("ofA").cell("sum");
  const ofA = () => loadsOf(sheet.widget("ofA"));
  const told: ItemLoads[] = [];
  sheet.widget("ofA").on("slots", () => told.push(ofA()));
  await expect.poll(() => valueOf(cell)).toBe(3);
  // The second table's rows, which its filter reads through a widget, aren't there yet: neither are
  // the rows it lets through.
  const seen = new Set<unknown>();
  cell.subscribe(() => seen.add(valueOf(cell)));
  sheet.table("a").filter("times", { min: 2 });
  await expect.poll(ofA).toEqual({ tables: ["a", "b"], data: [] });
  expect(told).toEqual([ofA()]);
  await expect.poll(() => sheet.get().activity.calculating).toBe(false);
  expect(valueOf(cell)).toBe("pending");
  arrive();
  await expect.poll(() => valueOf(cell)).toBe(2);
  expect([...seen]).toEqual(["pending", 2]);
  // Only hiding rows, it is none of what they add up to.
  sheet.table("a").useFilterInCalculations("times", false);
  await expect.poll(() => valueOf(cell)).toBe(3);
  expect(ofA()).toEqual({ tables: ["a"], data: [] });
  // The sheet's own data is named alike.
  sheet.table("c").filter("rated", { min: 2 });
  await expect.poll(() => loadsOf(sheet.widget("ofC"))).toEqual({ tables: ["c"], data: ["rate"] });
  await expect.poll(() => valueOf(sheet.widget("ofC").cell("sum"))).toBe(2);
  release();
});

it("loads what it is given without a network too", async () => {
  // As a client of the app's own is mounted, of the same library: it hears of the network.
  const client = createPageClient();
  client.mount();
  window.dispatchEvent(new Event("offline"));
  onTestFinished(() => {
    window.dispatchEvent(new Event("online"));
    client.unmount();
  });
  const { sheet, release } = await open("given", [{ id: "a", n: 1 }]);
  await expect.poll(() => valueOf(sheet.table("t").cell(row("a"), "n"))).toBe(1);
  release();
});

it("says why rows that can't be placed aren't there", async () => {
  const { sheet, release } = await open("given", [
    { id: "a", n: 1 },
    { id: "a", n: 2 },
  ]);
  await expect
    .poll(() => sheet.get().tables.t)
    .toEqual({ complete: false, error: 't has the row ["a"] twice' });
  await expect.poll(() => sheet.get().activity).toEqual({ calculating: false, downloading: false });
  release();
});

it("fails what reads rows or data that couldn't be loaded, until they are", async () => {
  const cells = ({ sheet }: Opened) =>
    ["sum", "twice", "rate"].map((id) => sheet.widget("all").cell(id));
  const first = await open("trying");
  const failed = { status: "failed", reason: "unavailable" };
  await expect
    .poll(() => cells(first).map((cell) => cell.get()))
    .toMatchObject([
      { ...failed, message: "No such rows", origin: "all/sum", inherited: false },
      { ...failed, message: "No such rows", origin: "all/sum", inherited: true },
      { ...failed, message: "No such data", origin: "all/rate", inherited: false },
    ]);
  first.release();
  // Loaded again as it is opened again: no rows, which is no failure, and the data.
  const next = await open("trying");
  await expect.poll(() => cells(next).map(valueOf)).toEqual([0, 0, 2]);
  next.release();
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

it("keeps its rows sorted and filtered as they were while calculated again", async () => {
  const { sheet, release } = await open("ranked");
  const table = sheet.table("t");
  const rows = () => {
    const { rows, count } = table.get();
    return [rows.map(({ key }) => key), count.listed, count.total];
  };
  const range = () =>
    table
      .get()
      .columns.find(({ id }) => id === "v")!
      .filter.range();
  table.toggleSort("v", { add: false });
  table.filter("v", { max: 2.5 });
  await expect.poll(rows).toEqual([[row("r1"), row("r2")], 2, 3]);
  await expect.poll(range).toEqual([1, 3]);
  const seen: ReturnType<typeof rows>[] = [];
  table.on("rows", () => seen.push(rows()));
  sheet.widget("w").enter("times", 0.8);
  await expect.poll(() => table.cell(row("r1"), "v").get().status).toBe("pending");
  expect(range()).toEqual([1, expect.any(Number)]);
  await expect.poll(range).toEqual([0.8, expect.closeTo(2.4)]);
  // The one passing now came in with its value; no other came, went or moved.
  expect(seen).toEqual([[[row("r1"), row("r2"), row("r3")], 3, 3]]);
  release();
});

it("offers no choice of a value no longer calculated", async () => {
  const { sheet, release } = await open("ranked");
  const table = sheet.table("t");
  const { filter } = table.get().columns.find(({ id }) => id === "choice")!;
  const choices = () => filter.options().map(({ value }) => value);
  await expect.poll(choices).toEqual(["1", "2", "3"]);
  // Used in calculations: the first row's is calculated no more.
  table.filter("n", { min: 2 });
  sheet.widget("w").enter("times", 2);
  await expect.poll(choices).toEqual(["4", "6"]);
  release();
});

it("keeps the rows a row made until it is known which it makes now", async () => {
  const { sheet, observe, release } = await open("growing", null, observed("1", "2"));
  const table = sheet.table("t");
  const rows = () => table.get().rows.map(({ key }) => key);
  const cell = table.cell(row("A", "a2"), "v");
  await expect.poll(rows).toEqual([row("A"), row("A", "a1"), row("A", "a2")]);
  await expect.poll(() => valueOf(cell)).toBe(2);
  const seen: string[][] = [];
  table.on("rows", () => seen.push(rows()));
  observe("1");
  // Its values as any row's: pending, as they were before, with their histories.
  await expect
    .poll(() => cell.get())
    .toMatchObject({ status: "pending", history: true, before: { value: 2 } });
  const history = sheet.history({ table: "t", row: row("A", "a2"), column: "v" });
  expect(history.get()).toMatchObject({ at: ["1", "2"], complete: false });
  await expect.poll(() => valueOf(cell)).toBe(1);
  expect(seen).toEqual([]);
  sheet.widget("w").enter("many", 1);
  await expect.poll(rows).toEqual([row("A"), row("A", "a1")]);
  expect(seen).toHaveLength(1);
  release();
});

it("lets values take as long as they do without a limit", async () => {
  const unlimited = engineOf(Infinity);
  const { sheet, release } = await open("entering", null, observed("1"), unlimited);
  await expect.poll(() => valueOf(sheet.widget("w").cell("twice"))).toBe(2);
  release();
  unlimited.close();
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

it("keeps 0 on an axis of amounts, negative or not", () => {
  const { from, to } = FROM_ZERO;
  expect([from(2), to(4)]).toEqual([0, 4.2]);
  expect([from(-4), to(-2)]).toEqual([-4.2, 0]);
});

it("shows functions as their code, what is beside them as it is", async () => {
  const { sheet, release } = await open("showing");
  await expect
    .poll(() => valueOf(sheet.widget("w").cell("rule")))
    .toEqual({
      rule: { code: "(n) => n * 2" },
      since: new Date(0),
      names: new Map([["en", "twice"]]),
      times: { twice: 2 },
    });
  expect(valueOf(sheet.widget("w").cell("made"))).toEqual({
    rule: { name: "twice", of: { code: "(n) => n * 2" } },
  });
  // Those of a Map have no part to show: refused, saying where.
  await expect
    .poll(() => sheet.widget("maps").cell("rules").get())
    .toMatchObject({ status: "failed", message: expect.stringContaining("maps/rules holds") });
  release();
});

it("says why a function failed, as of any value", async () => {
  const { sheet, release } = await open("unmade");
  const cells = ["rule", "twice", "gone"].map((entry) => sheet.widget("w").cell(entry));
  const failed = { status: "failed", reason: "error", origin: "w/rule" };
  await expect
    .poll(() => cells.map((cell) => cell.get()))
    .toMatchObject([
      { ...failed, inherited: false, message: expect.stringContaining("No such rule") },
      { ...failed, inherited: true },
      { status: "failed", reason: "unavailable", origin: "w/gone", message: "No such data" },
    ]);
  release();
});

it("loads a sheet a worker couldn't load again, as the viewer retries", async () => {
  const { sheet, release } = await open("gone");
  const cell = sheet.table("t").cell(row("a"), "n");
  await expect
    .poll(() => cell.get())
    .toMatchObject({ status: "failed", message: "Error: Its scripts are gone", retryable: true });
  cell.retry();
  await expect.poll(() => valueOf(cell)).toBe(1);
  release();
});

it("names the value whose formula broke, of what reads it too", async () => {
  const { sheet, release } = await open("throwing");
  const fine = sheet.widget("w").cell("fine");
  await expect
    .poll(() => fine.get())
    .toMatchObject({
      status: "failed",
      reason: "engine",
      message: "w/broken: TypeError: not a function",
    });
  release();
});

/** The sheet `going` opened in place of `before`, if one is given, with its settings. */
const goingOn = (
  params: { times: number; other?: boolean; fails?: boolean },
  before?: Opened,
  signal?: AbortSignal,
) => openDef(engine, "going", params, observed("1"), smallSheet("going", params), before, signal);

it("opens in place of another once all it loads is there, as that was last", async () => {
  const first = await goingOn({ times: 1 });
  const listed = ({ sheet }: Opened) => {
    const { rows, leftOut } = sheet.table("t").get();
    return { rows: rows.map(({ key }) => key), leftOut };
  };
  first.sheet.table("t").toggleSort("slow", { add: false });
  first.sheet.table("t").filter("slow", { min: 1.5 });
  const was = {
    rows: [row("r2"), row("r3"), row("r3", "made")],
    leftOut: ["none"],
  };
  await expect.poll(() => listed(first)).toEqual(was);
  const cells = ({ sheet }: Opened) =>
    Object.fromEntries([
      ...["n", "slow", "other", "record"].map((id) => [id, sheet.table("t").cell(row("r3"), id)]),
      ["rate", sheet.widget("w").cell("rate")],
    ]) as Record<string, CellHandle>;
  const values = (of: Opened) =>
    Object.fromEntries(Object.entries(cells(of)).map(([id, cell]) => [id, valueOf(cell)]));
  await expect
    .poll(() => values(first))
    .toEqual({ n: 3, slow: 3, other: 3, record: { n: 3 }, rate: 1 });

  goingLoads.length = 0;
  const next = await goingOn({ times: 2, other: true }, first);
  const there = { complete: true, error: null };
  expect(next.sheet.get()).toMatchObject({ tables: { t: there }, data: { rate: there } });
  expect(listed(next)).toEqual(was);
  const seen: string[][] = [];
  next.sheet.table("t").on("rows", () => seen.push(listed(next).rows));
  const states = Object.entries(cells(next)).map(([id, cell]) => [id, cell.get()] as const);
  expect(Object.fromEntries(states)).toMatchObject({
    n: { status: "pending", before: { status: "ready", value: 3 } },
    slow: { status: "pending", before: { status: "ready", value: 3 } },
    // Drawn as another kind of value, or by another field: not as it was.
    other: { status: "pending", before: null, def: { kind: "text" } },
    record: { status: "pending", before: null },
    rate: { status: "pending", before: { status: "ready", value: 1 } },
  });
  // The one passing now came in once its value was there; no other came, went or moved.
  const now = [row("r1"), ...was.rows];
  await expect.poll(() => listed(next)).toEqual({ rows: now, leftOut: was.leftOut });
  expect(seen).toEqual([now]);
  await expect.poll(() => values(next)).toMatchObject({ n: 6, slow: 6, record: { n: 6 }, rate: 2 });
  // What it waited for, it loaded once.
  expect(goingLoads.sort()).toEqual(["rate", "rows"]);
  first.sheet.release();
  next.release();
});

it("goes on from the last values there were, however often it is replaced meanwhile", async () => {
  const sheets = [await goingOn({ times: 1 })];
  const slow = () => sheets.at(-1)!.sheet.table("t").cell(row("r3"), "slow");
  await expect.poll(() => valueOf(slow())).toBe(3);
  for (const times of [2, 3]) {
    sheets.push(await goingOn({ times }, sheets.at(-1)));
    expect(slow().get()).toMatchObject({ status: "pending", before: { value: 3 } });
  }
  await expect.poll(() => valueOf(slow())).toBe(9);
  for (const { sheet } of sheets) sheet.release();
});

it("keeps nothing of the sheets replaced", async () => {
  const replaced: WeakRef<SheetHandle>[] = [];
  let shown = await goingOn({ times: 1 });
  for (const times of [2, 3, 4]) {
    const next = await goingOn({ times }, shown);
    shown.sheet.release();
    replaced.push(new WeakRef(shown.sheet));
    shown = next;
  }
  const kept = async () => {
    await cdp().send("HeapProfiler.collectGarbage");
    return replaced.filter((sheet) => sheet.deref() !== undefined).length;
  };
  await expect.poll(kept).toBe(0);
  shown.release();
});

it("gives up opening one wanted no more, and what it was loading", async () => {
  const first = await goingOn({ times: 1 });
  goingLoads.length = 0;
  const wanted = new AbortController();
  // None of the cache's yet.
  const params = { times: 8 };
  const opening = goingOn(params, first, wanted.signal);
  await expect.poll(() => goingLoads).toEqual(["rows", "rate"]);
  wanted.abort(new Error("Another is wanted"));
  await expect(opening).rejects.toThrow("Another is wanted");
  expect(goingLoads.slice(2)).toEqual(["rows given up", "rate given up"]);
  // Wanted again, it is loaded anew.
  const next = await goingOn(params, first);
  await expect.poll(() => valueOf(next.sheet.widget("w").cell("rate"))).toBe(8);
  first.sheet.release();
  next.release();
});

it("opens in place of another without what fails to load, saying why", async () => {
  const first = await goingOn({ times: 1 });
  const total = ({ sheet }: Opened) => sheet.widget("w").cell("total");
  await expect.poll(() => valueOf(total(first))).toBe(9);
  const next = await goingOn({ times: 2, fails: true }, first);
  expect(next.sheet.get().tables.t).toEqual({ complete: false, error: "No such rows" });
  // What reads its rows says so too, rather than go on as it was.
  await expect
    .poll(() => total(next).get())
    .toMatchObject({ status: "failed", reason: "unavailable", message: "No such rows" });
  first.sheet.release();
  next.release();
});

it("doesn't open in place of another where its engine closes meanwhile, nor of another's", async () => {
  const closing = engineOf(10_000);
  const params = { times: 2 };
  const asked = [closing, "going", params, observed("1"), smallSheet("going", params)] as const;
  const first = await openDef(...asked);
  const opening = openDef(...asked, first);
  closing.close();
  await expect(opening).rejects.toThrow("an engine closed");
  const given = smallSheet("given", []);
  const other = openDef(engine, "given", [], observed("1"), given, first);
  await expect(other).rejects.toThrow("The sheet given can't go on from another: going");
  first.release();
});
