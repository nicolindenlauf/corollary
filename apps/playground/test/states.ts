/** Values calculated again slowly enough to be seen pending (see states.test.tsx). */
import {
  formula,
  input,
  widget,
  type SharedConfig,
  type SheetDef,
} from "@nico.lindenlauf/corollary";
import { KINDS, LANGUAGE } from "../src/kinds.ts";

const slowSheet: SheetDef = {
  data: {},
  tables: [],
  widgets: [
    {
      id: "slow",
      links: true,
      meta: { title: "Slow" },
      entries: [
        {
          id: "entered",
          kind: "float",
          meta: { title: "Entered" },
          ...formula({ entered: input(1) }, ({ entered }) => entered),
        },
        {
          id: "root",
          kind: "float",
          meta: { title: "Its root: none of 0, a failure below" },
          ...formula(
            { entered: widget<{ entered: number }>("slow").get("entered") },
            ({ entered }) => {
              const end = performance.now() + 150;
              while (performance.now() < end);
              if (entered < 0) throw new Error("No root");
              return entered === 0 ? null : Math.sqrt(entered);
            },
          ),
        },
        {
          id: "nan",
          kind: "float",
          meta: { title: "Not a number" },
          ...formula({}, () => Number.NaN),
        },
      ],
    },
  ],
};

export const SLOW: SharedConfig = {
  kinds: KINDS,
  language: LANGUAGE,
  sheets: async () => slowSheet,
};
