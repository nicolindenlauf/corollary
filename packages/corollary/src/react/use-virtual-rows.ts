/**
 * The engine's React entry: a table's rows near the screen, as TanStack Virtual (by the
 * window's scroll) gives them; the others stand in as space of their height, so the page
 * scrolls as if they were all there. Drawing all of a long table (hundreds of rows, thousands of
 * cells) made every change of its rows slow. Tells the table what is on screen (see
 * TableHandle.showing): its values are calculated from there on.
 */
import type { TableHandle, VirtualRows, VirtualRowsOptions } from "../api.ts";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useHandle } from "./use-handle.ts";

/** Where an element starts on the page (from its top), following what moves it. */
const usePageOffset = (
  element: RefObject<HTMLElement | null>,
  movedBy: VirtualRowsOptions["movedBy"],
) => {
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const target = element.current;
    if (!target) return;
    const measure = () => {
      const top = target.getBoundingClientRect().top + window.scrollY;
      setOffset((current) => (Math.abs(current - top) < 1 ? current : top));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(movedBy(target) ?? document.documentElement);
    return () => observer.disconnect();
  }, [element, movedBy]);
  return offset;
};

/** A table's rows near the screen, as TanStack Virtual (by the window's scroll) gives them, the
 * others standing in as space of their height (see VirtualRows). Tells the table what is on
 * screen (see TableHandle.showing). */
export const useVirtualRows = (handle: TableHandle, options: VirtualRowsOptions): VirtualRows => {
  // TanStack Virtual changes its virtualizer in place, which the React compiler can't see.
  "use no memo";
  const { rows } = useHandle(handle);
  const body = useRef<HTMLTableSectionElement>(null);
  const scrollMargin = usePageOffset(body, options.movedBy);
  // oxlint-disable-next-line react/incompatible-library -- not memoized: see "use no memo"
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => options.estimate,
    overscan: options.overscan,
    scrollMargin,
    getItemKey: (index) => rows[index].key,
  });
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items.at(-1)?.index ?? -1;
  useEffect(() => handle.showing(first, last), [handle, first, last]);
  return {
    body,
    rows: items.map((item) => ({ row: rows[item.index], index: item.index })),
    before: items.length > 0 ? items[0].start - scrollMargin : 0,
    after:
      items.length > 0
        ? virtualizer.getTotalSize() - (items[items.length - 1].end - scrollMargin)
        : 0,
    measure: virtualizer.measureElement,
  };
};
