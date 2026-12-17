/**
 * Which widgets the sheet's reads of families of widgets read now (see engine/graph.ts's
 * Chosen), for the arrows (see SheetLinks): those the values choosing them name, as the sheet
 * calculating now has them, worked out again as they arrive. A read whose choice fails or names
 * none reads none: its arrow goes to what chooses it only. While a choice is calculated again it
 * stays as it was, so no arrow comes and goes with every change of the sheet; one never there yet
 * is none.
 */
import { columnTopic, PENDING, type Sheet, type Topic } from "../compute/sheet.ts";
import { Failed } from "../engine/failed.ts";
import type { Chosen, FamilyRead, SheetGraph } from "../engine/graph.ts";
import { ONE_ROW } from "../engine/keys.ts";
import { type CellOwner, SheetFollower } from "./cell.ts";

const NONE: Chosen = new Map();

/** The widget of a family a value names (see Read's family `nameOf`, `widgetOf`): none where
 * it fails, or names none the family has. */
const namedBy = ({ read }: FamilyRead, value: unknown): string | null => {
  if (value instanceof Failed || value === null || value === undefined) return null;
  try {
    const name = read.nameOf(value as never);
    const widget = name === null ? null : read.widgetOf(name);
    return widget !== null && read.widgets.includes(widget) ? widget : null;
  } catch {
    // The workers fail the value reading it with this (see the evaluator).
    return null;
  }
};

/** Of each family read, the widgets its choosing value names: an entry's, or a column's in any
 * of its rows (in the order the family has them); with those of them chosen before (`last`) until
 * every such value is there. */
const chosenIn = (sheet: Sheet, families: readonly FamilyRead[], last: Chosen): Chosen =>
  new Map(
    families.map((family) => {
      const { by } = family;
      const rows = "table" in by ? sheet.rowKeys(by.table) : [ONE_ROW];
      const named = new Set<string | null>();
      let pending = false;
      for (const row of rows) {
        const value = sheet.value(by, row);
        if (value === PENDING) pending = true;
        else named.add(namedBy(family, value));
      }
      if (pending) for (const widget of last.get(family.key) ?? []) named.add(widget);
      return [family.key, family.read.widgets.filter((widget) => named.has(widget))];
    }),
  );

/** Where the values choosing them arrive (see Topic). */
const topicsOf = (sheet: Sheet, families: readonly FamilyRead[]): Topic[] => [
  ...new Set(
    families.map(({ by }) =>
      "table" in by ? columnTopic(by.table, by.column) : sheet.cellTopic(by, ONE_ROW),
    ),
  ),
];

/** Which widgets of their families the reads choose now (see Chosen), followed while
 * subscribed to (see SheetFollower): the same object while that stays the same. */
export class ChosenHandle extends SheetFollower {
  private readonly families: readonly FamilyRead[];
  private stopTopics: (() => void) | null = null;
  /** What it was last worked out of (the sheet, and how often the values choosing arrived
   * there, see Sheet.versionOf), and as what (as text, to be the same object while the same). */
  private last: { sheet: Sheet; version: number; text: string; chosen: Chosen } | null = null;

  constructor(owner: CellOwner, graph: SheetGraph) {
    super(owner);
    this.families = graph.familyReads();
  }

  readonly get = (): Chosen => {
    if (this.families.length === 0) return NONE;
    const sheet = this.owner.sheet();
    // Between sheets (one let go, the next not followed yet): as it was.
    if (sheet === null) return this.last?.chosen ?? NONE;
    const version = sheet.versionOf(topicsOf(sheet, this.families));
    const { last } = this;
    if (last !== null && last.sheet === sheet && last.version === version) return last.chosen;
    const now = chosenIn(sheet, this.families, last?.chosen ?? NONE);
    const text = JSON.stringify([...now]);
    const chosen = last !== null && last.text === text ? last.chosen : now;
    this.last = { sheet, version, text, chosen };
    return chosen;
  };

  protected follow() {
    this.unfollow();
    const sheet = this.owner.sheet();
    if (sheet === null || this.families.length === 0) return;
    this.stopTopics = sheet.subscribeTo(topicsOf(sheet, this.families), () => this.tell());
  }

  protected unfollow() {
    this.stopTopics?.();
    this.stopTopics = null;
  }
}
