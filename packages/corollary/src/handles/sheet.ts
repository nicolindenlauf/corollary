/**
 * A sheet opened (see handle.ts, Engine.open): a sheet as the viewer's settings have it, its
 * tables' rows and its own data loaded (see rows.ts, SheetDef.data), with its tables', widgets' and
 * values' histories' handles, each following the sheet calculating now.
 *
 * It follows the settings in the background: a change calculations read (see calcSettingsOf)
 * makes the sheet calculating with it a moment later (several changes at once, once), so what
 * shows the setting (an input) shows it at once; a change they don't read (a filter only
 * hiding rows) makes none. A sheet is made anew too as rows or data load, and when the viewer
 * asks to calculate again what the engine failed on (see Sheet.retry).
 *
 * It loads, follows the settings and holds its sheet while retained (see `retain`).
 */
import type {
  HistoryHandle,
  HistoryTarget,
  LoadState,
  Observations,
  ObservationsSource,
  OpenOptions,
  PageConfig,
  SettingsSource,
  SheetDef,
  SheetEvent,
  SheetHandle,
  SheetState,
  TableHandle,
  Templates,
  WidgetHandle,
} from "../api.ts";
import type { QueryClient } from "@tanstack/query-core";
import type { CellOwner } from "./cell.ts";
import { ChosenHandle } from "./chosen.ts";
import { LastValues } from "./last.ts";
import type { Pool } from "../compute/pool.ts";
import { sheetKey, type SheetRequest } from "../compute/protocol.ts";
import { type Calculations, type Listed, Sheet } from "../compute/sheet.ts";

import { type Loads, loadStateOf } from "../data/loads.ts";
import { type Sockets, socketsOf } from "../data/sockets.ts";
import type { Unavailable } from "../engine/failed.ts";
import { SheetGraph } from "../engine/graph.ts";

import { calcPinsOf, calcSettingsOf, inputsOf } from "../engine/settings.ts";
import type { CalcSettings } from "../engine/settings.ts";
import { type RowTree, treesOf } from "../engine/tree.ts";
import { Emitter, sameJson } from "./handle.ts";
import { HistoryHandleImpl } from "./history.ts";
import { TableHandleImpl, type TableStart } from "./table.ts";
import { sheetTemplates } from "./templates.ts";
import { WidgetHandleImpl, type WidgetStart } from "./widget.ts";
import { specOf, type SheetSpec } from "../engine/spec.ts";

/** Sheets made so far, each a session of the workers (see SessionData), and loads of a page's
 * rows sent to them (see Wires). */
let sessions = 0;
let loads = 0;

/** What an engine opens its sheets with (see Engine): its config, its workers, its query cache
 * (see data/page-client.ts), and what it is calculating (see Calculations). */
export type EngineParts = {
  config: PageConfig;
  pool: Pool;
  client: QueryClient;
  calculations: Calculations;
};

/** The rows loaded, as the workers get them: by table, under an id of their own (see Wires);
 * each table's in their tree; and the tables whose rows have loaded. */
type Loaded = {
  of: (unknown[] | undefined)[];
  sent: { id: string; tables: Record<string, unknown[]> };
  rows: Map<string, RowTree>;
  complete: ReadonlySet<string>;
};

/** What a sheet is made of: each part the same object while it stays the same. */
type Makings = {
  /** Its observations, and the current one (see Observations). */
  observations: Observations;
  settings: CalcSettings;
  pins: Record<string, string[]>;
  inputs: Record<string, unknown>;
  data: Record<string, unknown>;
  loaded: Loaded;
  /** The rows and data that couldn't be loaded, and why. */
  unavailable: Unavailable;
  /** How often the viewer asked to calculate again what the engine failed on: each time a new
   * sheet, in a new session. */
  renewals: number;
};

/** What a sheet starts from where it replaces another (see OpenOptions.replaces): what its page
 * showed last, copied, as nothing is kept of the other: what its values were (see LastValues), of
 * the slots both draw alike, of the rows it has; those its rows columns made (see
 * Sheet.listings); and what each table and widget starts from. */
type SheetStart = {
  last: LastValues;
  rows: ReadonlyMap<string, Listed>;
  tables: ReadonlyMap<string, TableStart>;
  widgets: ReadonlyMap<string, WidgetStart>;
};

const sameMakings = (a: Makings, b: Makings) =>
  (Object.keys(a) as (keyof Makings)[]).every((part) => a[part] === b[part]);

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

/** Why those of `loads` that couldn't be loaded aren't there (see Unavailable). */
const reasonsOf = (loads: Record<string, LoadState>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(loads).flatMap(([id, { complete, error }]) =>
      complete || error === null ? [] : [[id, error]],
    ),
  );

/** Checks a sheet as opening it does, without opening it (e.g. in a test): its reads (each
 * naming something there, none circular, none reading what it can't, see SheetGraph), and the
 * templates it names (see sheetTemplates). Throws on the first it finds wrong. */
export const checkSheet = (sheet: SheetDef, templates: Templates): void => {
  const spec = specOf(sheet);
  new SheetGraph(spec);
  sheetTemplates(spec, templates);
};

/** What draws a slot's values takes them as: of their kind, with a detail or without, with their
 * fields. */
const drawnAs = (graph: SheetGraph, slot: string): string => {
  const { kind, detail, fields } = graph.defOf(graph.slotOf(slot));
  return JSON.stringify([
    kind,
    detail !== undefined,
    fields?.map((field) => [field.id, field.kind]),
  ]);
};

/** A sheet's handle as the engine made it. */
const ownOf = (sheet: SheetHandle): SheetHandleImpl => {
  if (!(sheet instanceof SheetHandleImpl)) throw new Error("A sheet the engine didn't open");
  return sheet;
};

/** A sheet's checked graph, for the engine's own (e.g. its arrows): not a part of its surface,
 * where states carry what the app draws. */
export const graphOf = (sheet: SheetHandle): SheetGraph => ownOf(sheet).graph;

/** Which widgets a sheet's reads of families of widgets read now (see ChosenHandle), for the
 * engine's own (its arrows), as `graphOf`. */
export const chosenOf = (sheet: SheetHandle): ChosenHandle => ownOf(sheet).chosen;

export class SheetHandleImpl implements SheetHandle {
  readonly graph: SheetGraph;
  readonly chosen: ChosenHandle;
  private readonly engine: EngineParts;
  /** Which sheet it is (see SheetLoader), its key (see sheetKey), and its definition. */
  private readonly request: SheetRequest;
  readonly params: unknown;
  private readonly key: string;
  private readonly def: SheetSpec;
  /** The sheet as declared (see SheetState.def). */
  private readonly declared: SheetDef;
  private readonly source: SettingsSource;
  private readonly observations: ObservationsSource;
  private readonly sockets: Sockets;
  private readonly tables: Map<string, TableHandleImpl>;
  private readonly widgets: Map<string, WidgetHandleImpl>;
  private readonly loads: Loads;
  private readonly events = new Emitter<SheetEvent>();
  /** Told when the sheet calculating now changes: what follows it (histories) follows. */
  private readonly sheets = new Emitter<"sheet">();
  private readonly owner: CellOwner;

  /** The sheet calculating now, and what it was made of. */
  private sheet: Sheet;
  private made: Makings;
  /** Whether it was let go of (closed): a sheet opened again is made anew. */
  private released = false;
  /** Whether the settings or the rows changed since it was made, in ways it calculates with. */
  private stale = false;
  private state: SheetState;
  private retained = 0;
  private open = false;
  private stops: (() => void)[] = [];
  private remaking: ReturnType<typeof setTimeout> | null = null;
  private renewals = 0;
  /** Each part of what a sheet is made of as last worked out, with the JSON it was made of. */
  private readonly stable = new Map<string, { key: string; value: unknown }>();
  /** The sheet's own data as last worked out (see `data`), of what its queries had then. */
  private lastData: { found: Map<string, unknown>; data: Record<string, unknown> } | null = null;
  private lastLoaded: Loaded | null = null;

  constructor(
    engine: EngineParts,
    request: SheetRequest,
    def: SheetDef,
    loads: Loads,
    options: OpenOptions,
  ) {
    this.engine = engine;
    this.loads = loads;
    this.request = request;
    this.params = request.params;
    this.key = sheetKey(request);
    this.declared = def;
    this.def = specOf(def);
    this.source = options.settings;
    this.observations = options.observations;
    this.graph = new SheetGraph(this.def);
    // All it takes of the sheet replaced. (A function made here naming that one would keep it, and
    // with it the one it replaced, and so on.)
    const from = options.replaces === null ? null : ownOf(options.replaces).handOver(this);
    this.owner = {
      sheet: () => this.sheet,
      onSheet: (listener) => this.sheets.on("sheet", listener),
      last: from?.last ?? new LastValues(),
    };
    this.chosen = new ChosenHandle(this.owner, this.graph);
    const templates = sheetTemplates(this.def, engine.config.templates);
    this.sockets = socketsOf(this.def, this.source, options.onRequest);
    this.made = this.makings();
    this.sheet = this.sheetOf(this.made, from?.rows ?? new Map());
    this.tables = new Map();
    for (const { id } of this.def.tables)
      this.tables.set(
        id,
        new TableHandleImpl(
          id,
          this.graph,
          this.source,
          this.sockets.table(id),
          this.owner.last,
          options.width,
          templates.tables.get(id)!,
          this.sheet.loadsOf({ table: id }),
          from?.tables.get(id) ?? null,
        ),
      );
    this.widgets = new Map();
    for (const { id } of this.def.widgets)
      this.widgets.set(
        id,
        new WidgetHandleImpl(
          id,
          this.graph,
          this.source,
          this.sockets.widget(id),
          this.owner.last,
          templates.widgets.get(id)!,
          this.sheet.loadsOf({ widget: id }),
          from?.widgets.get(id) ?? null,
        ),
      );
    this.state = this.stateNow();
  }

  /** What `to`, replacing it, starts from. */
  private handOver(to: SheetHandleImpl): SheetStart {
    const { request, graph, tables, widgets } = this;
    if (to.request.id !== request.id)
      throw new Error(`The sheet ${to.request.id} can't go on from another: ${request.id}`);
    const own = new Set(graph.slotKeys());
    const alike = to.graph
      .slotKeys()
      .filter((slot) => own.has(slot) && drawnAs(graph, slot) === drawnAs(to.graph, slot));
    return {
      last: this.owner.last.of(alike, (slot, row) => {
        const place = graph.slotOf(slot);
        return "widget" in place || tables.get(place.table)!.has(row);
      }),
      rows: this.sheet.listings(),
      tables: new Map([...tables].map(([id, table]) => [id, table.handOver()])),
      widgets: new Map([...widgets].map(([id, widget]) => [id, widget.handOver()])),
    };
  }

  readonly get = () => this.state;
  readonly on = this.events.on;
  readonly subscribe = this.events.subscribe;

  readonly table = (id: string): TableHandle => {
    const handle = this.tables.get(id);
    if (handle === undefined) throw new Error(`Unknown table ${id}`);
    return handle;
  };

  readonly widget = (id: string): WidgetHandle => {
    const handle = this.widgets.get(id);
    if (handle === undefined) throw new Error(`Unknown widget ${id}`);
    return handle;
  };

  readonly history = (at: HistoryTarget): HistoryHandle =>
    new HistoryHandleImpl(
      this.owner,
      this.graph,
      at,
      "widget" in at
        ? this.widget(at.widget).cell(at.entry)
        : this.table(at.table).cell(at.row, at.column),
    );

  readonly setAutoHide = (on: boolean) => this.sockets.setAutoHide(on);

  // ---------------------------------------------------------------------- its life

  readonly retain = () => {
    this.retained++;
    if (!this.open) this.start();
  };

  readonly release = () => {
    this.retained--;
    setTimeout(() => {
      if (this.retained === 0 && this.open) this.stop();
    });
  };

  private start() {
    this.open = true;
    if (this.released) {
      this.made = this.makings();
      this.sheet = this.sheetOf(this.made, this.sheet.listings());
      this.released = false;
    }
    this.stops = [
      this.source.subscribe(() => this.changed()),
      this.observations.subscribe(() => this.changed()),
      ...this.queries().map((query) => query.subscribe(() => this.changed())),
      this.engine.pool.subscribe(() => this.update()),
      // What took too long, calculated again by the new time limit (see PageConfig.workers).
      this.engine.config.workers.timeLimit.subscribe(() => this.sheet.retryTimedOut()),
    ];
    this.sheet.retain();
    for (const handle of this.handles()) handle.attach(this.sheet);
    this.sheets.emit("sheet");
    // What arrived since it was made (e.g. rows the cache had).
    this.changed();
  }

  private stop() {
    this.open = false;
    if (this.remaking !== null) clearTimeout(this.remaking);
    this.remaking = null;
    for (const stop of this.stops) stop();
    this.stops = [];
    for (const handle of this.handles()) handle.detach();
    this.sheet.release();
    this.released = true;
  }

  private handles() {
    return [...this.tables.values(), ...this.widgets.values()];
  }

  private queries() {
    return [...this.loads.rows, ...this.loads.data.values()];
  }

  // ---------------------------------------------------------------------- following changes

  /** The settings, observations, rows or data changed: a sheet is made of them a moment later
   * where it calculates with what changed. */
  private changed() {
    this.stale = !sameMakings(this.makings(), this.made);
    if (this.stale && this.remaking === null)
      this.remaking = setTimeout(() => {
        this.remaking = null;
        this.remake();
      });
    this.update();
  }

  /** Makes the sheet of the settings, rows and data as they are now, where they changed: every
   * handle follows it, and the one before is let go of. */
  private remake() {
    if (!this.open) return;
    const made = this.makings();
    if (!sameMakings(made, this.made)) {
      const previous = this.sheet;
      this.made = made;
      this.sheet = this.sheetOf(made, previous.listings());
      this.sheet.retain();
      for (const handle of this.handles()) {
        handle.detach();
        handle.attach(this.sheet);
      }
      this.sheets.emit("sheet");
      previous.release();
    }
    this.stale = false;
    this.update();
  }

  /** How often the viewer asked to calculate again what the engine failed on (see
   * Sheet.retry): a new sheet, in a new session. */
  private renew() {
    this.renewals++;
    this.changed();
  }

  /** Works its state out again, telling what changed. */
  private update() {
    const previous = this.state;
    const next = this.stateNow();
    const changed: SheetEvent[] = [];
    /** A part of it: the one before where that is the same, else told. */
    const part = <K extends SheetEvent>(
      key: K,
      same: (a: SheetState[K], b: SheetState[K]) => boolean = sameJson,
    ): SheetState[K] => {
      if (same(next[key], previous[key])) return previous[key];
      changed.push(key);
      return next[key];
    };
    const state: SheetState = {
      def: previous.def,
      activity: part("activity"),
      tables: part("tables"),
      data: part("data"),
      averaged: part("averaged", sameSet),
      dataAt: part("dataAt"),
    };
    if (changed.length === 0) return;
    this.state = state;
    for (const event of changed) this.events.emit(event);
  }

  private stateNow(): SheetState {
    return {
      def: this.declared,
      activity: {
        calculating: this.engine.pool.busy() || this.stale,
        downloading: this.queries().some((query) => query.getCurrentResult().isFetching),
      },
      ...this.loadStates(),
      averaged: this.sheet.averagedSlots(),
      dataAt: this.sheet.dataAt(),
    };
  }

  /** Each table's rows, and its own data, as loaded (see SheetState). */
  private loadStates(): Pick<SheetState, "tables" | "data"> {
    const { rows, data } = this.loads;
    return {
      tables: Object.fromEntries(
        this.def.tables.map((table, i) => [table.id, loadStateOf(rows[i])]),
      ),
      data: Object.fromEntries(
        Object.keys(this.def.data).map((name) => [name, loadStateOf(data.get(name))]),
      ),
    };
  }

  // ---------------------------------------------------------------------- making sheets

  /** What a sheet would be made of now. */
  private makings(): Makings {
    const settings = this.source.get();
    // What it calculates with (see calcSettingsOf), the rows pinned it calculates with, and
    // what is entered into the values reading inputs.
    const calculated = this.same("settings", calcSettingsOf(settings, this.graph));
    return {
      observations: this.same("observations", this.observations.get()),
      settings: calculated,
      pins: this.same("pins", calcPinsOf(settings, calculated)),
      inputs: this.same("inputs", inputsOf(settings)),
      data: this.data(),
      loaded: this.loaded(),
      unavailable: this.same("unavailable", this.unavailable()),
      renewals: this.renewals,
    };
  }

  /** `value`, or the one last given as `part` where its JSON is the same. */
  private same<T>(part: string, value: T): T {
    const key = JSON.stringify(value);
    const last = this.stable.get(part);
    if (last?.key === key) return last.value as T;
    this.stable.set(part, { key, value });
    return value;
  }

  /** The sheet's own data (see SheetDef.data), by name: undefined until it has loaded. */
  private data(): Record<string, unknown> {
    const found = new Map(
      [...this.loads.data].map(([name, query]) => [name, query.getCurrentResult().data]),
    );
    const last = this.lastData;
    if (last !== null && [...found].every(([name, data]) => data === last.found.get(name)))
      return last.data;
    const data = Object.fromEntries(
      Object.entries(this.def.data).map(([name, of]) => [
        name,
        "value" in of ? of.value : found.get(name),
      ]),
    );
    this.lastData = { found, data };
    return data;
  }

  /** The rows and data that couldn't be loaded, and why. */
  private unavailable(): Unavailable {
    const { tables, data } = this.loadStates();
    return { tables: reasonsOf(tables), data: reasonsOf(data) };
  }

  /** The rows loaded so far (see Loaded): made anew as any table's load. */
  private loaded(): Loaded {
    const of = this.loads.rows.map((query) => query.getCurrentResult().data);
    const last = this.lastLoaded;
    if (last !== null && of.every((rows, i) => rows === last.of[i])) return last;
    const { tables } = this.def;
    const sent = {
      id: `${this.key}:rows#${++loads}`,
      tables: Object.fromEntries(tables.map((table, i) => [table.id, of[i] ?? []])),
    };
    const loaded = {
      of,
      sent,
      rows: treesOf(tables, sent.tables),
      complete: new Set(tables.filter((_table, i) => of[i] !== undefined).map((t) => t.id)),
    };
    this.lastLoaded = loaded;
    return loaded;
  }

  /** A sheet of what it is made of, after one listing its rows so (see SheetInput.before). */
  private sheetOf(made: Makings, before: ReadonlyMap<string, Listed>): Sheet {
    const { graph, key } = this;
    return new Sheet({
      client: this.engine.client,
      calculations: this.engine.calculations,
      pool: this.engine.pool,
      config: this.engine.config,
      page: key,
      graph,
      session: {
        id: `${key}#${++sessions}`,
        sheet: this.request,
        settings: made.settings,
        pinned: made.pins,
        inputs: made.inputs,
        data: made.data,
        unavailable: made.unavailable,
        observations: made.observations,
        wires: made.loaded.sent.id,
      },
      wires: made.loaded.sent,
      rows: made.loaded.rows,
      complete: made.loaded.complete,
      before,
      renew: () => this.renew(),
    });
  }
}
