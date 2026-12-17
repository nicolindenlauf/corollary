/** A long table, flat: each row an item the workers calculate (see long.test.ts). */
import { col, data, formula, type SheetDef, type SharedConfig } from "@nico.lindenlauf/corollary";
import { KINDS, LANGUAGE } from "../src/kinds.ts";

type Row = { name: string; amount: number };
const of = (key: keyof Row) => ({ source: "long.ts", path: [key] });

const longSheet = (count: number): SheetDef => ({
  data: {},
  widgets: [],
  tables: [
    {
      id: "long",
      links: true,
      meta: { title: "Long" },
      rows: {
        load: async () =>
          Array.from({ length: count }, (_, index) => ({ name: `row ${index}`, amount: index })),
        each: (row: Row) => [row],
      },
      ids: "name",
      labels: "name",
      expanded: false,
      columns: [
        {
          id: "name",
          kind: "text",
          meta: { title: "Name" },
          ...formula({ name: data(of("name"), (row: Row) => row.name) }, ({ name }) => name),
        },
        {
          id: "amount",
          kind: "int",
          meta: { title: "Amount" },
          ...formula(
            { amount: data(of("amount"), (row: Row) => row.amount) },
            ({ amount }) => amount,
          ),
        },
        {
          id: "double",
          kind: "int",
          meta: { title: "Double" },
          ...formula({ amount: col<number>("amount") }, ({ amount }) => amount * 2),
        },
      ],
    },
  ],
});

export const LONG: SharedConfig = {
  kinds: KINDS,
  language: LANGUAGE,
  sheets: async (_id, params) => longSheet(params as number),
};
