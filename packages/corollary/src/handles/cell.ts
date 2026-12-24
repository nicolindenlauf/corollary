/**
 * A cell's handle (see handle.ts): a column's value of a row, or a widget entry's, as the sheet
 * calculating now has it. Kept for as long as its table or widget is (see CellOwner), it
 * follows the sheet that table or widget follows, and hears its own value only.
 */
import type { CellHandle, CellState, SettledCellState, SlotDef } from "../api.ts";
import { Failed } from "../engine/failed.ts";
import { cellValue } from "../engine/filters.ts";
import type { ValuePlace } from "../engine/graph.ts";
import { tellAll } from "../engine/listeners.ts";
import { PENDING, type Sheet } from "../compute/sheet.ts";
import type { LastValues } from "./last.ts";

/** What a cell follows: the sheet its table or widget follows now (none while detached), and
 * when that changes; and what values were last, of the sheets before. */
export type CellOwner = {
  sheet: () => Sheet | null;
  onSheet: (listener: () => void) => () => void;
  last: LastValues;
};

/** A handle following the sheet its owner follows (a cell's, a history's) while it is
 * subscribed to: from its first listener on it follows the sheet followed now, anew whenever its
 * owner follows another, and lets go once its last listener leaves. Its only event: what it
 * follows changed. */
export abstract class SheetFollower {
  private readonly listeners = new Set<() => void>();
  private stopSheet: (() => void) | null = null;
  protected readonly owner: CellOwner;

  protected constructor(owner: CellOwner) {
    this.owner = owner;
  }

  /** Follows the sheet its owner follows now (none: nothing), letting go of the one before. */
  protected abstract follow(): void;
  /** Lets go of the sheet it follows. */
  protected abstract unfollow(): void;

  readonly on = (_event: "change", listener: () => void) => this.subscribe(listener);

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.stopSheet = this.owner.onSheet(() => {
        this.follow();
        this.tell();
      });
      this.follow();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size > 0) return;
      this.stopSheet?.();
      this.stopSheet = null;
      this.unfollow();
    };
  };

  protected tell() {
    tellAll([...this.listeners]);
  }
}

/** Which value a cell is: a slot's (`def`, at `place`) of a row (a widget's entry's, of its one
 * row, see ONE_ROW). */
type CellOf = { def: SlotDef; place: ValuePlace; row: string };

/** A value there as drawn (see SettledCellState), as its sheet has it (`raw`, see Sheet.value). */
const settledOf = (def: SlotDef, raw: unknown, history: boolean): SettledCellState => {
  if (raw instanceof Failed)
    return {
      def,
      status: "failed",
      reason: raw.reason,
      origin: raw.origin,
      inherited: raw.inherited,
      message: raw.message,
      retryable: raw.reason === "engine",
      history,
    };
  const value = cellValue(def, raw);
  if (value === null || value === undefined) return { def, status: "none", history };
  return {
    def,
    status: "ready",
    value,
    detail: value === raw ? null : (raw as { detail: unknown }).detail,
    history,
  };
};

export class CellHandleImpl extends SheetFollower implements CellHandle {
  private readonly of: CellOf;
  private stopTopic: (() => void) | null = null;
  /** Its state as last worked out, and what of: its value as it stands (see LastValues) as drawn
   * (`settled`: null before its first), and whether it shows its history; the same objects while
   * these stay the same, whichever sheet they are of. */
  private last: {
    standing: unknown;
    history: boolean;
    settled: SettledCellState | null;
    state: CellState;
  } | null = null;

  constructor(owner: CellOwner, of: CellOf) {
    super(owner);
    this.of = of;
  }

  readonly get = (): CellState => {
    const sheet = this.owner.sheet();
    const { last } = this;
    const { def, place, row } = this.of;
    // Between sheets (one let go, the next not followed yet): as it was.
    if (sheet === null && last !== null) return last.state;
    const pending = sheet === null || sheet.value(place, row) === PENDING;
    const history = sheet !== null && sheet.showsHistory(place, row);
    const standing = this.owner.last.standing(sheet, place, row);
    // NaN is itself too: a state new each time it is read would be drawn without end.
    const same = last !== null && Object.is(last.standing, standing) && last.history === history;
    if (same && (last.state.status === "pending") === pending) return last.state;
    const settled = same
      ? last.settled
      : standing === PENDING
        ? null
        : settledOf(def, standing, history);
    const state: CellState =
      pending || settled === null ? { def, status: "pending", history, before: settled } : settled;
    this.last = { standing, history, settled, state };
    return state;
  };

  /** Hears its value in the sheet followed now (its event: it arrived, or the sheet it follows
   * changed). */
  protected follow() {
    this.unfollow();
    const sheet = this.owner.sheet();
    const { place, row } = this.of;
    this.stopTopic =
      sheet === null ? null : sheet.subscribeTo([sheet.cellTopic(place, row)], () => this.tell());
  }

  protected unfollow() {
    this.stopTopic?.();
    this.stopTopic = null;
  }

  readonly retry = () => this.owner.sheet()?.retry();
}
