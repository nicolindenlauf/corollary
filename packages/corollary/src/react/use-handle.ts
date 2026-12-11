/** The engine's React entry: a handle's state, drawn anew as it changes (see useHandle). */
import type { Handle } from "../api.ts";
import { useSyncExternalStore } from "react";

type Gettable<S> = Pick<Handle<S, never>, "get" | "subscribe">;

/** A handle's state, drawn anew on its events; or the part of it `select` takes (one of its
 * objects, the same while it stays the same), drawn anew only as that changes. */
export function useHandle<S>(handle: Gettable<S>): S;
export function useHandle<S, T>(handle: Gettable<S>, select: (state: S) => T): T;
export function useHandle<S, T>(handle: Gettable<S>, select?: (state: S) => T): S | T {
  return useSyncExternalStore(handle.subscribe, () =>
    select === undefined ? handle.get() : select(handle.get()),
  );
}
