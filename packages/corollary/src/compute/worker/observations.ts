/**
 * The series' observations in a calculation worker's memory, by key (see SeriesObservation):
 * what series columns read, loaded by the app's loader (see SeriesLoader) as values ask for
 * them. The least recently read go first once there are more than
 * WorkerConfig.observationMemory, but those a calculation not done yet asked for (`pin`): a
 * value reading more observations than that still gets them all. An observation that can't be
 * loaded is unavailable: its values fail. What a series' newest was while it was that (loaded, or
 * unavailable, in a version, see WantedObservation) isn't what it is in another version, nor once
 * a newer one has come: it is loaded again.
 */
import type { ObservationSink, WantedObservation } from "../../api.ts";

/** An observation in memory: its value and version as loaded, and the version it was asked for
 * in, as its series' newest (null: as an earlier one, which stays as it is). */
type Kept = { value: unknown; version: string | null; asked: string | null };

/** A worker's observations in memory (see the top), keeping at most `limit` not pinned. */
export const createObservationStore = (limit: number) => {
  const observations = new Map<string, Kept>();
  /** The version each series' newest was last asked for in (until it is asked for as an earlier
   * one), and the version each observation unavailable is so in. */
  const asked = new Map<string, string>();
  const unavailable = new Map<string, string | null>();
  /** Whether what is known of an observation, asked for in `version`, is what is `wanted`: a
   * series' newest as it is known, an earlier one only as asked for as that. */
  const holds = (version: string | null, wanted: WantedObservation) =>
    version === null || (wanted.version ?? null) !== null;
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
    /** An observation in memory (now the most recently read), as it is wanted. */
    get: (wanted: WantedObservation): Kept | undefined => {
      const found = observations.get(wanted.key);
      if (found === undefined || !holds(found.asked, wanted)) return undefined;
      observations.delete(wanted.key);
      observations.set(wanted.key, found);
      return found;
    },
    /** Forgets a series' newest observation where it is known in another version than it has. */
    outdate: (key: string, version: string | null) => {
      const found = observations.get(key);
      if (found !== undefined && found.version !== version) observations.delete(key);
      if (unavailable.has(key) && unavailable.get(key) !== version) unavailable.delete(key);
    },
    isUnavailable: (wanted: WantedObservation) => {
      const version = unavailable.get(wanted.key);
      return version !== undefined && holds(version, wanted);
    },
    /** Where a loader puts what it loaded. */
    sink: {
      loaded: (key, value, version) => {
        observations.delete(key);
        observations.set(key, { value, version, asked: asked.get(key) ?? null });
        unavailable.delete(key);
        evict();
      },
      unavailable: (key) => void unavailable.set(key, asked.get(key) ?? null),
    } satisfies ObservationSink,
    /** Keeps observations asked for in memory whatever the limit, until the item asking for them
     * is done (`unpin`): it reads them once they have loaded. */
    pin: (item: number, wanted: Iterable<WantedObservation>) => {
      let mine = pinsOf.get(item);
      if (mine === undefined) pinsOf.set(item, (mine = new Set()));
      for (const { key, version } of wanted) {
        if (version === undefined || version === null) asked.delete(key);
        else asked.set(key, version);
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
