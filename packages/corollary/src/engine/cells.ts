/**
 * The cells the engine holds of a structured value: a breakdown's of its parts, a list's of its
 * items.
 */
import type { Breakdown, Field, ListCell, Part } from "../api.ts";

/** A breakdown's cell (see Breakdown) of its parts: their numbers, and their summary (`sum`,
 * or the `largest`, see SlotDef.partSummary); for the app, to draw one that is no slot's
 * value. */
export const breakdownOf = (
  summary: "sum" | "largest" | undefined,
  parts: Partial<Record<string, Part>>,
): Breakdown => {
  const added = (numbers: (number | undefined)[]) =>
    numbers.reduce<number>((sum, number) => (number === undefined ? sum : sum + number), 0);
  const numbers = Object.fromEntries(
    Object.entries(parts).flatMap(([name, part]) =>
      part === undefined
        ? []
        : [[name, typeof part === "number" ? part : added(Object.values(part))]],
    ),
  ) as Record<string, number>;
  const all = Object.values(numbers);
  return {
    parts,
    numbers,
    summary: summary === "largest" ? (all.length > 0 ? Math.max(...all) : null) : added(all),
  };
};

/** A list's cell (see ListCell) of its items, by its fields. */
export const listOf = (fields: Field[], items: unknown[]): ListCell => {
  const summed = fields.filter((field) => field.role === "summed");
  const grouping = fields.find((field) => field.role === "groups");
  const totalsOf = (of: unknown[]) =>
    Object.fromEntries(
      summed.map((field) => [
        field.id,
        of.reduce<number>((sum, item) => {
          const value = field.read(item as never);
          return sum + (typeof value === "number" && Number.isFinite(value) ? value : 0);
        }, 0),
      ]),
    );
  // By their name as written (told apart by its JSON).
  const groups = new Map<string, { name: unknown; items: unknown[] }>();
  for (const item of items) {
    const name = grouping ? (grouping.read(item as never) ?? null) : null;
    const id = JSON.stringify(name);
    const group = groups.get(id) ?? { name, items: [] };
    group.items.push(item);
    groups.set(id, group);
  }
  return {
    items,
    groups: [...groups.values()].map(({ name, items: of }) => ({
      name,
      items: of,
      totals: totalsOf(of),
    })),
    totals: totalsOf(items),
  };
};
