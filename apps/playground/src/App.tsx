/**
 * The playground: a sheet at a time (the shop over days, the dice over runs), its widgets above
 * its table, the arrows between their values around them. Its bar chooses the sheet, the
 * language, the days the shop is observed over, the observation shown, auto-hiding and how far
 * arrows reach, and undoes, redoes and resets the sheet's settings (kept in tare, see
 * settings.ts).
 */
import { slotsOf, type HistoryTarget, type SheetHandle } from "@nico.lindenlauf/corollary";
import {
  LINKS_DEFAULTS,
  SheetLinks,
  useHandle,
  useSheet,
  type Target,
} from "@nico.lindenlauf/corollary/react";
import { tare } from "@nico.lindenlauf/tare";
import { useCanRedo, useCanUndo, useRead } from "@nico.lindenlauf/tare/react";
import { type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { engine, SETUPS, setupOfDrawn, shopSetup, type SheetSetup } from "./engine.tsx";
import { setViewerLanguage, type LanguageId } from "./kinds.ts";
import { DAYS, LINK_DEPTH, SHEET, VIEWER } from "./settings.ts";
import { OpenHistory } from "./shown.ts";
import { HistoryDialog } from "./slots.tsx";
import { TableView } from "./table.tsx";
import { WidgetView } from "./widget.tsx";

export const App = () => {
  const id = useRead(SHEET);
  const days = useRead(DAYS);
  // Over other days it is the same page: the shop drawn stays until the new one has opened.
  const setup = id === "shop" ? shopSetup(days) : SETUPS[id];
  const language = useRead(VIEWER);
  // The language sorts what depends on it: the sheet is opened anew in it.
  setViewerLanguage(language);
  return (
    <>
      <header className="bar">
        <h1>Corollary playground</h1>
        <nav>
          {Object.values(SETUPS).map(({ id, title }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === setup.id}
              onClick={() => tare.write(SHEET, id)}
            >
              {title}
            </button>
          ))}
        </nav>
        <select
          aria-label="Language"
          value={language}
          onChange={(event) => tare.write(VIEWER, event.target.value as LanguageId)}
        >
          <option value="en">English</option>
          <option value="de">Deutsch</option>
        </select>
      </header>
      <SheetPage key={`${setup.id} ${language}`} setup={setup} />
    </>
  );
};

const SheetPage = ({ setup }: { setup: SheetSetup }) => {
  const sheet = useSheet(engine, setup.id, setup.params, setup.options);
  const [opened, setOpened] = useState<HistoryTarget | null>(null);
  if (sheet === null) return <p className="loading">Opening the sheet…</p>;
  const { tables, widgets } = sheet.get().def;
  const drawn = setupOfDrawn(setup.id, sheet);
  return (
    <Links sheet={sheet}>
      <Toolbar sheet={sheet} setup={drawn} opening={drawn !== setup} />
      <OpenHistory value={setOpened}>
        <main>
          <div className="widgets">
            {widgets.map(({ id }) => (
              <WidgetView key={id} widget={sheet.widget(id)} />
            ))}
          </div>
          {tables.map(({ id }) => (
            <TableView key={id} table={sheet.table(id)} />
          ))}
        </main>
      </OpenHistory>
      {opened !== null && (
        <HistoryDialog sheet={sheet} target={opened} close={() => setOpened(null)} />
      )}
    </Links>
  );
};

/** What the sheet is doing (`opening`: another is, in its place) and what it couldn't load, the
 * observation it shows, and its settings' controls. */
const Toolbar = ({
  sheet,
  setup,
  opening,
}: {
  sheet: SheetHandle;
  setup: SheetSetup;
  opening: boolean;
}) => {
  const { activity, tables, data } = useHandle(sheet);
  const failed = Object.entries({ ...tables, ...data }).flatMap(([name, { error }]) =>
    error === null ? [] : [`${name} (${error})`],
  );
  const { kept, over, options } = setup;
  const observations = useSyncExternalStore(
    options.observations.subscribe,
    options.observations.get,
  );
  const shown = useRead(over.setting);
  const autoHide = useSyncExternalStore(
    kept.settings.subscribe,
    () => kept.settings.get().autoHide,
  );
  const canUndo = useCanUndo(kept.scope);
  const canRedo = useCanRedo(kept.scope);
  const depth = useRead(LINK_DEPTH);
  const days = useRead(DAYS);
  return (
    <div className="toolbar">
      {setup.id === "shop" && (
        <label>
          Over
          <select value={days} onChange={(event) => tare.write(DAYS, Number(event.target.value))}>
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={28}>28 days</option>
          </select>
        </label>
      )}
      <label>
        {over.name}
        <input
          type="range"
          aria-label={over.name}
          min={over.min}
          max={over.max}
          value={over.back ? over.max - shown : shown}
          onChange={(event) => {
            const value = event.target.valueAsNumber;
            tare.write(over.setting, over.back ? over.max - value : value);
          }}
        />
        <output>{observations.current}</output>
      </label>
      <label>
        <input
          type="checkbox"
          checked={autoHide}
          onChange={(event) => sheet.setAutoHide(event.target.checked)}
        />
        Auto-hide
      </label>
      <label>
        Arrows reach
        <select
          value={depth}
          onChange={(event) => tare.write(LINK_DEPTH, Number(event.target.value))}
        >
          <option value={1}>1 step</option>
          <option value={2}>2 steps</option>
          <option value={99}>all the way</option>
        </select>
      </label>
      <span className="buttons">
        <button type="button" disabled={!canUndo} onClick={() => tare.undo(kept.scope)}>
          Undo
        </button>
        <button type="button" disabled={!canRedo} onClick={() => tare.redo(kept.scope)}>
          Redo
        </button>
        <button type="button" onClick={() => tare.reset(kept.scope)}>
          Reset
        </button>
      </span>
      {failed.length > 0 && (
        <span className="failed" role="alert">
          Couldn't load {failed.join(", ")}
        </span>
      )}
      <span className="activity" aria-live="polite">
        {opening || activity.downloading
          ? "Loading…"
          : activity.calculating
            ? "Calculating…"
            : "Up to date"}
      </span>
    </div>
  );
};

/** What covers the page's top: the bar and the toolbar, sticky. */
const insets = () => ({
  top: document.querySelector(".toolbar")?.getBoundingClientRect().bottom ?? 0,
  right: 0,
  bottom: 0,
  left: 0,
});

/** The arrows between the sheet's values: a target's title as its chip's label, reaching as
 * far as the viewer says; shown by hovering or the keyboard's focus, several kept at once. */
const Links = ({ sheet, children }: { sheet: SheetHandle; children: ReactNode }) => {
  const def = useHandle(sheet, (state) => state.def);
  const steps = useRead(LINK_DEPTH);
  const label = useCallback(
    (target: Target) => {
      const item =
        target.in === "table"
          ? def.tables.find(({ id }) => id === target.item)!
          : def.widgets.find(({ id }) => id === target.item)!;
      const slot = target.in === "table" ? target.column : target.entry;
      if (slot === undefined) return item.meta.title;
      return `${item.meta.title}: ${slotsOf(item).find(({ id }) => id === slot)!.meta.title}`;
    },
    [def],
  );
  const chip = useMemo(() => ({ ...LINKS_DEFAULTS.chip, label }), [label]);
  const depth = useMemo(() => ({ dependencies: steps, dependants: steps }), [steps]);
  return (
    <SheetLinks
      {...LINKS_DEFAULTS}
      sheet={sheet}
      chip={chip}
      depth={depth}
      shownBy={SHOWN_BY}
      insets={insets}
    >
      {children}
    </SheetLinks>
  );
};

const SHOWN_BY = { hover: true, focus: true, keep: "several" } as const;
