/**
 * A calculation worker (see pool.ts): the app's worker script calls runWorker with its
 * configuration. It builds the sheet of each session it is given (see SessionData), and
 * calculates the items it is given (see protocol.ts's Target), one at a time, asking for the
 * next when done with one. Of an item it calculates everything it can, sending values as it
 * goes; what needs a value it doesn't have yet (see Needs) is left for the item's next attempt
 * (a restarting scheduler, see evaluator.ts): values other items calculate (an entry of another
 * widget, a value at another observation), rows the page gathers, and series' observations it
 * loads meanwhile (by the app's loader, see
 * SeriesLoader), telling the page once it has. Its scripts it loads in its turn (see pool.ts's
 * pageLoads): its own once started, a sheet's the first time a session of it comes.
 */
import type { SeriesLoader, WorkerConfig } from "../../api.ts";
import { Failed } from "../../engine/failed.ts";
import { SheetGraph } from "../../engine/graph.ts";
import { ObservationOrder } from "../../engine/observations.ts";
import { holdsFunctions, shownOf } from "../../engine/code.ts";
import { columnKey, entryKey, ONE_ROW } from "../../engine/keys.ts";
import { topKeyOf, treesOf } from "../../engine/tree.ts";
import { seriesOf } from "../../engine/reads.ts";
import { register } from "../../config.ts";
import {
  type FromWorker,
  parseValueAt,
  type SessionData,
  sheetKey,
  type SheetRequest,
  type Target,
  type Task,
  type ToWorker,
  valueAt,
  valueId,
  wantedKey,
  rowsAt,
  type ValuesTarget,
  type Wired,
  wired,
  type Wires,
  type WorkerSetup,
} from "../protocol.ts";
import { createObservationStore, type ObservationStore } from "./observations.ts";
import { Evaluator, Needs } from "./evaluator.ts";
import { createTraceStores, type TraceStore } from "./traces.ts";
import { specOf } from "../../engine/spec.ts";
import { slotKey, type ValuePlace } from "../../engine/graph.ts";

/** The worker's own scope, read where it is used: importing the worker entry touches nothing
 * (e.g. in a test). */
const scope = () =>
  self as unknown as {
    postMessage: (message: FromWorker) => void;
    addEventListener: (type: "message", listener: (event: MessageEvent<ToWorker>) => void) => void;
  };
const post = (message: FromWorker) => scope().postMessage(message);

type Session = { graph: SheetGraph; evaluator: Evaluator };
/** A session given, by the sheet it is of (its key, see sheetKey): its sheet's graph (the same for
 * every session of it; null once it couldn't be made: the next session's is made anew, e.g. as the
 * viewer retries), and the session itself. */
type Opened = { sheet: string; graph: Promise<SheetGraph> | null; session: Promise<Session> };

/** The worker as runWorker started it: its config, and its series' observations and traces in
 * memory. */
let running: {
  config: WorkerConfig;
  observations: ObservationStore;
  /** A sheet's trace store (see traces.ts), by its key (see sheetKey): its sessions' alike. */
  tracesOf: (sheet: string) => TraceStore;
} | null = null;
const started = () => {
  if (running === null) throw new Error("The worker isn't running (see runWorker)");
  return running;
};

let setup: WorkerSetup | null = null;
/** The app's loader of series' observations (see WorkerConfig.series); none without one. */
let loader: SeriesLoader | null = null;
const sessions = new Map<string, Opened>();
const wiresById = new Map<string, Wires["tables"]>();
/** The sheets whose scripts this worker has loaded (by id), and its loads waiting for their
 * turn. */
const sheetsLoaded = new Set<string>();
const turns: (() => void)[] = [];

/** A sheet's definition (see SheetLoader), its scripts loaded in the worker's turn the first
 * time (see pool.ts's pageLoads). */
const sheetOf = async ({ id, params }: SheetRequest) => {
  const { sheets } = started().config;
  if (sheetsLoaded.has(id)) return sheets(id, params);
  await new Promise<void>((go) => {
    turns.push(go);
    post({ type: "load" });
  });
  try {
    const sheet = await sheets(id, params);
    sheetsLoaded.add(id);
    return sheet;
  } finally {
    post({ type: "loaded" });
  }
};

const open = async (data: SessionData, of: Promise<SheetGraph>): Promise<Session> => {
  if (setup === null) throw new Error("A session before the worker's setup");
  const { config, observations: inMemory, tracesOf } = started();
  // Its loaded rows as they are now: no session may use them by the time its sheet has loaded.
  const wires = wiresById.get(data.wires);
  if (wires === undefined) throw new Error(`A session of loaded rows not sent: ${data.wires}`);
  const graph = await of;
  const { spec } = graph;
  const rows = treesOf(spec.tables, wires);
  if (loader === null && spec.tables.some((table) => graph.tableSeriesReads(table.id).length > 0))
    throw new Error("A sheet reading a series, without a loader (see WorkerConfig.series)");
  const { settings, pinned, inputs } = data;
  // A series' newest observation loaded again in another version since it came into memory:
  // forgotten.
  for (const [table, ofTable] of rows)
    for (const read of graph.tableSeriesReads(table))
      for (const row of ofTable.values()) {
        const { observations, newestVersion } = seriesOf(read, row);
        const newest = observations.at(-1);
        if (newest) inMemory.outdate(newest.key, newestVersion);
      }
  const evaluator = new Evaluator({
    graph,
    settings,
    pinned,
    inputs,
    data: data.data,
    unavailable: data.unavailable,
    order: new ObservationOrder(data.observations),
    rows,
    traces: tracesOf(sheetKey(data.sheet)),
    observations: inMemory,
    largeRemembered: config.largeRemembered,
  });
  return { graph, evaluator };
};

/** A slot's value as it crosses to the page (see Wired): one that failed as why it did, a
 * "function" entry's as its code (see shownOf: functions don't cross; calculations read it where it
 * is calculated, see SheetGraph.isLocal). Holding functions still is the sheet's mistake. */
const crossing = (graph: SheetGraph, place: ValuePlace, value: unknown): Wired => {
  if (value instanceof Failed) return wired(value);
  const showing = graph.defOf(place).kind === "function";
  const shown = showing ? shownOf(value) : value;
  if (holdsFunctions(shown))
    throw new Error(
      showing
        ? `${slotKey(place)} holds functions in a Map or a Set: hold them in a record or a list`
        : `${slotKey(place)} holds functions: declare it of the "function" kind`,
    );
  return wired(shown);
};

/** How often values calculated within a part of an item are sent: what a part past its time
 * limit calculated is there (only what it didn't fails, see pool.ts). */
const SEND_EVERY_MS = 50;

/** Values of an item calculated since they were last sent: sent with the part calculated next
 * (see FromWorker's `progress`), and every SEND_EVERY_MS within one (`soon`). */
type Sending = {
  values: [string, Wired][];
  send: (next: string | null) => void;
  soon: (part: string) => void;
};

const sending = (item: number): Sending => {
  let sent = performance.now();
  const out: Sending = {
    values: [],
    send: (next) => {
      post({ type: "progress", item, values: out.values, next });
      out.values = [];
      sent = performance.now();
    },
    soon: (part) => {
      if (out.values.length > 0 && performance.now() - sent >= SEND_EVERY_MS) out.send(part);
    },
  };
  return out;
};

/** A tree's values (see Target): each row's in turn, its clock running for each (see pool.ts),
 * the rows its rows column makes (see TableDef) after it; of a row the filters used in
 * calculations hide (see Evaluator.excluded: neither it nor a row above or under it passes
 * them or is pinned), only those its filters read, its label (it names the row, e.g. in a
 * path) and its rows column (the rows it makes are the table's, whatever passes: see
 * compute/sheet.ts's `full`). */
const tree = (
  session: Session,
  task: Task,
  target: Extract<Target, { kind: "tree" }>,
  needs: Needs,
) => {
  const { evaluator, graph } = session;
  const { table, rows, at } = target;
  const { columns, labels } = graph.tableSpec(table);
  const making = graph.rowsColumnOf(table)?.id;
  const has = new Set(task.has);
  /** Those of a row the page failed, read as failed (see Task.failed). */
  const failAsThePage = (row: string) => {
    for (const column of columns)
      for (const how of evaluator.variants(columnKey(table, column.id))) {
        const failed = task.failed[valueId(row, column.id, how)];
        if (failed) evaluator.fail({ table, column: column.id }, row, at, how, failed);
      }
  };
  for (const row of rows) failAsThePage(row);
  const filtered = new Set(evaluator.filteredColumns(table));
  const out = sending(task.id);
  /** A row's values of the columns `of` picks, its clock running (see pool.ts): those the page
   * has or the attempt sent left out. */
  const calculate = (row: string, of: (column: string) => boolean) => {
    out.send(row);
    for (const column of columns) {
      if (!of(column.id)) continue;
      for (const how of evaluator.variants(columnKey(table, column.id))) {
        const id = valueId(row, column.id, how);
        if (has.has(id)) continue;
        const place = { table, column: column.id };
        const found = needs.attempt(() => evaluator.value(place, row, at, how));
        if (found) {
          out.values.push([id, crossing(graph, place, found.value)]);
          has.add(id);
        }
        out.soon(row);
      }
    }
  };
  // Its rows: those loaded, and after each row those it makes (once its rows column is there).
  const all = [...rows];
  const listed = new Set(rows);
  const addMade = (row: string) => {
    const made = needs.attempt(() => evaluator.make(table, row));
    for (const key of made?.value ?? [])
      if (!listed.has(key)) {
        listed.add(key);
        all.push(key);
        failAsThePage(key);
      }
  };
  if (filtered.size === 0) {
    for (let index = 0; index < all.length; index++) {
      calculate(all[index], () => true);
      addMade(all[index]);
    }
    out.send(null);
    return;
  }
  // Each row's filters' values, its label and its rows column first (the rows it makes are
  // made whether it passes or not: one of them may), then every value of the rows shown: those
  // passing them or pinned, and the rows above and under those (a row's clock running for both,
  // see pool.ts). A row whose filters' values aren't there yet tells nothing until they are.
  const passing: string[] = [];
  for (let index = 0; index < all.length; index++) {
    const row = all[index];
    calculate(row, (column) => filtered.has(column) || column === labels || column === making);
    if (needs.attempt(() => evaluator.unasked(table, row, at))?.value === false) passing.push(row);
    addMade(row);
  }
  const shown = new Set(
    passing.flatMap((row) => [
      row,
      ...(needs.attempt(() => [
        ...evaluator.relatedRows(table, row, "ancestors"),
        ...evaluator.relatedRows(table, row, "descendants"),
      ])?.value ?? []),
    ]),
  );
  for (const row of all) if (shown.has(row)) calculate(row, () => true);
  out.send(null);
};

/** A widget's values (see Target): its one row's (see ONE_ROW), as a tree's, each entry's
 * values it holds (see variantsOf); those the page has or failed as a tree's. */
const widget = (
  session: Session,
  task: Task,
  target: Extract<Target, { kind: "widget" }>,
  needs: Needs,
) => {
  const { evaluator, graph } = session;
  const { id, at } = target;
  const has = new Set(task.has);
  const out = sending(task.id);
  out.send(ONE_ROW);
  for (const entry of graph.widgetSpec(id).entries) {
    const place = { widget: id, entry: entry.id };
    for (const how of evaluator.variants(entryKey(id, entry.id))) {
      const valueOf = valueId(ONE_ROW, entry.id, how);
      const failed = task.failed[valueOf];
      if (failed) evaluator.fail(place, ONE_ROW, at, how, failed);
      if (has.has(valueOf)) continue;
      const found = needs.attempt(() => evaluator.value(place, ONE_ROW, at, how));
      if (found === null) continue;
      out.values.push([valueOf, crossing(graph, place, found.value)]);
      out.soon(ONE_ROW);
    }
  }
  out.send(null);
};

/** The values a ValuesTarget asks for: at each of its observations, outwards from the one the
 * page shows (see ObservationOrder.outwards), each row's slots, its clock running for each row
 * at each (see pool.ts); those the page has or failed as a tree's. Rows made under its tree's
 * are made first (see Evaluator.make): one asked for is there once its maker's rows column is.
 * Of rows gathered (see ValuesTarget), those made under them too, and of each row the columns
 * whose filters are used in calculations first, the others only where it passes them (see
 * Evaluator.excluded). */
const values = (session: Session, task: Task, target: ValuesTarget, needs: Needs) => {
  const { evaluator, graph } = session;
  const { place, slots, gathered } = target;
  const placeOf = (slot: string): ValuePlace =>
    "table" in place ? { table: place.table, column: slot } : { widget: place.widget, entry: slot };
  for (const [id, failed] of Object.entries(task.failed)) {
    const { row, column, how, at } = parseValueAt(id);
    evaluator.fail(placeOf(column), row, at, how, failed);
  }
  const table = "table" in place ? place.table : null;
  let rows = target.rows;
  if (table !== null) {
    const made = new Set<string>();
    for (const top of new Set(rows.map(topKeyOf)))
      for (const row of needs.attempt(() => evaluator.relatedRows(table, top, "descendants"))
        ?.value ?? [])
        made.add(row);
    if (gathered) rows = [...new Set([...rows, ...made])];
  }
  // Those not made yet wait for what their makers need (see Needs).
  const waiting = needs.any();
  const has = new Set(task.has);
  const filtered = new Set(table !== null && gathered ? evaluator.filteredColumns(table) : []);
  const out = sending(task.id);
  const calculate = (row: string, at: string, of: (slot: string) => boolean) => {
    for (const { id: slot, how } of slots) {
      if (!of(slot)) continue;
      const id = valueAt(row, slot, how, at);
      if (has.has(id)) continue;
      const found = needs.attempt(() => evaluator.value(placeOf(slot), row, at, how));
      if (found) {
        out.values.push([id, crossing(graph, placeOf(slot), found.value)]);
        has.add(id);
      }
      out.soon(`${row}@${at}`);
    }
  };
  for (const at of evaluator.order.outwards(target.at, evaluator.current))
    for (const row of rows) {
      if (table !== null && !evaluator.hasRow(table, row)) {
        if (waiting) continue;
        throw new Error(`Values asked for of an unknown row ${table}/${row}`);
      }
      out.send(`${row}@${at}`);
      if (filtered.size === 0) {
        calculate(row, at, () => true);
        continue;
      }
      calculate(row, at, (slot) => filtered.has(slot));
      if (needs.attempt(() => evaluator.excluded(table!, row, at))?.value === false)
        calculate(row, at, (slot) => !filtered.has(slot));
    }
  out.send(null);
};

/** What an item needs loaded: series' observations (kept in memory until it is done). */
const load = async (item: number, needs: Needs) => {
  const wanted = [...new Map(needs.observations.map((one) => [one.key, one])).values()];
  if (loader === null) throw new Error("A series read without a loader (see WorkerConfig.series)");
  started().observations.pin(item, wanted);
  await loader.load(wanted);
};

/** An attempt at an item (see Task): everything it can, then done, or paused with what the
 * rest needs; then the next item. */
const attempt = async (sessionId: string, task: Task) => {
  try {
    const session = await sessions.get(sessionId)?.session;
    if (session === undefined) throw new Error(`An item of an unknown session ${sessionId}`);
    const needs = new Needs();
    const { target } = task;
    session.evaluator.give(task);
    if (target.kind === "tree") tree(session, task, target, needs);
    else if (target.kind === "widget") widget(session, task, target, needs);
    else values(session, task, target, needs);
    const loading = needs.observations.length > 0;
    if (!needs.any()) {
      post({ type: "done", item: task.id });
      started().observations.unpin(task.id);
      return;
    }
    /** Each asked for once (by its key, see wantedKey, rowsAt). */
    const once = <T>(wanted: T[], keyOf: (one: T) => string) => [
      ...new Map(wanted.map((one) => [keyOf(one), one])).values(),
    ];
    post({
      type: "paused",
      item: task.id,
      values: once(needs.values, wantedKey),
      rows: once(needs.rows, rowsAt),
      loading,
    });
    if (loading)
      load(task.id, needs).then(
        () => post({ type: "loaded-data", item: task.id }),
        (error) => {
          post({ type: "failed", item: task.id, message: String(error) });
          started().observations.unpin(task.id);
        },
      );
  } catch (error) {
    // Not a value's failure but the engine's: shown where its values are, not hidden.
    post({ type: "failed", item: task.id, message: String(error) });
    started().observations.unpin(task.id);
  }
};

/** Runs the calculation worker this script is (the app's, see WorkerConfig): to call once, as
 * its script is evaluated. */
export const runWorker = (config: WorkerConfig) => {
  if (running !== null) throw new Error("A worker run twice");
  register(config);
  running = {
    config,
    observations: createObservationStore(config.observationMemory),
    tracesOf: createTraceStores(config),
  };
  scope().addEventListener("message", onMessage);
  // Its own scripts have loaded (its modules evaluated): the next worker may load its own, and
  // it takes its first item.
  post({ type: "loaded" });
  post({ type: "ready" });
};

const onMessage = ({ data: message }: MessageEvent<ToWorker>) => {
  switch (message.type) {
    case "setup": {
      const { config, observations } = started();
      setup = message.setup;
      loader = config.series?.(message.setup.app, observations.sink) ?? null;
      return;
    }
    case "wires":
      wiresById.set(message.wires.id, message.wires.tables);
      return;
    case "drop-wires":
      wiresById.delete(message.id);
      return;
    case "session": {
      const sheet = sheetKey(message.session.sheet);
      // Its sheet's as a session of it still open has it: a setting changed makes a new session.
      const alike = [...sessions.values()].find((one) => one.sheet === sheet && one.graph !== null);
      const graph =
        alike?.graph ?? sheetOf(message.session.sheet).then((def) => new SheetGraph(specOf(def)));
      const opened: Opened = { sheet, graph, session: open(message.session, graph) };
      // A failure is the items' (see attempt), not unhandled where none comes.
      graph.catch(() => {
        opened.graph = null;
      });
      opened.session.catch(() => {});
      sessions.set(message.session.id, opened);
      return;
    }
    case "close":
      sessions.delete(message.session);
      return;
    case "item":
      void attempt(message.session, message.task).finally(() => post({ type: "ready" }));
      return;
    case "drop":
      started().observations.unpin(message.item);
      return;
    case "load":
      turns.shift()?.();
  }
};
