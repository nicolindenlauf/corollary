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
import { type QueryClient, QueryObserver } from "@tanstack/query-core";
import { ChosenHandle } from "./chosen.ts";
import type { Pool } from "../compute/pool.ts";
import { sheetKey, type SheetRequest } from "../compute/protocol.ts";
import { type Calculations, Sheet } from "../compute/sheet.ts";

import { rowsQuery } from "../data/rows.ts";
import { type Sockets, socketsOf } from "../data/sockets.ts";
import { SheetGraph } from "../engine/graph.ts";

import { calcPinsOf, calcSettingsOf, inputsOf } from "../engine/settings.ts";
import type { CalcSettings } from "../engine/settings.ts";
import { type RowTree, treesOf } from "../engine/tree.ts";
import { Emitter } from "./handle.ts";
import { HistoryHandleImpl } from "./history.ts";
import { TableHandleImpl } from "./table.ts";
import { sheetTemplates } from "./templates.ts";
import { WidgetHandleImpl } from "./widget.ts";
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
  /** How often the viewer asked to calculate again what the engine failed on: each time a new
   * sheet, in a new session. */
  renewals: number;
};

/** A query of what a sheet loads, by its key (see rows.ts). */
type Loading<T> = QueryObserver<T, Error, T, T, string[]>;

const sameMakings = (a: Makings, b: Makings) =>
  (Object.keys(a) as (keyof Makings)[]).every((part) => a[part] === b[part]);

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

/** Checks a sheet as opening it does, without opening it (e.g. in a test): its reads (each
 * naming something there, none circular, none reading what it can't, see SheetGraph), and the
 * templates it names (see sheetTemplates). Throws on the first it finds wrong. */
export const checkSheet = (sheet: SheetDef, templates: Templates): void => {
  const spec = specOf(sheet);
  new SheetGraph(spec);
  sheetTemplates(spec, templates);
};

/** A sheet's checked graph, for the engine's own (e.g. its arrows): not a part of its surface,
 * where states carry what the app draws. */
export const graphOf = (sheet: SheetHandle): SheetGraph => {
  if (!(sheet instanceof SheetHandleImpl)) throw new Error("A sheet the engine didn't open");
  return sheet.graph;
};

/** Which widgets a sheet's reads of families of widgets read now (see ChosenHandle), for the
 * engine's own (its arrows), as `graphOf`. */
export const chosenOf = (sheet: SheetHandle): ChosenHandle => {
  if (!(sheet instanceof SheetHandleImpl)) throw new Error("A sheet the engine didn't open");
  return sheet.chosen;
};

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
  private readonly rowQueries: Loading<unknown[]>[];
  private readonly dataQueries: { name: string; query: Loading<unknown> }[];
  private readonly events = new Emitter<SheetEvent>();
  /** Told when the sheet calculating now changes: what follows it (histories) follows. */
  private readonly sheets = new Emitter<"sheet">();
  private readonly owner = {
    sheet: () => this.sheet,
    onSheet: (listener: () => void) => this.sheets.on("sheet", listener),
  };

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
  private lastData: { found: unknown[]; data: Record<string, unknown> } | null = null;
  private lastLoaded: Loaded | null = null;

  constructor(engine: EngineParts, request: SheetRequest, def: SheetDef, options: OpenOptions) {
    this.engine = engine;
    this.request = request;
    this.params = request.params;
    this.key = sheetKey(request);
    this.declared = def;
    this.def = specOf(def);
    this.source = options.settings;
    this.observations = options.observations;
    this.graph = new SheetGraph(this.def);
    this.chosen = new ChosenHandle(this.owner, this.graph);
    const templates = sheetTemplates(this.def, engine.config.templates);
    this.sockets = socketsOf(this.def, this.source, options.onRequest);
    const { tables, widgets } = this.def;
    this.tables = new Map(
      tables.map((table) => [
        table.id,
        new TableHandleImpl(
          table.id,
          this.graph,
          this.source,
          this.sockets.table(table.id),
          options.width,
          templates.tables.get(table.id)!,
        ),
      ]),
    );
    this.widgets = new Map(
      widgets.map((widget) => [
        widget.id,
        new WidgetHandleImpl(
          widget.id,
          this.graph,
          this.source,
          this.sockets.widget(widget.id),
          templates.widgets.get(widget.id)!,
        ),
      ]),
    );
    // Each table's rows (and the rows of the table each loaded row gives, see
    // RowsLoader.each), and the sheet's own data that loads, each loaded once opened.
    this.rowQueries = tables.map(
      (table) =>
        new QueryObserver(engine.client, rowsQuery(this.key, table, engine.config.rowsFreshMs)),
    );
    this.dataQueries = Object.entries(def.data).flatMap(([name, data]) =>
      "load" in data
        ? [
            {
              name,
              query: new QueryObserver<unknown, Error, unknown, unknown, string[]>(engine.client, {
                queryKey: ["data", this.key, name],
                queryFn: ({ signal }) => data.load(signal),
              }),
            },
          ]
        : [],
    );
    this.made = this.makings();
    this.sheet = this.sheetOf(this.made);
    this.state = this.stateNow();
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
    new HistoryHandleImpl(this.owner, this.graph, at);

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
      this.sheet = this.sheetOf(this.made);
      this.released = false;
    }
    this.stops = [
      this.source.subscribe(() => this.changed()),
      this.observations.subscribe(() => this.changed()),
      ...this.rowQueries.map((query) => query.subscribe(() => this.changed())),
      ...this.dataQueries.map(({ query }) => query.subscribe(() => this.changed())),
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
      this.sheet = this.sheetOf(made);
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
    const activity =
      next.activity.calculating === previous.activity.calculating &&
      next.activity.downloading === previous.activity.downloading
        ? previous.activity
        : (changed.push("activity"), next.activity);
    const tables =
      JSON.stringify(next.tables) === JSON.stringify(previous.tables)
        ? previous.tables
        : (changed.push("tables"), next.tables);
    const averaged = sameSet(next.averaged, previous.averaged)
      ? previous.averaged
      : (changed.push("averaged"), next.averaged);
    const dataAt =
      next.dataAt?.join(" ") === previous.dataAt?.join(" ")
        ? previous.dataAt
        : (changed.push("dataAt"), next.dataAt);
    if (changed.length === 0) return;
    this.state = { def: previous.def, activity, tables, averaged, dataAt };
    for (const event of changed) this.events.emit(event);
  }

  private stateNow(): SheetState {
    const rows = this.rowQueries.map((query) => query.getCurrentResult());
    const data = this.dataQueries.map(({ query }) => query.getCurrentResult());
    return {
      def: this.declared,
      activity: {
        calculating: this.engine.pool.busy() || this.stale,
        downloading: [...rows, ...data].some((result) => result.isFetching),
      },
      tables: Object.fromEntries(
        this.def.tables.map((table, i) => {
          const { data: loaded, error } = rows[i];
          return [
            table.id,
            { complete: loaded !== undefined, error: error === null ? null : error.message },
          ];
        }),
      ),
      averaged: this.sheet.averagedSlots(),
      dataAt: this.sheet.dataAt(),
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
    const found = this.dataQueries.map(({ query }) => query.getCurrentResult().data);
    const last = this.lastData;
    if (last !== null && found.every((data, i) => data === last.found[i])) return last.data;
    const data = Object.fromEntries(
      Object.entries(this.def.data).map(([name, of]) =>
        "value" in of
          ? [name, of.value]
          : [name, found[this.dataQueries.findIndex((known) => known.name === name)]],
      ),
    );
    this.lastData = { found, data };
    return data;
  }

  /** The rows loaded so far (see Loaded): made anew as any table's load. */
  private loaded(): Loaded {
    const of = this.rowQueries.map((query) => query.getCurrentResult().data);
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

  private sheetOf(made: Makings): Sheet {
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
        observations: made.observations,
        wires: made.loaded.sent.id,
      },
      wires: made.loaded.sent,
      rows: made.loaded.rows,
      complete: made.loaded.complete,
      renew: () => this.renew(),
    });
  }
}
