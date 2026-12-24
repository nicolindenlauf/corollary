/**
 * The engine's React entry: showing where values come from. Hovering a target (a slot or an
 * item's header, see Target), focusing it or keeping it, as the app says (see
 * SheetLinksProps.shownBy), draws arrows from the slots it is calculated from, and to the slots
 * calculated from it (see LinkArrows); it is told shown, and the targets at their other ends
 * related. Links look through the slots auto-hiding leaves out (see TableState.leftOut,
 * WidgetState.leftOut), and are read over time where an average lies on the way.
 *
 * The app places `SheetLinks` around a sheet's page once, and says how the arrows are drawn
 * (see SheetLinksProps).
 */
import type { LinksNow, SheetLinksProps, Target } from "../../api.ts";
import { createContext, type FocusEvent, useContext, useEffect } from "react";
import { slotKey } from "../../engine/graph.ts";

/** A target's slot's key (see slotKey); none for an item. */
export const slotKeyOf = (target: Target): string | null =>
  target.in === "table"
    ? target.column === undefined
      ? null
      : slotKey({ table: target.item, column: target.column })
    : target.entry === undefined
      ? null
      : slotKey({ widget: target.item, entry: target.entry });

/** A target's item's key: its header's. */
export const itemOf = (target: Target) => `${target.in}:${target.item}`;

/** A target's key, as its element is marked: its slot's, or its item's. */
export const keyOf = (target: Target) => slotKeyOf(target) ?? itemOf(target);

/** What a target is entered and left by: the pointer, or the keyboard's focus. */
type Way = "hover" | "focus";

export type LinksState = {
  /** The targets whose links are shown (see SheetLinksProps.shownBy), and their links. */
  now: LinksNow;
  /** The targets kept, by key. */
  kept: ReadonlySet<string>;
  /** That a target is entered, or left, one way. */
  enter: (target: Target, by: Way) => void;
  leave: (target: Target, by: Way) => void;
  /** Keeps a target's links shown, or lets them go where they are kept. */
  keep: (target: Target) => void;
  /** What targets are told (see SheetLinksProps.told). */
  told: SheetLinksProps["told"];
  /** Where links meet a target's element (see SheetLinksProps.anchors). */
  anchors: SheetLinksProps["anchors"];
};

const NOTHING = { shown: false, related: null };

/** Outside SheetLinks: nothing shown, no links. */
export const LinksContext = createContext<LinksState>({
  now: { shown: [], links: [] },
  kept: new Set(),
  enter: () => {},
  leave: () => {},
  keep: () => {},
  told: { target: () => NOTHING, holder: () => NOTHING },
  anchors: () => ({ inputs: [], outputs: [] }),
});

/** Whether a focus event is the target's element's own: of it, or of one in it that is in no
 * target inside it (the innermost target takes the focus). */
const isOwn = (event: FocusEvent<HTMLElement>) =>
  (event.target as Element).closest("[data-link]") === event.currentTarget;

/** Marks an element as a target (see Target): props to spread onto it (hovering it, or focusing
 * it from the keyboard, shows its links, as SheetLinksProps.shownBy says; one inside another
 * takes over), what it is told (whether it is shown, whether it is linked to one shown: see
 * SheetLinksProps.told), whether it is kept, and `keep`, keeping its links shown or letting them
 * go, for the app to call (e.g. on a click). Under SheetLinks. */
export const useLinkTarget = (target: Target) => {
  const links = useContext(LinksContext);
  const key = keyOf(target);
  // An element taken out under the pointer gets no mouseleave (nor one taken out with the focus a
  // blur): the target leaves as it goes, or its links would stay shown until it came back. Unless
  // another element of the same target is still there, hovered or holding the focus.
  const { leave } = links;
  useEffect(
    () => () => {
      const still = [...document.querySelectorAll(`[data-link="${CSS.escape(key)}"]`)];
      if (!still.some((element) => element.matches(":hover"))) leave(target, "hover");
      if (!still.some((element) => element.contains(document.activeElement)))
        leave(target, "focus");
    },
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- its key, not the object: a target is made anew on every render
    [key, leave],
  );
  return {
    props: {
      "data-link": key,
      "data-link-item": itemOf(target),
      // Its anchors, as its neighbours met the same way are found (see paths.ts's neighboursOf).
      "data-link-anchors": JSON.stringify(links.anchors(target)),
      onMouseEnter: () => links.enter(target, "hover"),
      onMouseLeave: () => links.leave(target, "hover"),
      onFocus: (event: FocusEvent<HTMLElement>) => {
        if (isOwn(event) && (event.target as Element).matches(":focus-visible")) {
          links.enter(target, "focus");
        }
      },
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (isOwn(event)) links.leave(target, "focus");
      },
    },
    ...links.told.target(target, links.now),
    kept: links.kept.has(key),
    keep: () => links.keep(target),
  };
};

/** Marks an element holding targets out of sight (e.g. a box of hidden slots): props to spread
 * onto it (arrows to and from them end there), and what it is told, as it stands for them (see
 * SheetLinksProps.told). Under SheetLinks. */
export const useLinkHolds = (targets: Target[]) => {
  const { told, now } = useContext(LinksContext);
  return {
    props: { "data-link-holds": JSON.stringify(targets.map(keyOf)) },
    ...told.holder(targets.map((target) => told.target(target, now))),
  };
};

/** Props marking an element whose content scrolls (e.g. a widget's body): an arrow meets a
 * target scrolled out of it at its edge. */
export const useLinkScrollArea = () => ({ "data-link-scroll": "" });
