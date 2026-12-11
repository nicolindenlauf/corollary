/**
 * The dependency arrows as the engine draws them (see SheetLinksProps.arrows, its default): an
 * SVG over the page, as the app says they look (see LinkLook), and each chip a box holding what
 * its template draws (see SheetLinksProps.chip).
 */
import type { LinkArrows } from "../../api.ts";
import type { CSSProperties } from "react";
import { flexRender } from "../flex-render.ts";

export const Arrows = ({ lines, strokes, chips, dots, look, chip }: LinkArrows) => {
  if (lines.length === 0) return null;
  const colorOf = (overTime: boolean) => (overTime ? look.color.overTime : look.color.value);
  return (
    <>
      {chips.map(({ key, rect, chip: of }) => (
        <div
          key={key}
          style={{
            ...CHIP,
            zIndex: look.layer,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
        >
          {flexRender(chip, of)}
        </div>
      ))}
      <svg style={{ ...OVERLAY, zIndex: look.layer }} aria-hidden>
        <defs>
          {(["value", "overTime"] as const).map((kind) => (
            <marker
              key={kind}
              id={`link-head-${kind}`}
              viewBox="0 0 10 10"
              refX="0"
              refY="5"
              markerUnits="userSpaceOnUse"
              markerWidth={look.head}
              markerHeight={look.head}
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: colorOf(kind === "overTime") }} />
            </marker>
          ))}
        </defs>
        {strokes.map(({ key, d, link, head }) => (
          <path
            key={key}
            d={d}
            fill="none"
            strokeWidth={look.width}
            opacity={look.opacity(link.depth)}
            style={{ stroke: colorOf(link.overTime) }}
            strokeDasharray={
              (link.incoming ? look.dash.dependencies : look.dash.dependants) ?? undefined
            }
            markerEnd={head ? `url(#link-head-${link.overTime ? "overTime" : "value"})` : undefined}
          />
        ))}
        {dots.map((dot) => (
          <circle
            key={`${dot.x},${dot.y}`}
            cx={dot.x}
            cy={dot.y}
            r={look.anchor.radius}
            strokeWidth={look.anchor.rim.width}
            opacity={look.opacity(dot.depth)}
            style={{ fill: look.anchor.fill, stroke: look.anchor.rim.color }}
          />
        ))}
      </svg>
    </>
  );
};

/** Where arrows are drawn: over the whole window, letting the pointer through. */
const OVERLAY: CSSProperties = {
  position: "fixed",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
};

/** A chip's box: where it is, its size, and what its template draws centred on one line; how it
 * looks is the template's (see SheetLinksProps.chip). */
const CHIP: CSSProperties = {
  position: "fixed",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  whiteSpace: "nowrap",
  pointerEvents: "none",
};
