/**
 * A slot's values over observations averaged (a column's of a row, a widget's entry's, see the
 * evaluator's averaged), as its kind says (see KindFacts.average): numbers by their mean; a
 * breakdown part by part; a record field by field; a list item by item, its fields' roles
 * telling them apart and how each averages (see Field's role). A value with its detail
 * (see Detailed) averages its value; its detail is the newest observation's.
 */
import type { AverageWindow, Breakdown, Detailed, Field, Kind, ListCell, Part } from "../api.ts";
import type { SheetGraph } from "./graph.ts";
import { averageKind } from "./kinds.ts";
import { breakdownOf, listOf } from "./cells.ts";
import type { CalcSettings } from "./settings.ts";

/** Which of a slot's values: its own, or its average over its observations around the one
 * evaluated (see CalcSettings.average). */
export type How = "own" | "average";

/** Whether a slot (by its key, see slotKey) can be averaged over observations: its kind's
 * values average (see KindFacts.average), and they change from one observation to the next
 * (see SheetGraph.isDynamic). */
export const canAverage = (graph: SheetGraph, slot: string): boolean =>
  averageKind(graph.defOf(graph.slotOf(slot)).kind) !== null && graph.isDynamic(slot);

/** No average: a value of its own observation only. */
const NOT_AVERAGED: AverageWindow = { past: 0, future: 0 };

/** The observations a slot's value is averaged over around the one evaluated (see
 * AverageWindow): none (0 and 0) where it isn't, or can't be. */
export const averageOf = (graph: SheetGraph, settings: CalcSettings, slot: string): AverageWindow =>
  canAverage(graph, slot) ? (settings.average[slot] ?? NOT_AVERAGED) : NOT_AVERAGED;

/** Whether a slot's value is averaged (see averageOf): over any other observation than its
 * own. */
export const isAveraged = (graph: SheetGraph, settings: CalcSettings, slot: string): boolean => {
  const { past, future } = averageOf(graph, settings, slot);
  return past > 0 || future > 0;
};

/** Which of a slot's values calculations read: its average where it is averaged and that is
 * used in calculations (see CalcSettings.averageCalc), else its own. The page and the workers
 * read them by it alike. */
export const calcVariant = (graph: SheetGraph, settings: CalcSettings, slot: string): How =>
  isAveraged(graph, settings, slot) && settings.averageCalc[slot] ? "average" : "own";

/** Which of a slot's values the page shows (at every observation, its history too): its
 * average where it is averaged. */
export const shownVariant = (graph: SheetGraph, settings: CalcSettings, slot: string): How =>
  isAveraged(graph, settings, slot) ? "average" : "own";

/** Which of a slot's values its item holds (a tree's, a widget's, see protocol.ts's Target):
 * its own, and its average where it is averaged (see shownVariant). */
export const variantsOf = (graph: SheetGraph, settings: CalcSettings, slot: string): How[] =>
  shownVariant(graph, settings, slot) === "average" ? ["own", "average"] : ["own"];

/** The slots averaged (shown or used in calculations), by key: what they read, they read over
 * time (see SheetGraph.shownDepsOf). */
export const averagedSlots = (graph: SheetGraph, settings: CalcSettings): Set<string> =>
  new Set(graph.slotKeys().filter((slot) => isAveraged(graph, settings, slot)));

/** What of a slot averaging its values reads. */
type AveragedSlot = {
  kind: Kind;
  partSummary?: "sum" | "largest";
  fields?: Field[];
  /** Whether its values come with a detail (see SlotDef.detail). */
  detail?: unknown;
};

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const mean = (numbers: number[]) =>
  numbers.length === 0 ? null : numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

/** A slot's values of observations (oldest first) averaged; null where none has one. */
export const averageValues = (slot: AveragedSlot, values: unknown[]): unknown => {
  if (values.every((value) => value === null || value === undefined)) return null;
  if (slot.detail === undefined) return averageByKind(slot, values);
  // A value with its detail: the values averaged, the detail the newest observation's.
  const newest = values.findLast((value) => value !== null && value !== undefined) as Detailed<
    unknown,
    unknown
  >;
  const averaged = averageByKind(
    slot,
    values.map((value) => (value as Detailed<unknown, unknown> | null)?.value ?? null),
  );
  return averaged === null ? null : { value: averaged, detail: newest.detail };
};

const averageByKind = (slot: AveragedSlot, values: unknown[]): unknown => {
  const how = averageKind(slot.kind);
  switch (how) {
    case "mean":
      // One without a number doesn't count.
      return mean(values.filter(isNumber));
    case "parts":
      return averagedParts(slot, values as (Breakdown | null)[]);
    case "fields":
      return averagedFields(values);
    case "items":
      // Its items averaged, its groups and totals worked out of them again (see ListCell).
      return listOf(
        slot.fields ?? [],
        averagedItems(
          slot,
          (values as (ListCell | null)[]).map(
            (value) => (value?.items ?? null) as Record<string, unknown>[] | null,
          ),
        ),
      );
    case null:
      throw new Error(`Values of kind ${slot.kind} don't average`);
  }
};

/** Breakdowns averaged part by part (a part split wherever it is there, split by split; else its
 * number): a part missing from an observation counts as none there, and one without any value as
 * none at all. */
const averagedParts = (slot: AveragedSlot, values: (Breakdown | null)[]): Breakdown => {
  const count = values.length;
  const each = (name: string) => values.map((value) => value?.parts[name]);
  const names = [...new Set(values.flatMap((value) => (value ? Object.keys(value.parts) : [])))];
  const parts: Partial<Record<string, Part>> = {};
  for (const name of names) {
    const all = each(name);
    if (all.some((part) => typeof part === "number")) {
      parts[name] =
        values.reduce<number>((sum, value) => sum + (value?.numbers[name] ?? 0), 0) / count;
      continue;
    }
    const keys = [
      ...new Set(
        all.flatMap((part) =>
          part === undefined || typeof part === "number" ? [] : Object.keys(part),
        ),
      ),
    ];
    parts[name] = Object.fromEntries(
      keys.map((key) => [
        key,
        all.reduce<number>(
          (sum, part) =>
            sum + (part !== undefined && typeof part !== "number" ? (part[key] ?? 0) : 0),
          0,
        ) / count,
      ]),
    );
  }
  return breakdownOf(slot.partSummary, parts);
};

/** Records averaged field by field (a record within one field by field too): a number by its
 * mean over the observations having it (one missing doesn't count), anything else as the newest
 * observation has it. */
const averagedFields = (values: unknown[]): unknown => {
  const present = values.filter((value) => value !== null && value !== undefined);
  const newest = present.at(-1);
  if (newest === undefined) return null;
  if (typeof newest === "number") return mean(present.filter(isNumber));
  if (typeof newest !== "object" || Array.isArray(newest)) return newest;
  const keys = [...new Set(present.flatMap((value) => Object.keys(value as object)))];
  return Object.fromEntries(
    keys.map((key) => [
      key,
      averagedFields(present.map((value) => (value as Record<string, unknown>)[key])),
    ]),
  );
};

/** Lists averaged item by item: alike items (the same values of the fields telling them apart,
 * see Field's role) average together, their summed fields over every observation (one
 * without the item has none of it), their ratios worked out again from those, their other
 * numbers over the observations having them; in the newest observation's order. */
const averagedItems = (slot: AveragedSlot, values: (Record<string, unknown>[] | null)[]) => {
  const fields = slot.fields ?? [];
  const keys = fields.filter((field) => field.role === "key" || field.role === "groups");
  if (keys.length === 0) throw new Error("A list's fields tell its items apart to average them");
  const byId = new Map(fields.map((field) => [field.id, field]));
  const alike = new Map<string, Record<string, unknown>[]>();
  for (const list of [...values].reverse())
    for (const item of list ?? []) {
      const key = JSON.stringify(keys.map((field) => item[field.id] ?? null));
      alike.set(key, [...(alike.get(key) ?? []), item]);
    }
  return [...alike.values()].map((items) => {
    const averaged: Record<string, unknown> = { ...items[0] };
    for (const name of new Set(items.flatMap((item) => Object.keys(item)))) {
      const role = byId.get(name)?.role;
      // Also one the newest has none of.
      const had = items
        .map((item) => item[name])
        .filter((value) => value !== null && value !== undefined);
      if (had.length === 0 || had.some((value) => typeof value !== "number")) continue;
      if (role === "key" || role === "groups" || role === "ratio") continue;
      const numbers = had.filter(isNumber);
      averaged[name] =
        role === "summed"
          ? numbers.reduce((sum, number) => sum + number, 0) / values.length
          : mean(numbers);
    }
    for (const field of fields) {
      if (field.role !== "ratio") continue;
      if (!field.ratio) throw new Error(`The ratio field ${field.id} names no fields`);
      const [of, per] = field.ratio.map((id) => averaged[id]);
      // None of none, or where either is none.
      averaged[field.id] =
        typeof of === "number" && typeof per === "number" && per !== 0 ? of / per : null;
    }
    return averaged;
  });
};
