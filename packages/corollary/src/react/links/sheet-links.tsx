/** The provider of a sheet's links (see context.ts), drawing the shown targets' arrows: laid
 * out where they are on the screen (see measure.ts), drawn by the app's template (see
 * SheetLinksProps.arrows). */
import type { Link, SheetHandle, SheetLinksProps, Target } from "../../api.ts";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { type Chosen, type SheetGraph, slotKey } from "../../engine/graph.ts";
import { chosenOf, graphOf } from "../../handles/sheet.ts";
import { useHandle } from "../use-handle.ts";
import { flexRender } from "../flex-render.ts";
import { itemOf, keyOf, LinksContext, type LinksState, slotKeyOf } from "./context.ts";
import { useLinkGeometry } from "./measure.ts";

const NONE: string[] = [];
const NO_TARGETS: Target[] = [];

/** How a page's items show their slots: the slots they leave out (see TableState.leftOut,
 * WidgetState.leftOut), by key, and the items not drawing their links (see TableState.links,
 * WidgetState.links), by key (see itemOf); told again as they change. */
const useItemsShown = (
  graph: SheetGraph,
  sheet: SheetHandle,
): { leftOut: ReadonlySet<string>; unlinked: ReadonlySet<string> } => {
  const items = useMemo(
    () => [
      ...graph.spec.tables.map(({ id }) => ({
        item: itemOf({ in: "table", item: id }),
        handle: sheet.table(id),
        keyOf: (column: string) => slotKey({ table: id, column }),
      })),
      ...graph.spec.widgets.map(({ id }) => ({
        item: itemOf({ in: "widget", item: id }),
        handle: sheet.widget(id),
        keyOf: (entry: string) => slotKey({ widget: id, entry }),
      })),
    ],
    [graph, sheet],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = items.map(({ handle }) => handle.on("slots", listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [items],
  );
  const leftOut = useSyncExternalStore(subscribe, () =>
    items.flatMap(({ handle, keyOf }) => handle.get().leftOut.map(keyOf)).join(" "),
  );
  const unlinked = useSyncExternalStore(subscribe, () =>
    items.flatMap(({ item, handle }) => (handle.get().links ? [] : [item])).join(" "),
  );
  return useMemo(
    () => ({ leftOut: setOf(leftOut), unlinked: setOf(unlinked) }),
    [leftOut, unlinked],
  );
};

const setOf = (keys: string) => new Set(keys === "" ? NONE : keys.split(" "));

/** Whether a target is in a sheet (by its graph): one of the sheet drawn before may not be. */
const isIn = (graph: SheetGraph, target: Target): boolean => {
  const slot = slotKeyOf(target);
  if (slot !== null) return graph.hasSlot(slot);
  const items = target.in === "table" ? graph.spec.tables : graph.spec.widgets;
  return items.some(({ id }) => id === target.item);
};

/** The slots a target stands for, by key: a slot's its own, an item's
 * all of its but those left out (`leftOut`, looked through as any other's). */
const targetSlots = (graph: SheetGraph, target: Target, leftOut: ReadonlySet<string>): string[] => {
  const slot = slotKeyOf(target);
  if (slot !== null) return [slot];
  const { item } = target;
  return (
    target.in === "table"
      ? graph.tableSpec(item).columns.map((column) => slotKey({ table: item, column: column.id }))
      : graph.widgetSpec(item).entries.map((entry) => slotKey({ widget: item, entry: entry.id }))
  ).filter((key) => !leftOut.has(key));
};

/** A slot's target, by its key. */
const targetOf = (graph: SheetGraph, key: string): Target => {
  const place = graph.slotOf(key);
  return "table" in place
    ? { in: "table", item: place.table, column: place.column }
    : { in: "widget", item: place.widget, entry: place.entry };
};

/** A target shown's links (see Link), `depth` deep each way: from the slots its own read, and to
 * those reading them; then from the slots those read, and to those reading those; … each slot
 * reached once, at its nearest; none between two of its own (an item's). Of a family of widgets,
 * the ones chosen now (`chosen`), and what chooses them. */
const linksOf = (
  graph: SheetGraph,
  shown: Target,
  depth: SheetLinksProps["depth"],
  averaged: ReadonlySet<string>,
  leftOut: ReadonlySet<string>,
  chosen: Chosen,
): Link[] => {
  const own = new Set(targetSlots(graph, shown, leftOut));
  const reached = new Set(own);
  // The slots a level reached, each way: what they read, and what reads them, are the next's.
  let [upstream, downstream] = [[...own], [...own]];
  const links: Link[] = [];
  const reach = (slot: string) => {
    const first = !reached.has(slot);
    reached.add(slot);
    return first;
  };
  for (let level = 1; upstream.length + downstream.length > 0; level++) {
    const [ups, downs]: string[][] = [[], []];
    const [reads, readBy] = [level <= depth.dependencies, level <= depth.dependants];
    // A slot's links in and out together (the routing bundles them in the order found).
    for (const slot of new Set([...upstream, ...downstream])) {
      if (reads && upstream.includes(slot)) {
        for (const dep of graph.shownDepsOf(slot, averaged, leftOut, chosen)) {
          if (own.has(dep.from)) continue;
          links.push({
            from: targetOf(graph, dep.from),
            to: targetOf(graph, slot),
            overTime: dep.overTime,
            incoming: true,
            depth: level,
          });
          if (reach(dep.from)) ups.push(dep.from);
        }
      }
      if (readBy && downstream.includes(slot)) {
        for (const dependant of graph.shownDependantsOf(slot, averaged, leftOut, chosen)) {
          if (own.has(dependant.to)) continue;
          links.push({
            from: targetOf(graph, slot),
            to: targetOf(graph, dependant.to),
            overTime: dependant.overTime,
            incoming: false,
            depth: level,
          });
          if (reach(dependant.to)) downs.push(dependant.to);
        }
      }
    }
    [upstream, downstream] = [ups, downs];
  }
  return links;
};

/** Targets but `target`. */
const without = (targets: Target[], target: Target) =>
  targets.filter((of) => keyOf(of) !== keyOf(target));

export const SheetLinks = ({ sheet, children, ...config }: SheetLinksProps) => {
  const { anchors, shownBy, told, depth } = config;
  // The targets under the pointer, outermost first: the innermost is the one hovered. The one
  // focused. Those kept, in the order they were.
  const [under, setUnder] = useState(NO_TARGETS);
  const [focused, setFocused] = useState<Target | null>(null);
  const [kept, setKept] = useState(NO_TARGETS);
  const { hover, focus, keep: keeps } = shownBy;
  const enter = useCallback(
    (target: Target, by: "hover" | "focus") => {
      if (by === "hover" && hover) setUnder((now) => [...without(now, target), target]);
      if (by === "focus" && focus) setFocused(target);
    },
    [hover, focus],
  );
  const leave = useCallback((target: Target, by: "hover" | "focus") => {
    if (by === "hover") setUnder((now) => without(now, target));
    else setFocused((now) => (now !== null && keyOf(now) === keyOf(target) ? null : now));
  }, []);
  const keep = useCallback(
    (target: Target) =>
      setKept((now) =>
        now.some((of) => keyOf(of) === keyOf(target))
          ? without(now, target)
          : keeps === "several"
            ? [...now, target]
            : [target],
      ),
    [keeps],
  );
  const hovered = under.at(-1) ?? null;
  const graph = graphOf(sheet);
  // Those kept, then the one focused, then the one hovered: each once, those this sheet has (one
  // opened anew may lack what is kept, or still under the pointer).
  const shown = useMemo(
    () =>
      [...kept, focused, hovered].filter(
        (target, i, all): target is Target =>
          target !== null &&
          isIn(graph, target) &&
          all.findIndex((of) => of !== null && keyOf(of) === keyOf(target)) === i,
      ),
    [graph, kept, focused, hovered],
  );
  const { leftOut, unlinked } = useItemsShown(graph, sheet);
  const averaged = useHandle(sheet, (state) => state.averaged);
  const choices = chosenOf(sheet);
  const chosen = useSyncExternalStore(choices.subscribe, choices.get);

  const [value, edges] = useMemo((): [LinksState, Link[]] => {
    // Each link once: as the first target shown that has it has it.
    const drawn = new Set<string>();
    const edges = shown
      .flatMap((target) => linksOf(graph, target, depth, averaged, leftOut, chosen))
      .filter(({ from, to }) => {
        const key = `${keyOf(from)}>${keyOf(to)}`;
        if (drawn.has(key) || [from, to].some((end) => unlinked.has(itemOf(end)))) return false;
        drawn.add(key);
        return true;
      });
    const now = { shown, links: edges };
    return [{ now, kept: new Set(kept.map(keyOf)), enter, leave, keep, told, anchors }, edges];
  }, [
    graph,
    shown,
    kept,
    enter,
    leave,
    keep,
    averaged,
    leftOut,
    unlinked,
    chosen,
    told,
    anchors,
    depth,
  ]);

  const geometry = useLinkGeometry(edges, config);

  return (
    <LinksContext.Provider value={value}>
      {children}
      {flexRender(config.arrows, { ...geometry, look: config.look, chip: config.chip.draw })}
    </LinksContext.Provider>
  );
};
