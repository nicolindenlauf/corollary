/**
 * The series' observations in a calculation worker's memory, by key (see SeriesObservation):
 * what series columns read, loaded by the app's loader (see SeriesLoader) as values ask for
 * them. The least recently read go first once there are more than
 * WorkerConfig.observationMemory, but those a calculation not done yet asked for (`pin`): a
 * value reading more observations than that still gets them all. An observation that can't be
 * loaded is unavailable: its values fail.
 */
import type { ObservationSink } from "../../api.ts";

type Kept = { value: unknown; version: string | null };

/** A worker's observations in memory (see the top), keeping at most `limit` not pinned. */
export const createObservationStore = (limit: number) => {
  const observations = new Map<string, Kept>();
  const unavailable = new Set<string>();
  /** The observations each item (see protocol.ts's Target), by its id, pinned, and by how many
   * each is. */
  const pinsOf = new Map<number, Set<string>>();
  const pinned = new Map<string, number>();

  /** Forgets the least recently read observations not pinned, beyond the limit of them (those
   * pinned that aren't loaded yet don't count). */
  const evict = () => {
    let unpinned = 0;
    for (const key of observations.keys()) if (!pinned.has(key)) unpinned++;
    for (const key of observations.keys()) {
      if (unpinned <= limit) return;
      if (pinned.has(key)) continue;
      observations.delete(key);
      unpinned--;
    }
  };

  return {
    /** An observation in memory (now the most recently read). */
    get: (key: string): Kept | undefined => {
      const found = observations.get(key);
      if (found !== undefined) {
        observations.delete(key);
        observations.set(key, found);
      }
      return found;
    },
    /** Forgets an observation (e.g. a row's newest, loaded again since in another version). */
    delete: (key: string) => void observations.delete(key),
    isUnavailable: (key: string) => unavailable.has(key),
    /** Where a loader puts what it loaded. */
    sink: {
      loaded: (key, value, version) => {
        observations.delete(key);
        observations.set(key, { value, version });
        unavailable.delete(key);
        evict();
      },
      unavailable: (key) => void unavailable.add(key),
    } satisfies ObservationSink,
    /** Keeps observations in memory whatever the limit, until the item asking for them is done
     * (`unpin`): it reads them once they have loaded. */
    pin: (item: number, keys: Iterable<string>) => {
      let mine = pinsOf.get(item);
      if (mine === undefined) pinsOf.set(item, (mine = new Set()));
      for (const key of keys) {
        if (mine.has(key)) continue;
        mine.add(key);
        pinned.set(key, (pinned.get(key) ?? 0) + 1);
      }
    },
    unpin: (item: number) => {
      for (const key of pinsOf.get(item) ?? []) {
        const others = pinned.get(key)! - 1;
        if (others === 0) pinned.delete(key);
        else pinned.set(key, others);
      }
      pinsOf.delete(item);
      evict();
    },
  };
};

export type ObservationStore = ReturnType<typeof createObservationStore>;
