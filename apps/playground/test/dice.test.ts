/**
 * The engine on the dice, through its API: observed over runs (seeds, only counted), each
 * value's run read as the observation, what the viewer enters into a column by row, a filter of
 * numbers used in calculations, and values read over the runs so far.
 */
import { slotsOf } from "@nico.lindenlauf/corollary";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { diceSheet } from "../src/dice.ts";
import {
  DICE_OBSERVATIONS,
  mean,
  openSheet,
  row,
  RUNS,
  testEngine,
  valueOf,
  type Opened,
} from "./support.ts";

const engine = testEngine();
afterAll(() => engine.close());

let dice: Opened;
beforeEach(async () => {
  dice = await openSheet(engine, "dice", null, DICE_OBSERVATIONS);
});
afterEach(() => dice.release());

/** The rules' roll, as the workers make it of its formula. */
type Roll = (seed: number, salt: string, sides: number, count: number) => number;
const roll = slotsOf(diceSheet.widgets.find(({ id }) => id === "rules")!)
  .find(({ id }) => id === "roll")!
  .formula({}) as Roll;

const DICE = [
  { name: "d4", sides: 4 },
  { name: "d6", sides: 6 },
  { name: "d8", sides: 8 },
  { name: "d20", sides: 20 },
];
const LAST = Number(RUNS.at(-1));
const table = () => dice.sheet.table("dice");
const cell = (die: string, column: string) => table().cell(row(die), column);
const entry = (id: string) => dice.sheet.widget("run").cell(id);

it("throws each die anew in each run, of its seed", async () => {
  for (const { name, sides } of DICE)
    await expect.poll(() => valueOf(cell(name, "roll"))).toBe(roll(LAST, name, sides, 1));
  dice.observe("7");
  await expect.poll(() => valueOf(cell("d20", "roll"))).toBe(roll(7, "d20", 20, 1));
  await expect.poll(() => valueOf(entry("seed"))).toBe(7);
});

it("reads a die's rolls over the runs so far: all, the last five, the one before", async () => {
  const rolls = RUNS.map((seed) => roll(Number(seed), "d6", 6, 1));
  await expect.poll(() => valueOf(cell("d6", "mean"))).toBeCloseTo(mean(rolls), 9);
  await expect.poll(() => valueOf(cell("d6", "recent"))).toBeCloseTo(mean(rolls.slice(-5)), 9);
  await expect.poll(() => valueOf(cell("d6", "previous"))).toBe(rolls.at(-2));
  // At the first run, there is none before it.
  dice.observe("1");
  await expect.poll(() => valueOf(cell("d6", "previous"))).toBe("none");
  await expect.poll(() => valueOf(cell("d6", "mean"))).toBe(rolls[0]);
});

it("throws as many of a die as the viewer enters for it", async () => {
  table().enter("count", { [row("d6")]: 3 });
  await expect.poll(() => valueOf(cell("d6", "roll"))).toBe(roll(LAST, "d6", 6, 3));
  await expect.poll(() => valueOf(cell("d6", "expected"))).toBe(10.5);
  // The others throw one, as they were.
  expect(valueOf(cell("d4", "roll"))).toBe(roll(LAST, "d4", 4, 1));
  expect(dice.registry.read("dice/tables/dice/columns/count/input")).toEqual({ [row("d6")]: 3 });
});

it("adds up the dice a filter used in calculations leaves", async () => {
  const total = (dies: typeof DICE) =>
    dies.reduce((sum, { name, sides }) => sum + roll(LAST, name, sides, 1), 0);
  await expect.poll(() => valueOf(entry("total"))).toBe(total(DICE));
  table().filter("sides", { min: 8 });
  await expect
    .poll(() => valueOf(entry("total")))
    .toBe(total(DICE.filter(({ sides }) => sides >= 8)));
  // The rows are listed by their sides (the table's own sort), those the filter leaves.
  expect(
    table()
      .get()
      .rows.map(({ key }) => key),
  ).toEqual([row("d8"), row("d20")]);
});

it("reads its own entries: over the runs, and some of them at once", async () => {
  const totals = RUNS.map((seed) =>
    DICE.reduce((sum, { name, sides }) => sum + roll(Number(seed), name, sides, 1), 0),
  );
  await expect.poll(() => valueOf(entry("mean"))).toBeCloseTo(mean(totals), 9);
  const share = ({ name, sides }: (typeof DICE)[number]) => roll(LAST, name, sides, 1) / sides;
  const best = DICE.toSorted((a, b) => share(b) - share(a) || a.name.localeCompare(b.name))[0].name;
  await expect.poll(() => valueOf(entry("best"))).toBe(best);
  await expect.poll(() => valueOf(entry("summary"))).toBe(`${totals.at(-1)}, ${best} the luckiest`);
});

it("charts a value over the runs", async () => {
  const history = dice.sheet.history({ widget: "run", entry: "total" });
  const stop = history.subscribe(() => {});
  try {
    await expect.poll(() => history.get().complete).toBe(true);
    const state = history.get();
    if (state.chart === "own") throw new Error("A total is charted as a line");
    expect(state.at).toEqual(RUNS);
    expect(state.series[0].values[0]).toBe(
      DICE.reduce((sum, { name, sides }) => sum + roll(1, name, sides, 1), 0),
    );
  } finally {
    stop();
  }
});
