/**
 * What the engine tells in development of what formulas name besides their reads (see
 * PageConfig.dev): by the code they show, but what a slot says it imports; the playground's own
 * sheets name nothing else.
 */
import {
  createEngine,
  data,
  formula,
  input,
  withCode,
  type ColumnDef,
  type EntryDef,
  type SheetDef,
  type TableDef,
} from "@nico.lindenlauf/corollary";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { sheetOf } from "../src/sheets.ts";
import { DICE_OBSERVATIONS, SHOP } from "./support.ts";

const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
beforeEach(() => void warn.mockClear());

const sheets = new Map<string, SheetDef>();
const engine = createEngine({
  ...PAGE_CONFIG,
  dev: true,
  workers: { ...PAGE_CONFIG.workers, count: 1 },
  sheets: async (id, params) => sheets.get(id) ?? sheetOf(id, params),
});
afterAll(() => {
  engine.close();
  warn.mockRestore();
});

const open = (id: string, params: unknown) => {
  const defaults = engine.defaultsOf(sheets.get(id) ?? sheetOf(id, params));
  return engine.open(id, params, {
    settings: { get: () => defaults, subscribe: () => () => {} },
    observations: { get: () => DICE_OBSERVATIONS, subscribe: () => () => {} },
    onRequest: () => {},
    width: () => ({ start: 100, min: 50 }),
    replaces: null,
    signal: null,
  });
};

/** What is told of each entry of a widget `w`, by its id, up to the one told last, and of those
 * of `tables`, told before them. */
const told = async (
  entries: Record<string, Pick<EntryDef, "reads" | "formula" | "imports">>,
  tables: SheetDef["tables"] = [],
) => {
  const all = { ...entries, last: formula({}, () => outside) };
  sheets.set("w", {
    data: {},
    tables,
    widgets: [
      {
        id: "w",
        links: true,
        meta: { title: "W" },
        entries: Object.entries(all).map(([id, of]) => ({
          id,
          kind: "float",
          meta: { title: id },
          ...of,
        })),
      },
    ],
  });
  await open("w", null);
  const lines = () => warn.mock.calls.map(([line]) => String(line));
  await expect.poll(() => lines().some((line) => line.startsWith("w/last"))).toBe(true);
  return lines()
    .filter((line) => !line.startsWith("w/last"))
    .map((line) => line.replace(/: none of its reads.*/, ""));
};

const [outside, other] = [3, 4];
const a = input(1, { range: { min: 0, max: 9, step: 1 } });

it("tells what a formula names, but what its slot says it imports", async () => {
  const named = formula({ a }, ({ a }) => a * outside + other);
  expect(
    await told({
      reads: formula({ a }, ({ a }) => Math.max(a, 2)),
      named,
      one: { ...named, imports: ["outside"] },
      both: { ...named, imports: ["outside", "other"] },
    }),
  ).toEqual(["w/named: its formula names outside, other", "w/one: its formula names other"]);
});

it("tells what the reads of either formula take, also those named alike", async () => {
  const id = (take: (row: { id: number }) => number) =>
    formula({ a: data({ source: "unread.test.ts", path: ["id"] }, take) }, ({ a }) => a);
  const [plain, naming] = [id((row) => row.id), id((row) => row.id + outside)];
  const column = (of: Pick<ColumnDef, "id" | "reads" | "formula" | "nested">): ColumnDef => ({
    kind: "int",
    meta: { title: of.id },
    ...of,
  });
  const table: TableDef<{ id: number }> = {
    id: "t",
    links: true,
    meta: { title: "T" },
    rows: { load: async () => [{ id: 1 }], each: (row: { id: number }) => [row] },
    ids: "id",
    labels: "id",
    expanded: true,
    columns: [
      column({ id: "id", ...plain }),
      column({ id: "own", ...naming, nested: plain }),
      column({ id: "nested", ...plain, nested: naming }),
    ],
  };
  expect(await told({}, [table])).toEqual([
    "t.own: its read a's take names outside",
    "t.nested: its read a's take names outside",
  ]);
});

it("reads the code a formula shows, not what it is wrapped in", async () => {
  const compiled = ({ a }: { a: number }) => a * 2;
  expect(
    await told({
      rule: formula(
        { a },
        withCode((read: { a: number }) => compiled(read), "({ a }) => a * 2"),
      ),
      shows: formula(
        { a },
        withCode((read: { a: number }) => read.a, "({ a }) => a * missing"),
      ),
    }),
  ).toEqual(["w/shows: its formula names missing"]);
});

it("finds nothing unsaid in the playground's sheets", async () => {
  await open("shop", SHOP);
  await open("dice", null);
  expect(await told({})).toEqual([]);
});
