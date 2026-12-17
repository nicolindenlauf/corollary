/**
 * Dice thrown of a seed: the same seed and die throw the same (mulberry32). The dice sheet's
 * rules hold it as a value (see dice.ts), so the arrows show what throws.
 */

/** The sum of `count` throws of a die of `sides`, drawn of a run's seed and the die's name. */
export const roll = (seed: number, salt: string, sides: number, count: number): number => {
  let state = seed;
  for (const char of salt) state = Math.imul(state ^ char.charCodeAt(0), 2654435761);
  let sum = 0;
  for (let thrown = 0; thrown < count; thrown++) {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    sum += 1 + Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * sides);
  }
  return sum;
};
