/**
 * What draws the playground's values (see templates.ts, which gives them by kind): numbers, a
 * badge, a sparkline of a value's detail, editors of inputs, filter controls, history charts,
 * and the cells of the engine's structural kinds.
 */
import {
  FROM_ZERO,
  kindOf,
  viewerText,
  type Comment,
  type DateRange,
  type EditorState,
  type FilterState,
  type HistoryState,
  type NumberRange,
  type ReadyCell,
} from "@nico.lindenlauf/corollary";
import { useHandle } from "@nico.lindenlauf/corollary/react";
import type { ReactNode } from "react";
import { formatted, optionText } from "./format.ts";
import { drawnOf } from "./shown.ts";

export const NumberCell = ({ def, value }: ReadyCell) => formatted(def.kind, value as number);

export const Badge = ({ def, value }: ReadyCell<"choice">) => (
  <span className={`badge badge-${String(value)}`}>{viewerText(def, value)}</span>
);

/** A small chart of the numbers a value was worked out of (its detail). */
export const Sparkline = ({ detail }: ReadyCell<"money">) => {
  const values = detail as number[];
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map(
    (value, index) => `${(index / (values.length - 1)) * 48},${14 - ((value - low) / span) * 12}`,
  );
  return (
    <svg className="sparkline" width="48" height="16" aria-label="the days averaged">
      <polyline points={points.join(" ")} />
    </svg>
  );
};

/** A number entered, of any kind of numbers. */
export const NumberEditor = <K extends "int" | "float" | "money" | "percent">({
  def,
  entered,
  range,
  takes,
  enter,
}: EditorState<K>) => (
  <input
    type="number"
    className="editor"
    aria-label={def.meta.title}
    value={entered}
    min={range?.min}
    max={range?.max}
    step={range?.step ?? (kindOf(def.kind).integer ? 1 : 0.01)}
    onChange={(event) => {
      const value = event.target.valueAsNumber;
      if (takes(value)) enter(value);
    }}
  />
);

export const Slider = ({ def, entered, range, takes, enter }: EditorState<"percent">) => (
  <span className="slider">
    <input
      type="range"
      aria-label={def.meta.title}
      value={entered}
      min={range?.min}
      max={range?.max}
      step={range?.step}
      onChange={(event) => {
        const value = event.target.valueAsNumber;
        if (takes(value)) enter(value);
      }}
    />
    {formatted(def.kind, entered)}
  </span>
);

/** A text entered; while none is, what its slot makes of that stands in. */
export const TextEditor = ({ def, cell, entered, enter }: EditorState<"text">) => {
  const state = drawnOf(useHandle(cell));
  return (
    <input
      className="editor"
      aria-label={def.meta.title}
      placeholder={state.status === "ready" ? String(state.value) : undefined}
      value={entered}
      onChange={(event) => enter(event.target.value)}
    />
  );
};

/** A column's filter control, of whatever variant its kind filters by; and whether
 * calculations use it, where they can. */
export const Filter = (filter: FilterState) => {
  const { def, variant, value, set } = filter;
  const label = `Filter ${def.meta.title}`;
  let control: ReactNode = null;
  if (variant === "text")
    control = (
      <input
        type="search"
        aria-label={label}
        placeholder="Search"
        value={typeof value === "string" ? value : ""}
        onChange={(event) => set(event.target.value === "" ? null : event.target.value)}
      />
    );
  else if (variant === "select")
    control = (
      <select
        aria-label={label}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => set(event.target.value === "" ? null : event.target.value)}
      >
        <option value="">All</option>
        {filter.options().map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {optionText(def, option.of)}
          </option>
        ))}
      </select>
    );
  else if (variant === "numberRange" || variant === "dateRange") {
    const range = (value ?? {}) as NumberRange & DateRange;
    const bounds = variant === "numberRange" ? filter.range() : undefined;
    const bound = (side: "min" | "max", index: 0 | 1) => (
      <input
        type={variant === "numberRange" ? "number" : "date"}
        aria-label={`${label}, ${side === "min" ? "from" : "to"}`}
        placeholder={bounds === undefined ? side : String(Math.round(bounds[index] * 100) / 100)}
        value={range[side] ?? ""}
        onChange={(event) => {
          const input = event.target;
          const given =
            input.value === ""
              ? undefined
              : variant === "numberRange"
                ? input.valueAsNumber
                : input.value;
          set({ ...range, [side]: given });
        }}
      />
    );
    control = (
      <span className="range">
        {bound("min", 0)}–{bound("max", 1)}
      </span>
    );
  }
  return (
    <div className="filter">
      {control}
      {filter.canUseInCalculations && value !== null && (
        <label title="Calculations leave out the rows it hides">
          <input
            type="checkbox"
            checked={filter.inCalculations}
            onChange={(event) => filter.useInCalculations(event.target.checked)}
          />
          in calculations
        </label>
      )}
    </div>
  );
};

const COLOURS = ["#6e56cf", "#d97706", "#0d9488", "#e11d48", "#2563eb"];

/** A value's history: a line of each of its series over the observations, stacked where they
 * add up, the one shown marked. */
export const HistoryChart = (history: HistoryState) => {
  if (history.chart === "own") return null;
  const { at, series, stacked, kind } = history;
  const lines = series.map(({ values }, index) =>
    values.map((value, place) =>
      value === null || !stacked
        ? value
        : series.slice(0, index + 1).reduce((sum, below) => sum + (below.values[place] ?? 0), 0),
    ),
  );
  const numbers = lines.flat().filter((value) => value !== null);
  if (numbers.length === 0) return <p>No values yet.</p>;
  const axis = kindOf(kind).axis ?? FROM_ZERO;
  const low = axis.from(Math.min(...numbers));
  const high = Math.max(axis.to(Math.max(...numbers)), low + 1e-9);
  const [width, height, pad] = [480, 180, 36];
  const x = (place: number) => pad + (place / Math.max(1, at.length - 1)) * (width - 2 * pad);
  const y = (value: number) => height - pad - ((value - low) / (high - low)) * (height - 2 * pad);
  const current = at.indexOf(history.currentAt);
  return (
    <figure className="history">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`History of ${history.def.meta.title}`}
      >
        <line className="axis" x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} />
        {current >= 0 && (
          <line
            className="current"
            x1={x(current)}
            x2={x(current)}
            y1={pad / 2}
            y2={height - pad}
          />
        )}
        {lines.map((values, index) => (
          <polyline
            key={series[index].id}
            stroke={COLOURS[index % COLOURS.length]}
            points={values
              .flatMap((value, place) => (value === null ? [] : [`${x(place)},${y(value)}`]))
              .join(" ")}
          />
        ))}
        <text x={4} y={pad / 2}>
          {formatted(kind, high)}
        </text>
        <text x={4} y={height - pad}>
          {formatted(kind, low)}
        </text>
        <text x={pad} y={height - 8}>
          {at[0]}
        </text>
        <text x={width - pad} y={height - 8} textAnchor="end">
          {at.at(-1)}
        </text>
      </svg>
      {series.length > 1 && (
        <figcaption>
          {series.map(({ id }, index) => (
            <span key={id} style={{ color: COLOURS[index % COLOURS.length] }}>
              ● {viewerText({ kind: "choice", meta: history.def.meta }, id)}{" "}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
};

/** Where a row is: the ids of the rows above it. */
export const PathCell = ({ value }: ReadyCell<"path">) => value.join(" / ");

/** The rows a value makes: how many. */
export const RowsCell = ({ value }: ReadyCell<"rows">) => `${value.length} rows`;

/** A function as its code, cut short. */
export const FunctionCell = ({ value }: ReadyCell<"function">) => {
  const code = "code" in value ? String(value.code) : JSON.stringify(value);
  return (
    <code className="function" title={code}>
      {code}
    </code>
  );
};

/** A breakdown's parts, each named as its slot's meta names it. */
export const BreakdownCell = ({ def, value }: ReadyCell<"breakdown">) =>
  Object.entries(value.numbers)
    .map(([part, count]) => `${viewerText({ kind: "choice", meta: def.meta }, part)} ${count}`)
    .join(" · ");

/** A comment linking to a page explaining something. */
export const LinkComment = ({ value }: Extract<Comment, { kind: "link" }>) => (
  <a href={value.href} target="_blank" rel="noreferrer">
    {value.text}
  </a>
);
