/**
 * Where the links' ends are on the screen (see LinkEnd), measured, and the links laid out of
 * them (see linkGeometry), again as the page scrolls, the window is resized or what moves their
 * ends changes its size while there are links to draw.
 */
import type { Link, LinkEnd, LinkGeometry, SheetLinksProps, Target } from "../../api.ts";
import { useEffect, useLayoutEffect, useState } from "react";
import { itemOf, keyOf } from "./context.ts";
import { linkGeometry } from "./paths.ts";

/** The elements `selector` finds that show (not e.g. in a closed box). */
const shownAll = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (element) => element.getClientRects().length > 0,
  );

/** Where a target is on screen, and where links meet it there (see SheetLinksProps.anchors): its
 * own element, as its anchors say; or else one holding it out of sight (e.g. an item's hidden
 * box, see useLinkHolds), or else its item's header, as its item's say. */
const shownAt = (target: Target, anchors: SheetLinksProps["anchors"]) => {
  const key = CSS.escape(keyOf(target));
  const own = shownAll(`[data-link="${key}"]`)[0];
  if (own) return { element: own, anchors: anchors(target) };
  const holder =
    shownAll("[data-link-holds]").find((element) =>
      (JSON.parse(element.dataset.linkHolds!) as string[]).includes(keyOf(target)),
    ) ?? shownAll(`[data-link="${CSS.escape(itemOf(target))}"]`)[0];
  const item: Target =
    target.in === "table"
      ? { in: "table", item: target.item }
      : { in: "widget", item: target.item };
  return holder ? { element: holder, anchors: anchors(item) } : null;
};

/** Where an element shows: one in an area that scrolls (e.g. a widget's body, see
 * useLinkScrollArea) the part of it in the area's sight, or, scrolled out of it, a sliver at the
 * area's edge it is beyond (its arrow meeting it there, on its side); anything else as it is. */
const shownRect = (element: HTMLElement): LinkEnd["rect"] => {
  const rect = element.getBoundingClientRect();
  const body = element.closest<HTMLElement>("[data-link-scroll]");
  if (!body) return rect;
  const view = body.getBoundingClientRect();
  const top = Math.min(Math.max(rect.top, view.top), view.bottom);
  const bottom = Math.max(Math.min(rect.bottom, view.bottom), view.top);
  return {
    left: rect.left,
    right: rect.right,
    width: rect.width,
    top,
    bottom,
    height: bottom - top,
  };
};

/** Where an element stands among its neighbours (see LinkEnd): the slots of its item shown and
 * met the same way (see LinkAnchors; e.g. a table's column titles, a widget's entries, nested in
 * sections too), in order; an item's header, or what holds slots out of sight, in a lane of its
 * own. */
const laneOf = (element: HTMLElement): LinkEnd["lane"] => {
  const { link, linkItem, linkAnchors, linkHolds } = element.dataset;
  if (linkItem === undefined || link === linkItem) {
    return { id: `alone:${link ?? `holds:${linkHolds}`}`, index: 0 };
  }
  const neighbours = shownAll(
    `[data-link-item="${CSS.escape(linkItem)}"][data-link-anchors="${CSS.escape(linkAnchors!)}"]`,
  ).filter((neighbour) => neighbour.dataset.link !== linkItem);
  return { id: `${linkItem}|${linkAnchors}`, index: neighbours.indexOf(element) };
};

/** What moves the links' ends about the page as it grows or shrinks: each end's element, those it
 * is in, and those beside any of these (in an area that scrolls, what grows above an end leaves the
 * area as large as it was). */
const movedBy = (links: Link[], anchors: SheetLinksProps["anchors"]) => {
  const within = new Set<Element>();
  for (const { from, to } of links)
    for (const end of [from, to]) {
      let up = shownAt(end, anchors)?.element.parentElement;
      for (; up && !within.has(up); up = up.parentElement) within.add(up);
    }
  return new Set([...within].flatMap((area) => [area, ...area.children]));
};

const NONE: LinkGeometry = { lines: [], strokes: [], chips: [], dots: [] };

/** The links laid out where their ends are on the screen now (see linkGeometry), measured again
 * as the page scrolls, the window is resized or what moves their ends changes its size (see
 * movedBy) while there are any. */
export const useLinkGeometry = (
  links: Link[],
  {
    look,
    chip,
    anchors,
    routing,
    insets,
  }: Pick<SheetLinksProps, "look" | "chip" | "anchors" | "routing" | "insets">,
): LinkGeometry => {
  const [geometry, setGeometry] = useState(NONE);
  const [tick, setTick] = useState(0);
  const active = links.length > 0;

  // Follow what moves them while there are links.
  useEffect(() => {
    if (!active) return;
    // Once a frame at most, however often the page scrolls.
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTick((n) => n + 1));
    };
    window.addEventListener("scroll", redraw, true);
    window.addEventListener("resize", redraw);
    const resized = new ResizeObserver(redraw);
    for (const element of movedBy(links, anchors)) resized.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", redraw, true);
      window.removeEventListener("resize", redraw);
      resized.disconnect();
    };
  }, [active, links, anchors]);

  useLayoutEffect(() => {
    // Each element's lane once a measuring: finding its neighbours queries the page.
    const lanes = new Map<HTMLElement, LinkEnd["lane"]>();
    const endOf = (target: Target): LinkEnd | null => {
      const at = shownAt(target, anchors);
      if (!at) return null;
      let lane = lanes.get(at.element);
      if (lane === undefined) {
        lane = laneOf(at.element);
        lanes.set(at.element, lane);
      }
      return { rect: shownRect(at.element), anchors: at.anchors, lane };
    };
    setGeometry(
      linkGeometry({
        links,
        endOf,
        screen: { width: window.innerWidth, height: window.innerHeight, insets: insets() },
        head: look.head,
        chip,
        routing,
      }),
    );
  }, [links, tick, look.head, chip, anchors, routing, insets]);

  return geometry;
};
