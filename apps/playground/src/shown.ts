/**
 * What the playground's items and slots tell the viewer of and around their values: a value as it
 * was while it is calculated again, its history opened (see HistoryDialog), how a target relates
 * to the arrows shown, and a formula as a slot's title's tooltip.
 */
import type { CellState, Formula, FormulaRef, HistoryTarget } from "@nico.lindenlauf/corollary";
import type { LinkTold } from "@nico.lindenlauf/corollary/react";
import { createContext } from "react";

/** A cell's state as drawn: while it is calculated again, the one before. */
export const drawnOf = (state: CellState): CellState =>
  state.status === "pending" && state.before !== null ? state.before : state;

/** Opens a value's history (see HistoryDialog). */
export const OpenHistory = createContext<(target: HistoryTarget) => void>(() => {});

/** The class telling a target's element how it relates to the arrows shown. */
export const toldClass = ({ shown, related }: LinkTold, kept = false) =>
  [shown && "shown", related !== null && `related related-${related}`, kept && "kept"]
    .filter(Boolean)
    .join(" ");

const refText = (ref: FormulaRef): string => {
  switch (ref.of) {
    case "column":
      return `${ref.table}.${ref.column}${ref.relation === null ? "" : ` of the ${ref.relation}`}${ref.overTime ? ", over time" : ""}`;
    case "widget":
      return `${ref.widget}/${ref.entries?.join(",") ?? "*"}${ref.overTime ? ", over time" : ""}`;
    case "family":
      return `${ref.widgets.join(" | ")}/${ref.entries?.join(",") ?? "*"}, by ${"column" in ref.by ? ref.by.column : `${ref.by.widget}/${ref.by.entry}`}`;
    case "data":
      return `${ref.sources.map(({ source, path }) => `${source} ${path.join(".")}`).join(", ")}`;
    case "series":
      return `the series ${ref.source.source} ${ref.source.path.join(".")}`;
    case "sheetData":
      return `the sheet's ${ref.data} (${ref.source.source})`;
    case "input":
      return "what the viewer enters";
    case "observation":
      return "the observation";
  }
};

/** A formula as its title's tooltip: its code, and what each name in it reads. */
export const formulaText = ({ code, reads, nested }: Formula) =>
  [
    code,
    ...reads.map(({ name, ref }) => `  ${name}: ${refText(ref)}`),
    ...(nested === null ? [] : ["Of a row with rows under it:", nested.code]),
  ].join("\n");
