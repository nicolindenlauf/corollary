/**
 * What draws the playground's values, by kind (see Templates): renderers (a kind's "default",
 * and those slots name: a badge, a sparkline of a value's detail), editors of inputs, filter
 * controls, history charts and comments (see views.tsx). A kind left out (text, choices, dates
 * without a renderer) shows its values as text.
 */
import type { KindTemplates, Templates } from "@nico.lindenlauf/corollary";
import {
  Badge,
  BreakdownCell,
  Filter,
  FunctionCell,
  HistoryChart,
  LinkComment,
  NumberCell,
  NumberEditor,
  PathCell,
  RowsCell,
  Slider,
  Sparkline,
  TextEditor,
} from "./views.tsx";

/** What every kind of numbers has: its text, an editor, a range filter and a chart. */
const numbers = {
  renderers: { default: NumberCell },
  editors: { default: NumberEditor },
  filter: Filter,
  history: HistoryChart,
} satisfies KindTemplates<"int">;

export const TEMPLATES: Templates = {
  int: numbers,
  float: numbers,
  money: { ...numbers, renderers: { default: NumberCell, sparkline: Sparkline } },
  percent: { ...numbers, editors: { default: NumberEditor, slider: Slider } },
  text: { editors: { default: TextEditor }, filter: Filter },
  date: { filter: Filter },
  choice: { renderers: { badge: Badge }, filter: Filter },
  path: { renderers: { default: PathCell }, filter: Filter },
  rows: { renderers: { default: RowsCell } },
  function: { renderers: { default: FunctionCell } },
  breakdown: { renderers: { default: BreakdownCell }, history: HistoryChart },
  link: { comment: LinkComment },
};
