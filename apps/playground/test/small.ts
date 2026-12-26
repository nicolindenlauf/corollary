/** Small sheets, each of something the playground's have none of (see small.test.ts): opened by
 * their ids, with what their formulas are to do as their params. */
import {
  CalculationError,
  children,
  col,
  data,
  formula,
  input,
  maybe,
  observation,
  parent,
  rows,
  series,
  sheetData,
  strict,
  widget,
  withCode,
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

const table = (id: string, loaded: Row[], columns: ColumnDef[], ms = 0): TableDef<Row> => ({
  id,
  links: true,
  meta: { title: id },
  // There at once, or after a while.
  rows: {
    load: async () => {
      if (ms > 0) await later(ms);
      return loaded;
    },
    each: (row: Row) => [row],
  },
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

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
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

/** What of `trying` was asked for before. */
const tried = new Set<string>();

/** A table and data that can't be loaded the first time; the next, no rows, and the data. What adds
 * the rows up, what reads that, and what reads the data. */
const trying = (): SheetDef => {
  const next = async <T>(name: string, loaded: T) => {
    if (tried.has(name)) return loaded;
    tried.add(name);
    throw new Error(`No such ${name}`);
  };
  const none = table("t", [], [n]);
  return {
    ...sheet([{ ...none, rows: { ...none.rows, load: () => next("rows", []) } }], {
      all: [
        slot(
          "sum",
          "float",
          formula({ all: rows("t", { n: col<number>("n") }) }, ({ all }) =>
            sum(all.map(({ n }) => n)),
          ),
        ),
        slot(
          "twice",
          "float",
          formula({ sum: widget<{ sum: number }>("all").get("sum") }, ({ sum }) => sum * 2),
        ),
        slot(
          "rate",
          "float",
          formula({ rate: sheetData("rate", source, (rate: number) => rate) }, ({ rate }) => rate),
        ),
      ],
    }),
    data: { rate: { load: () => next("data", 2) } },
  };
};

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

/** Two tables, each row's `x` reading what adds up the other's rows. */
const crossed = () => {
  const adds = (id: string) => [
    slot(
      "sum",
      "float",
      formula({ all: rows(id, { n: col<number>("n") }) }, ({ all }) => sum(all.map(({ n }) => n))),
    ),
  ];
  const reading = (id: string, other: string) =>
    table(
      id,
      [1, 2].map((index) => ({ id: `r${index}`, n: index })),
      [
        n,
        slot(
          "x",
          "float",
          formula(
            { n: col<number>("n"), sum: widget<{ sum: number }>(other).get("sum") },
            ({ n, sum }) => n + sum,
          ),
        ),
      ],
    );
  return sheet([reading("a", "ofB"), reading("b", "ofA")], { ofA: adds("a"), ofB: adds("b") });
};

/** Two values of what is entered, one of them there later. */
const entering = () => {
  const entered = widget<{ n: number }>("w").get("n");
  return sheet([], {
    w: [
      slot(
        "n",
        "float",
        formula({ n: input(1) }, ({ n }) => n),
      ),
      slot(
        "twice",
        "float",
        formula({ n: entered }, ({ n }) => n * 2),
      ),
    ],
    later: [
      slot(
        "thrice",
        "float",
        formula({ n: entered }, ({ n }) => {
          busy(150);
          return n * 3;
        }),
      ),
    ],
  });
};

/** A row loading for a while, one of its columns showing nothing. */
const late = () =>
  sheet([
    table(
      "t",
      [{ id: "a", n: 1 }],
      [
        n,
        slot(
          "none",
          "float",
          formula({ none: of<number>("none") }, ({ none }) => none),
        ),
      ],
      150,
    ),
  ]);

/** Fails the last of `holding`'s data, which loads until then. */
export let failLast = () => {};
const last = new Promise<void>((resolve) => {
  failLast = resolve;
});

/** Data given, loaded after a while, and failing to load (saying why, or, once told to, throwing no
 * error); a value reading each; and of the one saying why, a value of a row, one that would do
 * with none (`maybe`), and one reading what reads it. */
const holding = (): SheetDef => {
  const held = (name: string) => sheetData(name, source, (data: { n: number }) => data.n);
  const times = slot(
    "times",
    "float",
    formula({ n: of<number>("n"), gone: held("gone") }, ({ n, gone }) => n * gone),
  );
  return {
    ...sheet([table("t", [{ id: "a", n: 1 }], [times])], {
      w: [
        ...["given", "loaded", "gone", "thrown"].map((name) =>
          slot(
            name,
            "float",
            formula({ n: held(name) }, ({ n }) => n),
          ),
        ),
        slot(
          "maybe",
          "float",
          formula({ n: maybe(held("gone")) }, ({ n }) => n ?? 0),
        ),
        slot(
          "twice",
          "float",
          formula({ n: widget<{ gone: number }>("w").get("gone") }, ({ n }) => n * 2),
        ),
      ],
    }),
    data: {
      given: { value: { n: 1 } },
      loaded: {
        load: async () => {
          await later(100);
          return { n: 2 };
        },
      },
      gone: {
        load: async () => {
          throw new Error("No such data");
        },
      },
      thrown: {
        load: async () => {
          await last;
          throw 404;
        },
      },
    },
  };
};

/** Loads what `choosing` still waits for. */
export let arrive = () => {};
const arrived = new Promise<void>((resolve) => {
  arrive = resolve;
});

/** Three tables and what adds up each one's rows: a column of the first reads what adds up the
 * second's, there once told to (see `arrive`), as the sheet's own data, read by one of the third's
 * (in its nested formula alone). */
const choosing = (): SheetDef => {
  const adds = (id: string) => [
    slot(
      "sum",
      "float",
      formula({ all: rows(id, { n: col<number>("n") }) }, ({ all }) => sum(all.map(({ n }) => n))),
    ),
  ];
  const loaded = [1, 2].map((index) => ({ id: `r${index}`, n: index }));
  const second = table("b", [{ id: "r", n: 1 }], [n]);
  const once = async <T>(there: T) => {
    await arrived;
    return there;
  };
  return {
    ...sheet(
      [
        table("a", loaded, [
          n,
          slot(
            "times",
            "float",
            formula(
              { n: col<number>("n"), sum: widget<{ sum: number }>("ofB").get("sum") },
              ({ n, sum }) => n * sum,
            ),
          ),
        ]),
        { ...second, rows: { ...second.rows, load: () => once([{ id: "r", n: 1 }]) } },
        table("c", loaded, [
          n,
          slot("rated", "float", {
            ...formula({ n: of<number>("n") }, ({ n }) => n),
            nested: formula(
              { rate: sheetData("rate", source, (rate: number) => rate) },
              ({ rate }) => rate,
            ),
          }),
        ]),
      ],
      { ofA: adds("a"), ofB: adds("b"), ofC: adds("c") },
    ),
    data: { rate: { load: () => once(2) } },
  };
};

/** What the page loaded of `going`, as it did, and which of it was given up. */
export const goingLoads: string[] = [];

/** Rows, and data beside them, there after a while: values of their numbers (`times` as much), one
 * of them slow, one another kind of value and one with another field where `other`, one none; the
 * rows the first makes, and what adds all of them up. Its rows can't be loaded where it `fails`. */
const going = ({
  times,
  other = false,
  fails = false,
}: {
  times: number;
  other?: boolean;
  fails?: boolean;
}): SheetDef => {
  const load = async <T>(name: string, loaded: T, signal: AbortSignal): Promise<T> => {
    goingLoads.push(name);
    signal.addEventListener("abort", () => goingLoads.push(`${name} given up`));
    await later(60);
    if (fails && name === "rows") throw new Error("No such rows");
    return loaded;
  };
  const three = [3, 2, 1].map((index) => ({ id: `r${index}`, n: index * times, makes: index > 2 }));
  const numbers = table("t", three, [
    n,
    slot(
      "slow",
      "float",
      formula({ n: of<number>("n") }, ({ n }) => {
        busy(60);
        return n;
      }),
    ),
    slot(
      "other",
      other ? "text" : "float",
      formula({ n: of<number>("n") }, ({ n }) => n),
    ),
    slot("record", "record", {
      ...formula({ n: of<number>("n") }, ({ n }) => ({ n })),
      fields: [{ id: other ? "m" : "n", kind: "float", read: (one: { n: number }) => one.n }],
    }),
    slot(
      "none",
      "float",
      formula({ none: of<number>("none") }, ({ none }) => none),
    ),
    slot(
      "makes",
      "rows",
      formula({ makes: maybe(of<boolean>("makes")), n: of<number>("n") }, ({ makes, n }) =>
        makes ? [{ id: "made", n }] : [],
      ),
    ),
  ]);
  return {
    ...sheet([{ ...numbers, rows: { ...numbers.rows, load: (up) => load("rows", three, up) } }], {
      w: [
        slot(
          "rate",
          "float",
          formula(
            { rate: sheetData("rate", source, ({ rate }: { rate: number }) => rate) },
            ({ rate }) => rate,
          ),
        ),
        slot(
          "total",
          "float",
          formula({ all: rows("t", { n: col<number>("n") }) }, ({ all }) =>
            sum(all.map(({ n }) => n)),
          ),
        ),
      ],
    }),
    data: { rate: { load: (up) => load("rate", { rate: times }, up) } },
  };
};

/** The rows given. */
const given = (loaded: Row[]) => sheet([table("t", loaded, [n])]);

/** A row that something is entered into, as it has rows under it; into the one under it too, where
 * `own` says what stands there until then. */
const nested = (own: number | null) =>
  sheet([
    table(
      "t",
      [{ id: "p" }, { id: "c", path: ["p"], n: 1 }],
      [
        path,
        slot("n", "float", {
          ...formula({ n: own === null ? maybe(of<number>("n")) : input(own) }, ({ n }) => n ?? 0),
          nested: formula(
            { entered: input(5), below: children(col<number>("n")) },
            ({ entered }) => entered,
          ),
        }),
      ],
    ),
  ]);

/** Records sorted by a day, not in its order. */
const dated = () =>
  sheet([
    table(
      "t",
      [
        { id: "a", of: { on: "2026-03-01" } },
        { id: "b", of: { on: "2026-01-01" } },
        { id: "c", of: { on: "2026-02-01" } },
      ],
      [
        slot("of", "record", {
          ...formula({ of: of<{ on: string }>("of") }, ({ of }) => of),
          fields: [{ id: "on", kind: "date", read: (one: { on: string }) => one.on }],
          sortField: "on",
        }),
      ],
    ),
  ]);

/** A column with a space in its id, its values arriving one after the other. */
const spaced = () =>
  sheet([
    table(
      "t",
      [
        { id: "a", n: 3 },
        { id: "b", n: 1 },
        { id: "c", n: 2 },
      ],
      [
        slot(
          "a price",
          "float",
          formula({ n: of<number>("n") }, ({ n }) => {
            busy(80);
            return n;
          }),
        ),
      ],
    ),
  ]);

/** Rows of a value of what is entered, slow to calculate: arriving one after the other; and the
 * same as a choice. */
const ranked = () =>
  sheet(
    [
      table(
        "t",
        [3, 2, 1].map((index) => ({ id: `r${index}`, n: index })),
        [
          n,
          slot(
            "v",
            "float",
            formula(
              { n: col<number>("n"), times: widget<{ times: number }>("w").get("times") },
              ({ n, times }) => {
                busy(60);
                return n * times;
              },
            ),
          ),
          slot(
            "choice",
            "choice",
            formula({ v: col<number>("v") }, ({ v }) => String(v)),
          ),
        ],
      ),
    ],
    {
      w: [
        slot(
          "times",
          "float",
          formula({ times: input(1) }, ({ times }) => times),
        ),
      ],
    },
  );

/** A row making as many as entered, slowly, each of a value by the observation. */
const growing = () =>
  sheet(
    [
      table(
        "t",
        [{ id: "A", n: 1, makes: true }],
        [
          slot(
            "v",
            "float",
            formula({ n: of<number>("n"), at: observation() }, ({ n, at }) => n * Number(at)),
          ),
          slot(
            "makes",
            "rows",
            formula(
              {
                makes: maybe(of<boolean>("makes")),
                many: widget<{ many: number }>("w").get("many"),
              },
              ({ makes, many }) => {
                busy(60);
                return makes
                  ? Array.from({ length: many }, (_, i) => ({ id: `a${i + 1}`, n: 1 }))
                  : [];
              },
            ),
          ),
        ],
      ),
    ],
    {
      w: [
        slot(
          "many",
          "int",
          formula({ many: input(2) }, ({ many }) => many),
        ),
      ],
    },
  );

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

/** An object of a class, holding a function. */
class Rule {
  name = "twice";
  of = withCode((n: number) => n * 2, "(n) => n * 2");
}

/** A function, and beside it a date, a Map and a strict record; one a class's object holds; and ones
 * in a Map. */
const showing = () =>
  sheet([], {
    w: [
      slot(
        "made",
        "function",
        formula({}, () => ({ rule: new Rule() })),
      ),
      slot(
        "rule",
        "function",
        formula({}, () => ({
          rule: withCode((n: number) => n * 2, "(n) => n * 2"),
          since: new Date(0),
          names: new Map([["en", "twice"]]),
          times: strict({ twice: 2 }, (name) => `No ${name}`),
        })),
      ),
    ],
    maps: [
      slot(
        "rules",
        "function",
        formula({}, () => ({ all: new Map([["twice", (n: number) => n * 2]]) })),
      ),
    ],
  });

/** A function that can't be made, one made of it, and one of data that can't be loaded. */
const unmade = (): SheetDef => ({
  ...sheet([], {
    w: [
      slot(
        "rule",
        "function",
        formula({}, (): ((n: number) => number) => {
          throw new CalculationError("No such rule");
        }),
      ),
      slot(
        "twice",
        "function",
        formula(
          { rule: widget<{ rule: (n: number) => number }>("w").get("rule") },
          ({ rule }) =>
            (n: number) =>
              rule(n) * 2,
        ),
      ),
      slot(
        "gone",
        "function",
        formula(
          { by: sheetData("gone", source, (by: number) => by) },
          ({ by }) =>
            (n: number) =>
              n * by,
        ),
      ),
    ],
  }),
  data: {
    gone: {
      load: async () => {
        throw new Error("No such data");
      },
    },
  },
});

/** A formula throwing what is no value's failure, read by another. */
const throwing = () =>
  sheet([], {
    w: [
      slot(
        "fine",
        "float",
        formula({ n: widget<{ broken: number }>("w").get("broken") }, ({ n }) => n),
      ),
      slot(
        "broken",
        "float",
        formula({}, (): number => {
          throw new TypeError("not a function");
        }),
      ),
    ],
  });

const SHEETS: Record<string, (params: never) => SheetDef> = {
  making,
  adding,
  trying,
  under,
  loading,
  crossed,
  entering,
  late,
  holding,
  choosing,
  going,
  given,
  nested,
  dated,
  spaced,
  ranked,
  growing,
  mixed,
  showing,
  unmade,
  throwing,
  // Not there the first time the worker loads it.
  gone: () => given([{ id: "a", n: 1 }]),
};

export const smallSheet = (id: string, params: unknown) => SHEETS[id](params as never);

/** How often the workers' sheets were asked for, by id (each worker its own). */
const asked = new Map<string, number>();

export const SMALL: SharedConfig = {
  kinds: KINDS,
  language: LANGUAGE,
  sheets: async (id, params) => {
    const times = (asked.get(id) ?? 0) + 1;
    asked.set(id, times);
    if (id === "gone" && typeof document === "undefined" && times === 1)
      throw new Error("Its scripts are gone");
    return smallSheet(id, params);
  },
};
