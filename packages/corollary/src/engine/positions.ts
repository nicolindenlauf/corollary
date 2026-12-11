/**
 * Where an item's slots are on screen (a table's columns, left to right; a widget's entries,
 * top to bottom): two chains, the shown one from START and the hidden one from HIDDEN. Each
 * slot is after exactly one slot or start (its `position` setting, see settings.ts), and
 * exactly one slot is after each, but the last of each chain. At first each is after the one
 * before it in its item's definition, the first after START. An item's slot kept first (`first`:
 * a table's labelling column, see TableDef.labels; a widget has none) doesn't move, and nothing
 * moves before it. A view preference only: hidden columns still filter and count in
 * calculations.
 */

/** The start of the shown slots, and of the hidden ones: a slot after one is the first
 * there. */
export const START = ":start";
export const HIDDEN = ":hidden";

/** The slots shown, in order, and those hidden, in their order. */
export type Arranged = { shown: string[]; hidden: string[] };

/** What a slot of `original` (the item's slots in their order, see slotOrder) is after at
 * first: the one before it, or START. */
export const originalPosition = (original: string[], id: string) =>
  original[original.indexOf(id) - 1] ?? START;

/** The slots as their positions chain them. One after a slot that no longer exists, after
 * itself, or in a loop (the item having changed), is at its original place; several after the
 * same one follow it in the item's order. */
export const arrange = (
  original: string[],
  first: string | null,
  positions: Record<string, string>,
): Arranged => {
  const known = new Set([START, HIDDEN, ...original]);
  const placeOf = (id: string) => {
    const place = positions[id];
    return id !== first && place !== undefined && place !== id && known.has(place)
      ? place
      : originalPosition(original, id);
  };
  const lay = (place: (id: string) => string): Arranged => {
    const next = new Map<string, string[]>();
    for (const id of original) {
      const at = place(id);
      next.set(at, [...(next.get(at) ?? []), id]);
    }
    const chain = (from: string): string[] =>
      (next.get(from) ?? []).flatMap((id) => [id, ...chain(id)]);
    return { shown: chain(START), hidden: chain(HIDDEN) };
  };
  const placed = lay(placeOf);
  const reached = new Set([...placed.shown, ...placed.hidden]);
  if (reached.size === original.length) return placed;
  return lay((id) => (reached.has(id) ? placeOf(id) : originalPosition(original, id)));
};

/** The positions that change from `positions` for the slots to be as `arranged` lists them:
 * each after the one before it in its chain, or its start. */
const changes = (
  positions: Record<string, string>,
  { shown, hidden }: Arranged,
): Record<string, string> => {
  const changed: Record<string, string> = {};
  for (const [start, ids] of [
    [START, shown],
    [HIDDEN, hidden],
  ] as const)
    ids.forEach((id, index) => {
      const place = index === 0 ? start : ids[index - 1];
      if (positions[id] !== place) changed[id] = place;
    });
  return changed;
};

/** Refuses a slot that isn't one of the item's. */
const refuseUnknown = (original: string[], slots: string[]) => {
  const unknown = slots.find((id) => !original.includes(id));
  if (unknown !== undefined) throw new Error(`Unknown slot ${unknown}`);
};

const without = ({ shown, hidden }: Arranged, slots: string[]): Arranged => ({
  shown: shown.filter((id) => !slots.includes(id)),
  hidden: hidden.filter((id) => !slots.includes(id)),
});

/** Moves `slots`, a run in the order given, after `after` (a slot, START or HIDDEN): the
 * positions that change. The slot kept first doesn't move, and a run moved after START goes
 * after it. */
export const moved = (
  original: string[],
  first: string | null,
  positions: Record<string, string>,
  slots: string[],
  after: string,
): Record<string, string> => {
  refuseUnknown(original, after === START || after === HIDDEN ? slots : [...slots, after]);
  const run = slots.filter((id) => id !== first && id !== after);
  const arranged = without(arrange(original, first, positions), run);
  const behind = after === START && first !== null ? first : after;
  const chain = behind === HIDDEN || arranged.hidden.includes(behind) ? "hidden" : "shown";
  const ids = arranged[chain];
  const at = behind === HIDDEN ? 0 : ids.indexOf(behind) + 1;
  return changes(positions, {
    ...arranged,
    [chain]: [...ids.slice(0, at), ...run, ...ids.slice(at)],
  });
};

/** Moves a slot back to its place in the definition: after the slot before it there, or
 * where that one is hidden, after that one's, and so on (after the slot kept first where none
 * is shown); a hidden one shows again. The positions that change. */
export const restored = (
  original: string[],
  first: string | null,
  positions: Record<string, string>,
  slot: string,
): Record<string, string> => {
  refuseUnknown(original, [slot]);
  const arranged = without(arrange(original, first, positions), [slot]);
  const { shown } = arranged;
  const before = original.slice(0, original.indexOf(slot)).findLast((id) => shown.includes(id));
  const at = before === undefined ? 0 : shown.indexOf(before) + 1;
  return changes(positions, {
    ...arranged,
    shown: [...shown.slice(0, at), slot, ...shown.slice(at)],
  });
};
