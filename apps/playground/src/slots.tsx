/**
 * What tables and widgets draw alike: a value as calculated, a slot's formula as its title's
 * tooltip, a slot's average, the slots the viewer hid (where the arrows to them end), and a
 * value's history.
 */
import type {
  AverageWindow,
  CellHandle,
  HistoryTarget,
  SheetHandle,
  SlotState,
  SlotTemplates,
  TableState,
  WidgetState,
} from "@nico.lindenlauf/corollary";
import { flexRender, useHandle, useLinkHolds, type Target } from "@nico.lindenlauf/corollary/react";
import { useContext, useMemo } from "react";
import { drawnOf, OpenHistory, toldClass } from "./shown.ts";

/** A value as calculated: its template draws it once it is (with its detail, where it has
 * one), and goes on, faded, while it is calculated again; a click opens its history, where it
 * has one. */
export const Value = ({
  cell,
  templates,
  history,
}: {
  cell: CellHandle;
  templates: SlotTemplates;
  history: HistoryTarget;
}) => {
  const now = useHandle(cell);
  const state = drawnOf(now);
  const again = state === now ? "" : " again";
  const open = useContext(OpenHistory);
  if (state.status === "pending") return <span className="pending">…</span>;
  if (state.status === "none") return <span className={`none${again}`}>—</span>;
  if (state.status === "failed")
    return (
      <span className={`failed${again}`} title={`${state.reason} (of ${state.origin})`}>
        ⚠ {state.message ?? state.reason}
        {state.retryable && (
          <button type="button" onClick={cell.retry}>
            retry
          </button>
        )}
      </span>
    );
  const charted = state.history && templates.history !== null;
  return (
    <span
      className={`value${charted ? " charted" : ""}${again}`}
      onClick={charted ? () => open(history) : undefined}
      title={charted ? "Its history" : undefined}
    >
      {flexRender(templates.cell, state)}
      {templates.detail !== null && flexRender(templates.detail, state)}
    </span>
  );
};

/** A slot's average over the observations before the one shown, and whether calculations use
 * it; nothing for a slot without one to take. */
export const AverageControl = ({
  slot,
  average,
  use,
}: {
  slot: SlotState;
  average: (window: AverageWindow) => void;
  use: (on: boolean) => void;
}) => {
  if (slot.average === null) return null;
  const { past, future, inCalculations } = slot.average;
  return (
    <span className={past + future > 0 ? "average on" : "average"}>
      <label title="Averaged over this many observations before the one shown">
        ⌀
        <input
          type="number"
          aria-label={`Average ${slot.def.meta.title} over`}
          min={0}
          max={13}
          value={past}
          onChange={(event) => average({ past: event.target.valueAsNumber || 0, future })}
        />
      </label>
      {past + future > 0 && (
        <label title="Calculations read the average">
          <input
            type="checkbox"
            checked={inCalculations}
            onChange={(event) => use(event.target.checked)}
          />
          in calc.
        </label>
      )}
    </span>
  );
};

/** The slots the viewer hid, each shown again by a click; the arrows to them end here. */
export const HiddenSlots = ({
  hidden,
  targetOf,
  show,
}: {
  hidden: SlotState[];
  targetOf: (slot: string) => Target;
  show: (slot: string) => void;
}) => {
  const holds = useLinkHolds(hidden.map(({ id }) => targetOf(id)));
  if (hidden.length === 0) return null;
  return (
    <div {...holds.props} className={`hidden-slots ${toldClass(holds)}`}>
      Hidden:
      {hidden.map(({ id, def }) => (
        <button key={id} type="button" onClick={() => show(id)} title="Show it again">
          {def.meta.title} ↺
        </button>
      ))}
    </div>
  );
};

/** A value's history, as its kind's template charts it, calculated while it is open. */
export const HistoryDialog = ({
  sheet,
  target,
  close,
}: {
  sheet: SheetHandle;
  target: HistoryTarget;
  close: () => void;
}) => {
  const handle = useMemo(() => sheet.history(target), [sheet, target]);
  const history = useHandle(handle);
  const item: { get: () => TableState | WidgetState; subscribe: SheetHandle["subscribe"] } =
    "table" in target ? sheet.table(target.table) : sheet.widget(target.widget);
  const templates = useHandle(item, (state) => {
    const slots: SlotState[] =
      "columns" in state
        ? [...state.columns, ...state.hidden]
        : [...state.entries, ...state.hidden];
    return slots.find(({ id }) => id === ("table" in target ? target.column : target.entry))!
      .templates;
  });
  return (
    <div className="backdrop" onClick={close}>
      <div
        role="dialog"
        aria-label={`History of ${history.def.meta.title}`}
        className="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h3>{history.def.meta.title}</h3>
          {"table" in target && <small>{JSON.parse(target.row).join(" / ")}</small>}
          {!history.complete && <small> calculating…</small>}
          <button type="button" onClick={close} aria-label="Close">
            ✕
          </button>
        </header>
        {templates.history !== null && flexRender(templates.history, history)}
      </div>
    </div>
  );
};
