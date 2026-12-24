/**
 * How a handle (see api.ts's Handle: its state now, and events when it changes) tells those
 * listening to it.
 */
import { tellAll } from "../engine/listeners.ts";

/** Whether two states are the same: equal as JSON (functions left out). */
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Who is told of a handle's events (see Handle.on). */
export class Emitter<E extends string> {
  private readonly listeners = new Map<E, Set<() => void>>();

  readonly on = (event: E, listener: () => void) => {
    let of = this.listeners.get(event);
    if (of === undefined) this.listeners.set(event, (of = new Set()));
    of.add(listener);
    return () => {
      of.delete(listener);
    };
  };

  private readonly all = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.all.add(listener);
    return () => {
      this.all.delete(listener);
    };
  };

  emit(event: E) {
    tellAll([...(this.listeners.get(event) ?? []), ...this.all]);
  }
}
