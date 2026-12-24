/**
 * A worker's trace store: the values it has calculated, recorded under their keys (see
 * value-keys.ts), a page's apart from another's (their tables' ids may be the same), in its
 * memory only. In the terms of Mokhov, Mitchell & Peyton Jones (Build Systems à la Carte, ICFP
 * 2018), a key is a deep constructive trace (§4.2.4), so this is the store of such traces with
 * their values (§4.2.3: recordCT, constructCT): a value whose key is here is taken as it is,
 * calculated by no one again. It outlives a session (see SessionData): after a setting changes
 * (a new session), what that change didn't touch keeps its key, and is found here.
 *
 * Its size is bounded (§6.4, "Eviction"): the least recently used go first past
 * WorkerConfig.valueMemory, large ones (e.g. a series' entry filtered, see KindFacts.large) past
 * largeValueMemory. Evicting is safe: a value is calculated again from its inputs where it is
 * read again (its formula is deterministic, see value-keys.ts). Nothing is kept in the browser
 * from one visit to the next: measured, calculating it again was as fast as reading it back.
 *
 * References (see README.md, "References"): Mokhov, Mitchell & Peyton Jones, Build Systems à la
 * Carte, ICFP 2018.
 */
import type { WorkerConfig } from "../../api.ts";
import { hash } from "../../engine/value-keys.ts";

/** An LRU map of at most `limit` entries. */
const lru = (limit: number) => {
  const entries = new Map<string, unknown>();
  return {
    has: (key: string) => entries.has(key),
    get: (key: string) => {
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set: (key: string, value: unknown) => {
      entries.delete(key);
      entries.set(key, value);
      if (entries.size > limit) entries.delete(entries.keys().next().value!);
    },
  };
};

export type TraceStore = {
  /** The value recorded under a key, if any (constructCT). */
  construct: (key: string) => { value: unknown } | undefined;
  /** Records a value under its key (recordCT): `large` for a large one (see KindFacts.large). */
  record: (key: string, value: unknown, large: boolean) => void;
};

/** The trace stores of a worker's sheets, each by its key (see sheetKey): together as large as
 * `config` says, whichever sheets the values are of (one opened anew with other params is
 * another sheet, however often). */
export const createTraceStores = (
  config: Pick<WorkerConfig, "valueMemory" | "largeValueMemory">,
) => {
  const plain = lru(config.valueMemory);
  const large = lru(config.largeValueMemory);
  return (sheet: string): TraceStore => {
    const own = hash(sheet);
    const keyOf = (key: string) => `${own}|${key}`;
    return {
      construct: (of) => {
        const key = keyOf(of);
        if (plain.has(key)) return { value: plain.get(key) };
        if (large.has(key)) return { value: large.get(key) };
        return undefined;
      },
      record: (key, value, isLarge) => (isLarge ? large : plain).set(keyOf(key), value),
    };
  };
};
