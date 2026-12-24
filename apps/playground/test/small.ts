/** Small sheets, each of something the playground's have none of (see small.test.ts): opened by
 * their ids, with what their formulas are to do as their params. */
import {
  col,
  data,
  formula,
  maybe,
  observation,
  parent,
  rows,
  series,
  type ColumnDef,
  type EntryDef,
  type Kind,
  type Series,
  type SharedConfig,
  type SheetDef,
  type TableDef,
} from "@nico.lindenlauf/corollary";
import { KINDS, LANGUAGE } from "../src/kinds.ts";

type Row = Record<string, unknown>;
const source = { source: "small.ts", path: [] };
/** A read of a row's `key`. */
const of = <T>(key: string) => data(source, (row: Row) => row[key] as T);

const slot = <S extends object>(id: string, kind: Kind, is: S) => ({
  id,
  kind,
  meta: { title: id },
  ...is,
});

/** A table's column placing its rows (see TableDef). */
const path = slot(
  "path",
  "path",
  formula({ path: maybe(of<string[]>("path")) }, ({ path }) => path ?? []),
);

const table = (id: string, loaded: Row[], columns: ColumnDef[]): TableDef<Row> => ({
  id,
  links: true,
  meta: { title: id },
  rows: { load: async () => loaded, each: (row: Row) => [row] },
  ids: "id",
  labels: "id",
  expanded: true,
  columns: [
    slot(
      "id",
      "text",
      formula({ id: of<string>("id") }, ({ id }) => id),
    ),
    ...columns,
  ],
});

const sheet = (tables: TableDef<Row>[], widgets: Record<string, EntryDef[]> = {}): SheetDef => ({
  data: {},
  tables,
  widgets: Object.entries(widgets).map(([id, entries]) => ({
    id,
    links: true,
    meta: { title: id },
    entries,
  })),
});

const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};
const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0);
const n = slot(
  "n",
  "float",
  formula({ n: of<number>("n") }, ({ n }) => n),
);

/** Two rows making three more each, each taking as long as it says (`a` and `b` the makers', and
 * `made` those they make), and what adds them all up. */
const making = ({ a, b, made }: { a: number; b: number; made: number }) => {
  const makes = (id: string) => [1, 2, 3].map((index) => ({ id: id + index, n: 10, ms: made }));
  return sheet(
    [
      table(
        "t",
        [
          { id: "A", n: 1, ms: a, makes: makes("a") },
          { id: "B", n: 1, ms: b, makes: makes("b") },
        ],
        [
          slot(
            "n",
            "float",
            formula({ n: of<number>("n"), ms: of<number>("ms") }, ({ n, ms }) => {
              busy(ms);
              return n;
            }),
          ),
          slot(
            "makes",
            "rows",
            formula({ makes: maybe(of<Row[]>("makes")) }, ({ makes }) => makes ?? []),
          ),
        ],
      ),
    ],
    {
      all: [
        slot(
          "sum",
          "float",
          formula({ all: rows("t", { n: col<number>("n") }) }, ({ all }) =>
            sum(all.map(({ n }) => n)),
          ),
        ),
        slot(
          "ids",
          "text",
          formula({ all: rows("t", { id: col<string>("id") }) }, ({ all }) =>
            all.map(({ id }) => id).join(" "),
          ),
        ),
      ],
    },
  );
};

/** Four rows, and what adds them up. */
const adding = () =>
  sheet(
    [
      table(
        "t",
        [1, 2, 3, 4].map((index) => ({ id: `r${index}`, n: index })),
        [
          n,
          slot(
            "twice",
            "float",
            formula({ n: col<number>("n") }, ({ n }) => n * 2),
          ),
        ],
      ),
    ],
    {
      all: [
        slot(
          "sum",
          "float",
          formula({ all: rows("t", { twice: col<number>("twice") }) }, ({ all }) =>
            sum(all.map(({ twice }) => twice)),
          ),
        ),
      ],
    },
  );

/** A row and one under it, its value by the observation (10 on the first, 20 on the second …) and
 * its parent's. */
const under = () =>
  sheet([
    table(
      "t",
      [{ id: "p" }, { id: "c", path: ["p"] }],
      [
        path,
        slot(
          "v",
          "float",
          formula(
            { at: observation(), above: maybe(parent(col<number>("v"))) },
            ({ at, above }) => {
              return Number(at) * 10 + (above ?? 0);
            },
          ),
        ),
        slot(
          "twice",
          "float",
          formula({ v: col<number>("v") }, ({ v }) => v * 2),
        ),
      ],
    ),
  ]);

/** A row of a series, its value how often it was loaded (see small.worker.ts). */
const loading = (of: Series) =>
  sheet([
    table(
      "t",
      [{ id: "r", series: of }],
      [
        slot(
          "v",
          "float",
          formula({ v: series<Row, number>(source, (row) => row.series as Series) }, ({ v }) => v),
        ),
      ],
    ),
  ]);

/** Values other on the second observation: a part split then, an item without its time. */
const mixed = () =>
  sheet([], {
    w: [
      slot("parts", "breakdown", {
        ...formula({ at: observation() }, ({ at }) => ({ p: at === "1" ? 10 : { x: 20 } })),
        partSummary: "sum",
      }),
      slot("items", "list", {
        ...formula({ at: observation() }, ({ at }) => [
          { id: "a", ...(at === "1" ? { ms: 4 } : {}) },
        ]),
        fields: [
          { id: "id", kind: "text", role: "key", read: (item: Row) => item.id },
          { id: "ms", kind: "float", read: (item: Row) => item.ms },
        ],
      }),
    ],
  });

const SHEETS: Record<string, (params: never) => SheetDef> = {
  making,
  adding,
  under,
  loading,
  mixed,
};

export const smallSheet = (id: string, params: unknown) => SHEETS[id](params as never);

export const SMALL: SharedConfig = {
  kinds: KINDS,
  language: LANGUAGE,
  sheets: async (id, params) => smallSheet(id, params),
};
