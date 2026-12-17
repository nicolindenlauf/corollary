/** What a column and a widget's entry have alike, as their states carry them (see
 * ColumnState, EntryState): their average over observations, what a value of theirs shows (to
 * auto-hiding), and a slot reading an input as its editor draws it (see EditorState). */
import type { CellHandle, EditorState, Kind, SlotDef, SlotSettings, SlotState } from "../api.ts";
import { canAverage } from "../engine/averages.ts";
import type { SheetGraph } from "../engine/graph.ts";
import { kindOf } from "../engine/kinds.ts";
import { type InputRead, inputOf } from "../engine/reads.ts";
import { cellValue } from "../engine/filters.ts";
import { PENDING } from "../compute/sheet.ts";

/** A slot's average as its state carries it (see SlotState): of its settings, where it can be
 * averaged (by its key, see canAverage). */
export const averageState = (
  graph: SheetGraph,
  slot: string,
  of: SlotSettings,
): SlotState["average"] =>
  canAverage(graph, slot)
    ? {
        past: of.averagePast,
        future: of.averageFuture,
        inCalculations: of.averageInCalculations,
      }
    : null;

/** What a slot's value as the sheet holds it (`found`) shows: nothing but "—" (no value),
 * something (a value, or a failed one), or not yet (still calculating). A slot reading an input
 * shows its editor, whatever is entered. */
export const showingOf = (slot: SlotDef, found: unknown) => {
  if (inputOf(slot.reads) !== null) return "something";
  if (found === PENDING) return "pending";
  const current = cellValue(slot, found);
  return current === null || current === undefined ? "nothing" : "something";
};

/** A slot's editor (see EditorState) of its input: `entered` what is entered into it now,
 * `enter` how a value is entered, `cell` the slot's. */
export const editorState = (
  def: SlotDef,
  input: InputRead,
  entered: unknown,
  enter: (value: unknown) => void,
  cell: CellHandle,
): EditorState => ({
  def,
  cell,
  entered: entered as never,
  initial: input.initial as never,
  range: input.range,
  takes: (value): value is never => inputTakes(def.kind, input, value),
  enter,
});

/** Whether a slot's input takes a value: one its kind takes (see KindFacts.takes; a whole
 * number where its kind's are), the input's own check takes (see reads.ts's input), and a
 * number within its range. */
export const inputTakes = (
  kind: Kind,
  { range, takes }: Pick<InputRead, "range" | "takes">,
  value: unknown,
): boolean => {
  const of = kindOf(kind);
  if (of.takes !== undefined && !of.takes(value)) return false;
  if (of.integer && !Number.isInteger(value)) return false;
  if (takes !== null && !takes(value)) return false;
  const { min, max } = range ?? {};
  return (
    typeof value !== "number" ||
    ((min === undefined || value >= min) && (max === undefined || value <= max))
  );
};
