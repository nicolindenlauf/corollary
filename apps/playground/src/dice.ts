/**
 * Dice: each run throws them anew, its seed the observation it is calculated at, so a die's
 * mean over the runs so far comes near what it is expected to be. Observed over runs (seeds,
 * only counted). How many of each die are thrown is the viewer's, by die.
 */
import {
  col,
  data,
  defineTable,
  fail,
  fixedRows,
  formula,
  history,
  input,
  observation,
  rows,
  widget,
  type SheetDef,
} from "@nico.lindenlauf/corollary";

type Die = { name: string; sides: number };

const DICE: Die[] = [
  { name: "d20", sides: 20 },
  { name: "d6", sides: 6 },
  { name: "d4", sides: 4 },
  { name: "d8", sides: 8 },
];

type Rules = { roll: (seed: number, salt: string, sides: number, count: number) => number };
type Run = { total: number; best: string };

const die = (field: keyof Die) => ({ source: "dice.ts: DICE", path: [field] });

export const diceSheet: SheetDef = {
  data: {},
  tables: [
    defineTable<Die>({
      id: "dice",
      links: true,
      meta: { title: "Dice" },
      rows: fixedRows(DICE),
      ids: "name",
      labels: "name",
      // Listed by their sides, unless the viewer sorts them otherwise.
      sortedBy: "sides",
      expanded: false,
      columns: [
        {
          id: "name",
          kind: "text",
          meta: { title: "Die" },
          ...formula({ name: data(die("name"), (row: Die) => row.name) }, ({ name }) => name),
        },
        {
          id: "sides",
          kind: "int",
          meta: { title: "Sides" },
          ...formula({ sides: data(die("sides"), (row: Die) => row.sides) }, ({ sides }) => sides),
        },
        {
          id: "count",
          kind: "int",
          meta: { title: "Thrown" },
          ...formula(
            { count: input(1, { range: { min: 0, max: 5, step: 1 } }) },
            ({ count }) => count,
          ),
        },
        {
          id: "roll",
          kind: "int",
          meta: { title: "Roll" },
          ...formula(
            {
              seed: observation(),
              name: col<string>("name"),
              sides: col<number>("sides"),
              count: col<number>("count"),
              roll: widget<Rules>("rules").get("roll"),
            },
            ({ seed, name, sides, count, roll }) => roll(Number(seed), name, sides, count),
          ),
        },
        {
          id: "expected",
          kind: "float",
          meta: { title: "Expected" },
          ...formula(
            { sides: col<number>("sides"), count: col<number>("count") },
            ({ sides, count }) => (count * (sides + 1)) / 2,
          ),
        },
        {
          id: "runs",
          meta: { title: "Over the runs so far" },
          columns: [
            {
              id: "mean",
              kind: "float",
              meta: { title: "Mean" },
              ...formula({ rolls: history(col<number>("roll")) }, ({ rolls }) => {
                const all = rolls.all();
                return all.reduce((sum, { value }) => sum + value, 0) / all.length;
              }),
            },
            {
              id: "recent",
              kind: "float",
              meta: { title: "Last 5" },
              ...formula({ rolls: history(col<number>("roll")) }, ({ rolls }) => {
                const last = rolls.last(5);
                return last.reduce((sum, { value }) => sum + value, 0) / last.length;
              }),
            },
            {
              id: "previous",
              kind: "int",
              meta: { title: "Run before" },
              ...formula({ rolls: history(col<number>("roll")) }, ({ rolls }) => rolls.at(-1)),
            },
          ],
        },
      ],
    }),
  ],
  widgets: [
    {
      id: "rules",
      links: false,
      meta: { title: "Rules" },
      entries: [
        {
          id: "roll",
          kind: "function",
          meta: { title: "Roll" },
          // `count` throws of a die of `sides`, drawn of the run's seed and the die (mulberry32).
          ...formula({}, () => (seed: number, salt: string, sides: number, count: number) => {
            let state = seed;
            for (const char of salt) state = Math.imul(state ^ char.charCodeAt(0), 2654435761);
            let sum = 0;
            for (let thrown = 0; thrown < count; thrown++) {
              state = (state + 0x6d2b79f5) | 0;
              let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
              mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
              sum += 1 + Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * sides);
            }
            return sum;
          }),
        },
      ],
    },
    {
      id: "run",
      links: true,
      meta: { title: "This run" },
      entries: [
        {
          id: "seed",
          kind: "int",
          meta: { title: "Seed" },
          ...formula({ seed: observation() }, ({ seed }) => Number(seed)),
        },
        {
          id: "total",
          kind: "int",
          meta: { title: "Total" },
          ...formula({ dice: rows("dice", { roll: col<number>("roll") }) }, ({ dice }) =>
            dice.reduce((sum, { roll }) => sum + (roll ?? 0), 0),
          ),
        },
        {
          id: "expected",
          kind: "float",
          meta: { title: "Expected" },
          ...formula({ dice: rows("dice", { expected: col<number>("expected") }) }, ({ dice }) =>
            dice.reduce((sum, { expected }) => sum + (expected ?? 0), 0),
          ),
        },
        {
          id: "best",
          kind: "text",
          meta: { title: "Luckiest die" },
          ...formula(
            {
              dice: rows("dice", {
                name: col<string>("name"),
                roll: col<number>("roll"),
                most: col<number>("sides"),
                count: col<number>("count"),
              }),
            },
            ({ dice }) =>
              dice
                .filter(({ count, roll }) => count > 0 && roll !== null)
                // The highest share of the most it could roll; of those alike, the first by name.
                .sort(
                  (a, b) =>
                    b.roll / (b.most * b.count) - a.roll / (a.most * a.count) ||
                    a.name.localeCompare(b.name),
                )[0]?.name ?? fail("No die is thrown"),
          ),
        },
        {
          id: "mean",
          kind: "float",
          meta: { title: "Mean total so far" },
          ...formula({ totals: history(widget<Run>("run").get("total")) }, ({ totals }) => {
            const all = totals.all();
            return all.reduce((sum, { value }) => sum + value, 0) / all.length;
          }),
        },
        {
          id: "summary",
          kind: "text",
          meta: { title: "Summary" },
          ...formula(
            { run: widget<Run>("run").pick("total", "best") },
            ({ run }) => `${run.total}, ${run.best} the luckiest`,
          ),
        },
      ],
    },
  ],
};
