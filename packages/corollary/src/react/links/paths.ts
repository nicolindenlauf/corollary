/**
 * Where the dependency arrows run, of where their ends are (see linkGeometry): where they leave
 * and enter what they join, a chip for an end off the screen, the curves between, and how
 * arrows between values side by side are bundled. Pure: what is on the screen is measured
 * before (see measure.ts).
 */
import type {
  Link,
  LinkAnchor,
  LinkChipBox,
  LinkEnd,
  LinkGeometry,
  LinkLayout,
  LinkPoint,
  LinkRect,
  LinkRouting,
  LinkStroke,
  Target,
} from "../../api.ts";
import { keyOf } from "./context.ts";

type Point = { x: number; y: number };

/** A lane's place (see LinkEnd): null, alone. */
type Lane = LinkEnd["lane"];

/** A link laid out (see LinkLine), with where its ends stand among their neighbours (see
 * bundlesIn). */
type Line = {
  link: Link;
  from: LinkPoint;
  to: LinkPoint;
  fromLane: Lane;
  toLane: Lane;
  key: string;
};

/** Where on an element's rectangle its anchors are (see LinkAnchor), each pointing away from
 * its edge. An arrow takes the pair of anchors nearest to each other (see shortest). */
const anchorsAt = (rect: LinkRect, anchors: LinkAnchor[]): LinkPoint[] =>
  anchors.map(({ edge, at }) => {
    const x = rect.left + rect.width * at;
    const y = rect.top + rect.height * at;
    if (edge === "top") return { x, y: rect.top, dx: 0, dy: -1 };
    if (edge === "bottom") return { x, y: rect.bottom, dx: 0, dy: 1 };
    if (edge === "left") return { x: rect.left, y, dx: -1, dy: 0 };
    return { x: rect.right, y, dx: 1, dy: 0 };
  });

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** The pair of anchors, one of each list, nearest to each other. */
const shortest = (froms: LinkPoint[], tos: LinkPoint[]) => {
  let best = { from: froms[0], to: tos[0] };
  let bestLength = Infinity;
  for (const from of froms) {
    for (const to of tos) {
      const length = distance(from, to);
      if (length < bestLength) {
        best = { from, to };
        bestLength = length;
      }
    }
  }
  return best;
};

/** A way: where an anchor points (away from its element), or where a stroke leaves a point
 * towards or meets it from. */
type Way = { dx: number; dy: number };

/** `point` moved `by` along `way`. */
const along = (point: Point, { dx, dy }: Way, by: number): Point => ({
  x: point.x + dx * by,
  y: point.y + dy * by,
});

const back = ({ dx, dy }: Way): Way => ({ dx: -dx, dy: -dy });

/** A curve from `a` to `b`: it leaves `a` towards `out`, and meets `b` from `side` (pointing
 * away from `b`, as an anchor does), bending `by` far at each. */
const curve = (a: Point, out: Way, b: Point, side: Way, by: number) => {
  const [c, d] = [along(a, out, by), along(b, side, by)];
  return `M ${a.x} ${a.y} C ${c.x} ${c.y}, ${d.x} ${d.y}, ${b.x} ${b.y}`;
};

const centroid = (points: Point[]): Point => ({
  x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
  y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
});

/** An anchor among a group's arrows (see bundlesIn), and where its ends stand among their
 * neighbours (see LinkEnd): their lane, and their places there (`first` to `last`: one, or
 * several an anchor stands for, e.g. entries scrolled out of sight at their area's edge); one
 * alone (e.g. a chip standing for one off the screen) is its own lane, its anchor's key. */
type Place = {
  key: string;
  anchor: LinkPoint;
  lane: string;
  first: number;
  last: number;
};

/** An anchor's place among its neighbours (see Place). */
const placeOf = (anchor: LinkPoint, lane: Lane): Place => {
  const key = `${anchor.x},${anchor.y},${anchor.dx},${anchor.dy}`;
  return lane === null
    ? { key, anchor, lane: key, first: 0, last: 0 }
    : { key, anchor, lane: lane.id, first: lane.index, last: lane.index };
};

/** The runs of side by side places among `places`: neighbours, each the one after the last, in
 * their order. */
const runsOf = (places: Place[]): Place[][] => {
  const lanes = new Map<Place["lane"], Place[]>();
  for (const place of places) lanes.set(place.lane, [...(lanes.get(place.lane) ?? []), place]);
  return [...lanes.values()].flatMap((lane) => {
    const runs: Place[][] = [];
    for (const place of [...lane].sort((a, b) => a.first - b.first)) {
      const run = runs.at(-1);
      if (run && place.first === run.at(-1)!.last + 1) run.push(place);
      else runs.push([place]);
    }
    return runs;
  });
};

/** Arrows drawn as one: from each of its sources (side by side, or one) to each of its
 * targets (side by side, or one), each of them an arrow there is. */
type Bundle = { sources: LinkPoint[]; targets: LinkPoint[]; lines: Line[] };

/** The bundles a group's arrows (leaving and entering the same ways, drawn alike) are drawn
 * in: the one of the most arrows (of most targets, of as many) first, then the same of the
 * rest, until none is left; at worst an arrow alone. */
const bundlesIn = (group: Line[]) => {
  const sources = new Map<string, Place>();
  const targets = new Map<string, Place>();
  const linesOf = new Map<string, Line[]>();
  // Each source's targets not bundled yet, by key.
  const left = new Map<string, Set<string>>();
  // An anchor of several elements stands where all of them do.
  const add = (places: Map<string, Place>, place: Place) => {
    const known = places.get(place.key);
    places.set(
      place.key,
      known
        ? {
            ...known,
            first: Math.min(known.first, place.first),
            last: Math.max(known.last, place.last),
          }
        : place,
    );
    return place.key;
  };
  for (const line of group) {
    const source = add(sources, placeOf(line.from, line.fromLane));
    const target = add(targets, placeOf(line.to, line.toLane));
    const pair = `${source}>${target}`;
    linesOf.set(pair, [...(linesOf.get(pair) ?? []), line]);
    left.set(source, (left.get(source) ?? new Set()).add(target));
  }
  const bundles: Bundle[] = [];
  for (;;) {
    // Sources side by side, with a run of targets side by side that each of them reaches.
    let best: { from: Place[]; to: Place[] } | null = null;
    const pending = [...sources.values()].filter((place) => left.get(place.key)!.size > 0);
    for (const run of runsOf(pending)) {
      for (let i = 0; i < run.length; i++) {
        let common = [...left.get(run[i].key)!];
        for (let j = i; j < run.length && common.length > 0; j++) {
          const reached = left.get(run[j].key)!;
          common = common.filter((target) => reached.has(target));
          const from = run.slice(i, j + 1);
          for (const to of runsOf(common.map((key) => targets.get(key)!))) {
            const size = from.length * to.length;
            const most = best ? best.from.length * best.to.length : 0;
            if (size > most || (size === most && to.length > best!.to.length)) best = { from, to };
          }
        }
      }
    }
    if (best === null) return bundles;
    const { from, to } = best;
    for (const source of from) for (const target of to) left.get(source.key)!.delete(target.key);
    bundles.push({
      sources: from.map(({ anchor }) => anchor),
      targets: to.map(({ anchor }) => anchor),
      lines: from.flatMap((source) =>
        to.flatMap((target) => linesOf.get(`${source.key}>${target.key}`) ?? []),
      ),
    });
  }
};

/** A bundle's strokes: its sources' branches joining into a trunk (where it has several), the
 * trunk, and its branches forking off it towards its targets (where it has several), each with
 * an arrowhead (`head` long: its line stops there, its tip touching the target) where it reaches
 * one, curving as `routing` says; an arrow alone is a trunk. */
const strokesOf = (
  { sources, targets, lines }: Bundle,
  head: number,
  { curve: reachOf, branches }: LinkRouting,
): LinkStroke[] => {
  const [first] = lines;
  const { link } = first;
  // The ways they leave and enter (alike in a bundle).
  const [out, into] = [sources[0], targets[0]];
  // Where its lines end: an arrowhead's length out from each target.
  const ends = targets.map((target) => along(target, target, head));
  const [fromMiddle, toMiddle] = [centroid(sources), centroid(ends)];
  // How far out the branches join and fork, and how wide they bend.
  const reach = branches(distance(fromMiddle, toMiddle));
  const bend = reach / 2;
  const join = sources.length > 1 ? along(fromMiddle, out, reach) : sources[0];
  const fork = targets.length > 1 ? along(toMiddle, into, reach) : ends[0];
  const trunk = reachOf(distance(join, fork));
  return [
    ...(sources.length > 1
      ? sources.map((source, i) => ({
          key: `${first.key}#from${i}`,
          d: curve(source, out, join, back(out), bend),
          link,
          head: false,
        }))
      : []),
    {
      key: `${first.key}#trunk`,
      d: curve(join, out, fork, into, trunk),
      link,
      head: targets.length === 1,
    },
    ...(targets.length > 1
      ? ends.map((end, i) => ({
          key: `${first.key}#to${i}`,
          d: curve(fork, back(into), end, into, bend),
          link,
          head: true,
        }))
      : []),
  ];
};

/** The strokes of the lines, their arrowheads `head` long, routed as `routing` says: arrows
 * between values side by side (adjacent columns, widget rows, widgets) bundled where each of
 * the ones reaches each of the others (see bundlesIn, strokesOf), any other arrow drawn on its
 * own. */
const routed = (lines: Line[], head: number, routing: LinkRouting): LinkStroke[] => {
  if (!routing.bundle) {
    return lines.flatMap((line) =>
      strokesOf({ sources: [line.from], targets: [line.to], lines: [line] }, head, routing),
    );
  }
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const { from, to, link } = line;
    const id = [link.overTime, link.incoming, link.depth, from.dx, from.dy, to.dx, to.dy].join();
    groups.set(id, [...(groups.get(id) ?? []), line]);
  }
  return [...groups.values()]
    .flatMap((group) => bundlesIn(group))
    .flatMap((bundle) => strokesOf(bundle, head, routing));
};

/** How far a chip stays from the edges of what shows of the page, and from the chips beside
 * it. */
const CHIP_MARGIN = 6;
const CHIP_GAP = 4;

/** Where a link's end is (see LinkEnd), or else the key of a chip standing for its target where
 * it is above or below what shows of the page (what covers the window left out), placed below
 * it or above it at that edge, as near to it as the screen lets it be. */
const placed = (
  target: Target,
  end: LinkEnd,
  chips: Map<string, LinkChipBox>,
  { label, size }: LinkLayout["chip"],
  { width: screenWidth, height: screenHeight, insets }: LinkLayout["screen"],
): LinkEnd | string => {
  const { rect } = end;
  const above = rect.bottom < insets.top;
  const below = rect.top > screenHeight - insets.bottom;
  if (!above && !below) return end;
  const key = keyOf(target);
  if (chips.has(key)) return key;
  const chip = { target, label: label(target), edge: above ? "top" : "bottom" } as const;
  const { width, height } = size(chip);
  const center = Math.min(
    Math.max(rect.left + rect.width / 2, insets.left + width / 2 + CHIP_MARGIN),
    screenWidth - insets.right - width / 2 - CHIP_MARGIN,
  );
  const top = above
    ? insets.top + CHIP_MARGIN
    : screenHeight - insets.bottom - height - CHIP_MARGIN;
  const box: LinkChipBox = {
    key,
    rect: {
      left: center - width / 2,
      right: center + width / 2,
      top,
      bottom: top + height,
      width,
      height,
    },
    chip,
  };
  chips.set(key, box);
  return key;
};

/** Chips on the same edge pushed apart, so they don't overlap, in rows along that edge, as many
 * as fit across the screen in each, the next row further in from the edge (above the row before
 * at the bottom, below it at the top): in a row each right of the one before it, then, past the
 * screen's right edge, back left of it; each, in its place in its row, a neighbour of those
 * beside it (see LinkEnd), by key. */
const spread = (chips: LinkChipBox[], { width, insets }: LinkLayout["screen"]) => {
  const lanes = new Map<string, Lane>();
  const [left, right] = [insets.left + CHIP_MARGIN, width - insets.right - CHIP_MARGIN];
  const move = ({ rect }: LinkChipBox, x: number, y: number) => {
    rect.left += x;
    rect.right += x;
    rect.top += y;
    rect.bottom += y;
  };
  for (const edge of ["top", "bottom"] as const) {
    // The rows, each as wide as its chips and the gaps between them.
    const rows: { boxes: LinkChipBox[]; width: number }[] = [];
    for (const box of chips
      .filter(({ chip }) => chip.edge === edge)
      .sort((a, b) => a.rect.left - b.rect.left)) {
      const row = rows.at(-1);
      const wider = row && row.width + CHIP_GAP + box.rect.width;
      if (row && wider! <= right - left) {
        row.boxes.push(box);
        row.width = wider!;
      } else rows.push({ boxes: [box], width: box.rect.width });
    }
    let inward = 0;
    rows.forEach(({ boxes }, place) => {
      for (let i = 1; i < boxes.length; i++) {
        move(boxes[i], Math.max(0, boxes[i - 1].rect.right + CHIP_GAP - boxes[i].rect.left), 0);
      }
      let end = right;
      for (const box of [...boxes].reverse()) {
        move(box, Math.min(0, end - box.rect.right), 0);
        end = box.rect.left - CHIP_GAP;
      }
      for (const [index, box] of boxes.entries()) {
        move(box, 0, edge === "top" ? inward : -inward);
        lanes.set(box.key, { id: `chips:${edge}:${place}`, index });
      }
      inward += Math.max(...boxes.map(({ rect }) => rect.height)) + CHIP_GAP;
    });
  }
  return lanes;
};

/** The links laid out (see LinkGeometry), of where their ends are: each from the output of its
 * source nearest to the input of its target, a target above or below what shows of the page a
 * chip at that edge; a link with an end that doesn't show left out. Pure: an app may lay out
 * links of its own, or of ends it measured itself. */
export const linkGeometry = ({
  links,
  endOf,
  screen,
  head,
  chip,
  routing,
}: LinkLayout): LinkGeometry => {
  // Each link's ends, a chip for one off the screen; the chips pushed apart before the lines
  // to them are laid out, each line meeting a chip where it is, as chips are met.
  const chips = new Map<string, LinkChipBox>();
  const ends = links.flatMap((link) => {
    const [fromEnd, toEnd] = [endOf(link.from), endOf(link.to)];
    if (!fromEnd || !toEnd) return [];
    const from = placed(link.from, fromEnd, chips, chip, screen);
    return [{ link, from, to: placed(link.to, toEnd, chips, chip, screen) }];
  });
  const lanes = spread([...chips.values()], screen);
  const shown = (end: LinkEnd | string): LinkEnd =>
    typeof end === "string"
      ? { rect: chips.get(end)!.rect, anchors: chip.anchors, lane: lanes.get(end)! }
      : end;
  const lines: Line[] = ends.map(({ link, ...placedEnds }) => {
    const [from, to] = [shown(placedEnds.from), shown(placedEnds.to)];
    return {
      link,
      ...shortest(
        anchorsAt(from.rect, from.anchors.outputs),
        anchorsAt(to.rect, to.anchors.inputs),
      ),
      fromLane: from.lane,
      toLane: to.lane,
      key: `${keyOf(link.from)}>${keyOf(link.to)}`,
    };
  });
  // A dot at each point a line meets, once, as its nearest line's.
  const dots = new Map<string, LinkPoint & { depth: number }>();
  for (const { from, to, link } of lines) {
    for (const end of [from, to]) {
      const key = `${end.x},${end.y}`;
      dots.set(key, { ...end, depth: Math.min(link.depth, dots.get(key)?.depth ?? Infinity) });
    }
  }
  return {
    lines: lines.map(({ link, from, to }) => ({ link, from, to })),
    strokes: routed(lines, head, routing),
    chips: [...chips.values()],
    dots: [...dots.values()],
  };
};
