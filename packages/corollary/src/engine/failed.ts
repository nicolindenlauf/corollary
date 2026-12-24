/**
 * A value that has none, and why: its calculation took too long (the worker calculating it
 * was stopped at the time limit, see compute/pool.ts), the series' observation it is (see
 * SeriesLoader) or what it reads that the page loads (see Unavailable) couldn't be loaded, code it
 * runs failed (see CalculationError), or the engine failed on it (a worker, its scripts not
 * loading, or the engine's own code; not the value's calculation: calculated again when the
 * viewer retries, see CellHandle.retry). Every value calculated from it fails too.
 */

import type { FailureReason } from "../api.ts";

/** What the page couldn't load, and why (see LoadState): tables' rows, by their table's id, and the
 * sheet's own data, by its name. What reads any of it fails with that. */
export type Unavailable = { tables: Record<string, string>; data: Record<string, string> };

export class Failed {
  readonly reason: FailureReason;
  /** The value that failed so, by its key: this one, or one it reads (`inherited`). */
  readonly origin: string;
  readonly inherited: boolean;
  /** What went wrong, for an error (see CalculationError) or what the page couldn't load (see
   * Unavailable). */
  readonly message: string | null;
  constructor(
    reason: FailureReason,
    origin: string,
    inherited = false,
    message: string | null = null,
  ) {
    this.reason = reason;
    this.origin = origin;
    this.inherited = inherited;
    this.message = message;
  }

  /** The same failure, of a value calculated from this one. */
  inheritedBy(): Failed {
    return new Failed(this.reason, this.origin, true, this.message);
  }

  /** A failure from its fields, as it crosses between the page and its workers (see
   * protocol.ts's FailedData). */
  static of(data: FailedData): Failed {
    return new Failed(data.reason, data.origin, data.inherited, data.message);
  }

  /** Its fields, to cross between the page and its workers (see `of`). */
  toData(): FailedData {
    return {
      reason: this.reason,
      origin: this.origin,
      inherited: this.inherited,
      message: this.message,
    };
  }
}

/** A failure as it crosses between the page and its workers (see Failed.toData). */
export type FailedData = Pick<Failed, "reason" | "origin" | "inherited" | "message">;
