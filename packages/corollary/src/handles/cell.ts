/**
 * A cell's handle (see handle.ts): a column's value of a row, or a widget entry's, as the sheet
 * calculating now has it. Kept for as long as its table or widget is (see CellOwner), it
 * follows the sheet that table or widget follows, and hears its own value only.
 */
import type { CellHandle, CellState, SlotDef } from "../api.ts";
import { Failed } from "../engine/failed.ts";
import { cellValue } from "../engine/filters.ts";
import { tellAll } from "../engine/listeners.ts";

import { PENDING, type Sheet, type Topic } from "../compute/sheet.ts";

/** What a cell follows: the sheet its table or widget follows now (none while detached), and
 * when that changes. */
export type CellOwner = {
  sheet: () => Sheet | null;
  onSheet: (listener: () => void) => () => void;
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

/** Where a cell's value is in a sheet: as it reads it, the topic it arrives under, and whether
 * it shows its history. */
type CellSource = {
  def: SlotDef;
  value: (sheet: Sheet) => unknown;
  topic: (sheet: Sheet) => Topic;
  history: (sheet: Sheet) => boolean;
};

/** A pending value's states, and a value's calculated as none, by its definition and whether
 * it shows its history: the same objects each time. */
const plainStates = {
  pending: new WeakMap<SlotDef, [CellState, CellState]>(),
  none: new WeakMap<SlotDef, [CellState, CellState]>(),
};
const plainOf = (status: "pending" | "none", def: SlotDef, history: boolean): CellState => {
  let states = plainStates[status].get(def);
  if (states === undefined) {
    states = [
      { def, status, history: false },
      { def, status, history: true },
    ];
    plainStates[status].set(def, states);
  }
  return states[history ? 1 : 0];
};

/** A value as drawn (see CellState), from the sheet's: as it holds it (`raw`, see Sheet.value),
 * and whether it shows its history. */
export const cellStateOf = (def: SlotDef, raw: unknown, history: boolean): CellState => {
  if (raw === PENDING) return plainOf("pending", def, history);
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
  if (value === null || value === undefined) return plainOf("none", def, history);
  return {
    def,
    status: "ready",
    value,
    detail: value === raw ? null : (raw as { detail: unknown }).detail,
    history,
  };
};

export class CellHandleImpl extends SheetFollower implements CellHandle {
  private readonly source: CellSource;
  private stopTopic: (() => void) | null = null;
  /** Its state as last worked out, and what of: the same object while that stays the same. */
  private last: { sheet: Sheet; raw: unknown; history: boolean; state: CellState } | null = null;

  constructor(owner: CellOwner, source: CellSource) {
    super(owner);
    this.source = source;
  }

  readonly get = (): CellState => {
    const sheet = this.owner.sheet();
    // Between sheets (one let go, the next not followed yet): as it was.
    if (sheet === null) return this.last?.state ?? plainOf("pending", this.source.def, false);
    const raw = this.source.value(sheet);
    const history = this.source.history(sheet);
    const { last } = this;
    if (last !== null && last.sheet === sheet && last.raw === raw && last.history === history)
      return last.state;
    const state = cellStateOf(this.source.def, raw, history);
    this.last = { sheet, raw, history, state };
    return state;
  };

  /** Hears its value in the sheet followed now (its event: it arrived, or the sheet it follows
   * changed). */
  protected follow() {
    this.unfollow();
    const sheet = this.owner.sheet();
    this.stopTopic =
      sheet === null ? null : sheet.subscribeTo([this.source.topic(sheet)], () => this.tell());
  }

  protected unfollow() {
    this.stopTopic?.();
    this.stopTopic = null;
  }

  readonly retry = () => this.owner.sheet()?.retry();
}
