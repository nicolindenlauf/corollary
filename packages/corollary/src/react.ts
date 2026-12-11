/**
 * The engine's React entry: hooks drawing its handles, the rows near the screen, a widget in
 * view, and the dependency arrows. One of its three entry points, with index.ts and worker.ts.
 * The types are declared in api.ts.
 */

export { flexRender } from "./react/flex-render.ts";
export { useHandle } from "./react/use-handle.ts";
export { useSheet } from "./react/use-sheet.ts";
export { useVirtualRows } from "./react/use-virtual-rows.ts";
export type { VirtualRows, VirtualRowsOptions } from "./api.ts";
export { useInView } from "./react/use-in-view.ts";
export { SheetLinks } from "./react/links/sheet-links.tsx";
export { LINKS_DEFAULTS } from "./react/links/defaults.ts";
export { linkGeometry } from "./react/links/paths.ts";
export type {
  Link,
  LinkAnchor,
  LinkAnchors,
  LinkArrows,
  LinkChip,
  LinkChipBox,
  LinkEnd,
  LinkGeometry,
  LinkInsets,
  LinkLayout,
  LinkLine,
  LinkLook,
  LinkPoint,
  LinkRect,
  LinkStroke,
  LinkRouting,
  LinkRules,
  LinksNow,
  LinkTold,
  LinkTriggers,
  SheetLinksProps,
} from "./api.ts";
export { useLinkHolds, useLinkScrollArea, useLinkTarget } from "./react/links/context.ts";
export type { Target } from "./api.ts";
