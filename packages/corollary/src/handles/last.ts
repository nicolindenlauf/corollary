/**
 * What the values a sheet's page read were last (see SheetHandleImpl), whichever of its sheets
 * they were of (see compute/sheet.ts). A value being calculated again stands as it was until it is
 * there: it is drawn so (see CellState's `before`), its row listed by it (see rows.ts), and the
 * widget it chooses the one its arrow goes to (see chosen.ts); so what the page shows of it
 * changes once.
 */
import { PENDING, type Sheet } from "../compute/sheet.ts";
import { slotKey, type ValuePlace } from "../engine/graph.ts";

export class LastValues {
  /** By slot (see slotKey), then by row (an entry's: its widget's one, see ONE_ROW). */
  private readonly bySlot = new Map<string, Map<string, unknown>>();

  /** A copy, of `slots` and of those of their rows `has` says. */
  of(slots: readonly string[], has: (slot: string, row: string) => boolean): LastValues {
    const copy = new LastValues();
    for (const slot of slots) {
      const byRow = [...(this.bySlot.get(slot) ?? [])];
      copy.bySlot.set(slot, new Map(byRow.filter(([row]) => has(slot, row))));
    }
    return copy;
  }

  /** A slot's value of a row as it stands: as `sheet` has it (see Sheet.value), or, still to come
   * there (or followed by none: null), as it was last; PENDING before its first, and where it
   * isn't calculated (see Sheet.awaits). */
  standing(sheet: Sheet | null, place: ValuePlace, row: string): unknown {
    const slot = slotKey(place);
    let byRow = this.bySlot.get(slot);
    if (byRow === undefined) this.bySlot.set(slot, (byRow = new Map()));
    const now = sheet === null ? PENDING : sheet.value(place, row);
    if (now !== PENDING) {
      byRow.set(row, now);
      return now;
    }
    return byRow.has(row) && (sheet === null || sheet.awaits(place, row))
      ? byRow.get(row)
      : PENDING;
  }
}
