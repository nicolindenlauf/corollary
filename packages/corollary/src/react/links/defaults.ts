/**
 * The arrows' defaults (see SheetLinksProps): every field required, exported for the app to
 * spread (`{ ...LINKS_DEFAULTS.look, width: 3 }`), so what it draws them with is in its code.
 */
import type { LinkAnchors, LinkChip, LinkTold, SheetLinksProps, Target } from "../../api.ts";
import { createElement } from "react";
import { Arrows } from "./arrows.tsx";
import { itemOf, keyOf, slotKeyOf } from "./context.ts";

/** A target's id: its slot's, else its item's. */
const idOf = (target: Target) =>
  (target.in === "table" ? target.column : target.entry) ?? target.item;

/** Links meeting an element on top, inputs left of the middle, outputs right of it (a column's
 * title, its values below it). */
const TOP: LinkAnchors = {
  inputs: [{ edge: "top", at: 0.3 }],
  outputs: [{ edge: "top", at: 0.7 }],
};

/** Links meeting an element at its sides: inputs on the left, outputs on the right (an entry). */
const SIDES: LinkAnchors = {
  inputs: [{ edge: "left", at: 0.5 }],
  outputs: [{ edge: "right", at: 0.5 }],
};

/** Links meeting an element on top or at the bottom, whichever is nearer (an item's header, a
 * chip): inputs left of the middle, outputs right of it. */
const AROUND: LinkAnchors = {
  inputs: [...TOP.inputs, { edge: "bottom", at: 0.3 }],
  outputs: [...TOP.outputs, { edge: "bottom", at: 0.7 }],
};

/** Whether a target is `one`, or stands for it: a slot of the item whose header `one` is (it
 * stands for all of them). */
const isOrIn = (target: Target, one: Target) =>
  keyOf(one) === keyOf(target) ||
  (slotKeyOf(one) === null && slotKeyOf(target) !== null && itemOf(one) === itemOf(target));

/** Purple strokes from what a target reads, amber where read over time, dashed to what reads it;
 * a chip as its label behind an arrow to where its target is, its text cut short where it is
 * too long; links meeting a column on top, an entry at its sides, an item's header and a chip
 * on top or at the bottom; those between targets side by side bundled, curves reaching half
 * their length out (36 to 160 pixels), branches 40 % of their bundle's (40 to 140); each link a
 * step further away half as opaque as the one before (when reaching further); shown while
 * hovered, one target kept at a time; a target's own links only, a target told shown where it is
 * shown or its item's header is, related at the far end of a link; nothing covering the page;
 * drawn as an SVG over it. */
export const LINKS_DEFAULTS: Omit<SheetLinksProps, "sheet" | "children"> = {
  look: {
    color: { value: "#6e56cf", overTime: "#d97706" },
    width: 2,
    dash: { dependencies: null, dependants: "6 4" },
    head: 14,
    anchor: { radius: 3.5, fill: "#ffffff", rim: { width: 1.5, color: "#6e56cf" } },
    layer: 40,
    opacity: (depth) => 0.5 ** (depth - 1),
  },
  chip: {
    label: idOf,
    draw: ({ label, edge }: LinkChip) =>
      createElement(
        "span",
        { style: { overflow: "hidden", textOverflow: "ellipsis" } },
        `${edge === "top" ? "↑" : "↓"} ${label}`,
      ),
    size: ({ label }) => ({ width: Math.min(220, 28 + label.length * 7), height: 24 }),
    anchors: AROUND,
  },
  anchors: (target) =>
    (target.in === "table" ? target.column : target.entry) === undefined
      ? AROUND
      : target.in === "table"
        ? TOP
        : SIDES,
  routing: {
    bundle: true,
    curve: (length) => Math.max(36, Math.min(160, length / 2)),
    branches: (length) => Math.max(40, Math.min(140, length * 0.4)),
  },
  shownBy: { hover: true, focus: false, keep: "one" },
  depth: { dependencies: 1, dependants: 1 },
  told: {
    // Shown: a target shown, or a slot of an item whose header is. Related: else, a slot at the
    // far end of a link, or an item one of whose slots is (but a shown target's own), as near
    // as the nearest such link.
    target: (target, { shown, links }): LinkTold => {
      if (shown.some((one) => isOrIn(target, one))) return { shown: true, related: null };
      const ofItem = slotKeyOf(target) === null;
      if (ofItem && shown.some((one) => itemOf(one) === itemOf(target))) {
        return { shown: false, related: null };
      }
      const depths = links
        .filter(({ from, to, incoming }) => {
          const end = incoming ? from : to;
          return ofItem ? itemOf(end) === itemOf(target) : keyOf(end) === keyOf(target);
        })
        .map(({ depth }) => depth);
      return { shown: false, related: depths.length > 0 ? Math.min(...depths) : null };
    },
    // As the targets it holds: shown where one is, else related as the nearest one is.
    holder: (held) => {
      const shown = held.some((one) => one.shown);
      const depths = held.flatMap(({ related }) => (related === null ? [] : [related]));
      return { shown, related: shown || depths.length === 0 ? null : Math.min(...depths) };
    },
  },
  insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  arrows: Arrows,
};
