/**
 * A page's values as the page shows them, read as it draws. Every value on the page is
 * calculated, by the workers (see pool.ts), in items (see protocol.ts's Target): each tree of a
 * table's rows, each widget (its one row), at the observation values are shown at; what is on
 * screen first (see PRIORITY). What reads a value gets it once it is there, PENDING until then,
 * and is drawn again when it arrives (and nothing else, see Topic). Reading starts no
 * calculation, but of a chart's other observations; what an item needs is added just before it
 * (the widgets whose entries it reads, the trees whose rows it reads, see `dep`), and given to
 * it value by value as they arrive (see `ready`). At other observations than the one the page
 * shows, an item is only the values asked for (a chart's, those a calculation reads there, see
 * ValuesTarget): demanded, as Adapton (Hammer et al. 2014) calculates only what is demanded.
 *
 * Each item's data is a query of its engine's query cache, kept while a sheet reads it (a query
 * observer per item) and a while after (PageConfig.valueGcMs), filled as its values arrive;
 * its key names everything its values depend on at each of its observations (see
 * value-keys.ts: a deep constructive trace, Mokhov et al. 2018, §4.2.4), so they never change
 * under it. One calculation serves every sheet and item of its engine needing it (see
 * Calculations): a new sheet (new settings, inputs or rows, see handles/sheet.ts) finds every
 * item it didn't change, and of those it did, the values it didn't (see `seed`; a
 * ValuesTarget's, the workers find, see worker/traces.ts).
 *
 * Nothing is calculated here: what the page works out itself is which items there are (its
 * tables' trees, of their rows' data, see `trees`), which rows their rows columns made (see
 * `full`), which observations a value has (see changeDates), and which rows a filter used in
 * calculations leaves out of what reads a table's rows (see `gather`).
 */
import type { ItemLoads, Observed, PageConfig } from "../api.ts";
import { type Query, type QueryClient, QueryObserver } from "@tanstack/query-core";
import { Failed } from "../engine/failed.ts";
import { columnMatches } from "../engine/filters.ts";
import { type SheetGraph, slotKey, type ValuePlace } from "../engine/graph.ts";
import { cellOrigin, columnKey, entryKey, ONE_ROW } from "../engine/keys.ts";
import { tellAll } from "../engine/listeners.ts";
import {
  averagedSlots,
  calcVariant,
  type How,
  shownVariant,
  variantsOf,
} from "../engine/averages.ts";
import type { CalcSettings } from "../engine/settings.ts";
import { type TreeParts, hash, ValueKeys } from "../engine/value-keys.ts";
import { type RowTree, topKeyOf } from "../engine/tree.ts";
import { changeDatesOf, ObservationOrder } from "../engine/observations.ts";
import { seriesOf } from "../engine/reads.ts";
import type { Item, ItemListener, Pool } from "./pool.ts";

import {
  type FailedData,
  type GatheredRow,
  parseId,
  parseValueAt,
  rowsAt,
  type SessionData,
  type Target,
  valueAt,
  valueId,
  type ValuesTarget,
  type WantedRows,
  type WantedValue,
  wantedKey,
  type Wired,
  type Wires,
} from "./protocol.ts";

/** A value not calculated yet: the page drawn again when it is. */
export const PENDING = Symbol("pending");

/** Where items go in the queue (see pool.ts), lower first: an open chart's observations,
 * outwards from the current one (see ObservationOrder.outwardRank: up to two of each of the
 * sheet's observations), what is on screen (the widget cards in view, then the rows drawn, those
 * of open trees, top first), then the rest, nearest to what is on screen first (a closed tree
 * drawn first of all: opening it moves it up; widgets and rows of tables not yet told of, in
 * their order). What an item needs goes just before it (see `dep`). */
const PRIORITY = { chart: -1e9, screen: -2e6, rest: 0 };

/** Whether a value of an item failed for `reason` (see FailedData), its own or one it read. */
const failedFor = (value: Wired, reason: FailedData["reason"]) =>
  "failed" in value && value.failed.reason === reason;

/** Each failure decoded, once: a value read again is the same (see useSyncExternalStore). */
const failures = new WeakMap<object, Failed>();

/** A value as it crossed (see unwired), a failure the same object each time it is read. */
const decode = (wired: Wired): unknown => {
  if (!("failed" in wired)) return wired.value;
  let failed = failures.get(wired);
  if (failed === undefined) {
    failed = Failed.of(wired.failed);
    failures.set(wired, failed);
  }
  return failed;
};

/** An item's data in the query cache: its values so far by valueId (a ValuesTarget's by
 * valueAt), their ids in the order they arrived (what a sheet reading it is told of, see
 * `arrive`), what they depend on (see `seed`; none of a ValuesTarget's), and whether it is
 * complete. A value never changes once there (its item's key names everything it depends on):
 * each arriving is added to the same values and log, its data a new object only to tell its
 * readers. */
type ItemData = {
  values: Record<string, Wired>;
  log: string[];
  parts: TreeParts | null;
  complete: boolean;
};

/** An item as a sheet knows it. */
type SheetItem = {
  queryKey: unknown[];
  hash: string;
  target: Target;
  /** Which worker calculates it (see pool.ts's Item): a tree's at an observation, a
   * ValuesTarget's of a tree or widget and a partition of the observations (see partitionOf);
   * null: any worker may. */
  affinity: string | null;
  parts: TreeParts | null;
};

/** A list's members by what `keyOf` gives each, in their order. */
const groupBy = <T>(list: readonly T[], keyOf: (one: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const one of list) {
    const key = keyOf(one);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [one]);
    else group.push(one);
  }
  return groups;
};

/** An item being calculated: once for every sheet and item wanting it (with the place each
 * wants it at: it goes at the first of them), let go of once none does. */
type Calculation = {
  /** The page it is of (see SheetInput.page). */
  page: string;
  promise: Promise<ItemData>;
  /** The workers calculating it, and its place in their queue. */
  pool: Pool;
  queued: Item | null;
  wanters: Map<object, number>;
  /** The items it needs (see `dep`), by hash. */
  deps: Set<string>;
  /** What to let go of once it ends (e.g. what `gather` listens to). */
  releases: (() => void)[];
  drop: () => void;
};

/** Where a calculation goes: at the first place any of its wanters wants it, and what it needs
 * just before it. */
const priorityOf = ({ wanters }: Calculation) => {
  // One read by every row of a long table has as many wanters: too many to spread.
  let first = Infinity;
  for (const priority of wanters.values()) first = Math.min(first, priority);
  return first;
};

/** What an item's key names but what hides its rows (see Sheet.hiding) and what it depends on
 * (see treeItem, widgetItem): a table's tree or a widget at an observation. Items alike in it are
 * of the same values, of sheets before and after a change (see Sheet.seed). */
const placeOf = (queryKey: readonly unknown[]) => JSON.stringify(queryKey.slice(0, 6));

/** Items' queries of one place (see placeOf), by a column and what it depends on (see alikeBy). */
type Alike = Map<string, Set<Query>>;

/** What items sharing a column's values are kept by: the column, and what it depends on
 * (`part`, see TreeParts). */
const alikeBy = (column: string, part: string) => `${column}\u0000${part}`;

/** The items an engine is calculating (see createEngine), each once for every sheet and item
 * wanting it, by its query's hash; who waits for values of an item to arrive (see Sheet.ready),
 * told whenever its query in `client`, the engine's query cache, changes; and the trees' and
 * widgets' queries there by place and by what each of their columns depends on (see TreeParts):
 * where a new item finds the values it doesn't have to calculate (see Sheet.seed), however many
 * there were before it. */
export class Calculations {
  readonly running = new Map<string, Calculation>();
  readonly waiters = new Map<string, Set<() => void>>();
  private readonly places = new Map<string, Alike>();
  /** Where each query is in `places`. */
  private readonly kept = new Map<Query, { place: string; columns: string[] }>();

  constructor(client: QueryClient) {
    client.getQueryCache().subscribe(({ type, query }) => {
      if (type === "removed") this.forget(query);
      else if (!this.kept.has(query)) this.keep(query);
      for (const waiter of this.waiters.get(query.queryHash) ?? []) waiter();
    });
  }

  /** Keeps a query by what its columns depend on, once its data says it (see ItemData). */
  private keep(query: Query) {
    if (query.queryKey[0] !== "item") return;
    const parts = (query.state.data as ItemData | undefined)?.parts;
    if (parts === undefined || parts === null) return;
    const place = placeOf(query.queryKey);
    const columns = Object.entries(parts.columns).map(([column, part]) => alikeBy(column, part));
    this.kept.set(query, { place, columns });
    let there = this.places.get(place);
    if (there === undefined) this.places.set(place, (there = new Map()));
    for (const column of columns) {
      const queries = there.get(column);
      if (queries === undefined) there.set(column, new Set([query]));
      else queries.add(query);
    }
  }

  private forget(query: Query) {
    const kept = this.kept.get(query);
    if (kept === undefined) return;
    this.kept.delete(query);
    const there = this.places.get(kept.place)!;
    for (const column of kept.columns) {
      const queries = there.get(column)!;
      queries.delete(query);
      if (queries.size === 0) there.delete(column);
    }
    if (there.size === 0) this.places.delete(kept.place);
  }

  /** The items in the query cache of the same place as `item` (see placeOf); none where there
   * are none. */
  alike(item: SheetItem): Alike | undefined {
    return this.places.get(placeOf(item.queryKey));
  }

  /** Gives a calculation its place in the queue, and what it needs theirs, each once: items
   * may need each other (a tree a widget, the widget the tree's other values). */
  reprioritize(calculation: Calculation, visited = new Set<Calculation>()) {
    if (visited.has(calculation)) return;
    visited.add(calculation);
    const priority = priorityOf(calculation);
    if (calculation.queued) calculation.pool.prioritize(calculation.queued, priority);
    for (const dep of calculation.deps) {
      const needed = this.running.get(dep);
      if (needed === undefined) continue;
      needed.wanters.set(calculation, priority - 0.5);
      this.reprioritize(needed, visited);
    }
  }

  unwant(hash: string, wanter: object) {
    const calculation = this.running.get(hash);
    if (calculation === undefined || !calculation.wanters.delete(wanter)) return;
    if (calculation.wanters.size === 0) calculation.drop();
    else this.reprioritize(calculation);
  }
}

/** What a sheet is made of (see handles/sheet.ts). */
type SheetInput = {
  /** Its engine's query cache, and what it is calculating (see Calculations). */
  client: QueryClient;
  calculations: Calculations;
  /** The workers calculating it (see pool.ts). */
  pool: Pool;
  config: Pick<PageConfig, "valueGcMs">;
  /** Its key (see sheetKey). */
  page: string;
  graph: SheetGraph;
  session: SessionData;
  /** The loaded rows its tables' rows come from (see Wires). */
  wires: Wires;
  /** Each table's rows as loaded, in their tree. */
  rows: ReadonlyMap<string, RowTree>;
  /** Tables whose rows have loaded: what reads the rows of others waits, or fails (see `waits`). */
  complete: ReadonlySet<string>;
  /** The rows of each table with a rows column as the page listed them last (see
   * Sheet.listings): those a row made stay until what it makes now is there (see
   * Sheet.listed). */
  before: ReadonlyMap<string, Listed>;
  /** Makes the sheet anew, in a new session (see Sheet.retry): its host's. */
  renew: () => void;
};

/** What a part of the page is drawn again on when a value of it arrives (see
 * Sheet.subscribeTo): one value (see Sheet.cellTopic), the values of a column the page shows now
 * (see columnTopic), or every value (ALL). */
export type Topic = string;

/** The topic of a column's values as the page shows them now: what a table's rows are worked
 * out from (its sorting, filters, nesting) is drawn again on. */
export const columnTopic = (table: string, column: string): Topic =>
  `column:${columnKey(table, column)}`;

/** The topic of every value. */
const ALL: Topic = "all";

const cellTopicOf = (place: ValuePlace, rowKey: string, at: string): Topic =>
  `cell:${slotKey(place)}/${rowKey}@${at}`;

/** A value's history as its chart shows it (see Sheet.shownHistory). */
export type ShownHistory = {
  observations: Observed<unknown>[];
  complete: boolean;
};

/** A table's trees (see protocol.ts's Target), of the rows loaded: its rows nested under no
 * other, each with every row under it, in their order; each row of a table not nested a tree of
 * its own. */
type Trees = { roots: string[]; rowsOf: Map<string, string[]>; rootOf: Map<string, string> };

/** An item a sheet reads: observed (its query kept) while the sheet is held, its data as last
 * told, and the place the sheet wants it at. */
type Used = {
  item: SheetItem;
  observer: QueryObserver<ItemData>;
  unsubscribe: (() => void) | null;
  data: ItemData | undefined;
  /** How far into its data's log it has been told (see `arrive`). */
  read: number;
  priority: number;
};

/** A table's rows in their tree, with those its rows column made, and which each row made. */
export type Listed = { tree: RowTree; byMaker: Map<string, string[]> };

/** A table's rows, those its rows column made among them as far as known (see Sheet.full): the
 * tree each made row is in (its maker's, see Trees), the rows made in each tree, and by tree the
 * rows whose rows column isn't there yet (more may be made); grown as their rows columns arrive
 * (a value never changes once there, see `grow`). */
type Full = Listed & {
  made: Map<string, string>;
  byRoot: Map<string, string[]>;
  waiting: Map<string, string[]>;
};

/** Adds the rows a row makes to a table's, under it (see RowTree.add): their keys; none where
 * they can't be added (the workers fail on them, see Evaluator.make). */
const addMade = ({ tree, byMaker }: Listed, maker: string, rows: readonly unknown[]): string[] => {
  let keys: string[];
  try {
    keys = tree.add(rows, maker);
  } catch {
    return [];
  }
  if (keys.length > 0) byMaker.set(maker, keys);
  return keys;
};

export class Sheet {
  readonly graph: SheetGraph;
  /** Its observations (see Observations), and the one its values are shown at. */
  readonly order: ObservationOrder;
  readonly current: string;
  readonly settings: CalcSettings;
  private readonly input: SheetInput;
  private readonly keys: ValueKeys;
  /** The items it knows, by what each is (see `known`), and those it reads (see `use`), by
   * their query's hash; those to observe once it is held. */
  private readonly items = new Map<string, SheetItem>();
  private readonly used = new Map<string, Used>();
  private readonly toSubscribe: Used[] = [];
  /** How often a value of each topic (see Topic) has arrived, who is told when one does, and
   * the topics of the values arrived since the page was last told. */
  private readonly versions = new Map<string, number>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly arrived = new Set<Topic>();
  private bumping = false;
  /** Each table's rows whose values at the observation the page shows arrived, as they did
   * (see arrivedRows). */
  private readonly arrivals = new Map<string, string[]>();
  /** Its values' change dates (see changeDates), as of the rows made then (see `grow`). */
  private dates: { grown: number; of: (place: ValuePlace, rowKey: string) => string[] } | undefined;
  /** How many of the page's mounts hold it (see `retain`), whether its session is open in the
   * workers, whether it is gone, whether its items are listed, and how many calculations it
   * started that haven't ended (its session stays open while they run, see closeIfGone). */
  private retained = 0;
  private opened = false;
  private disposed = false;
  private populated = false;
  private active = 0;

  constructor(input: SheetInput) {
    this.input = input;
    this.graph = input.graph;
    this.order = new ObservationOrder(input.session.observations);
    this.current = this.order.current;
    this.settings = input.session.settings;
    const { settings, pinned, inputs, data, unavailable } = input.session;
    this.keys = new ValueKeys({
      graph: input.graph,
      settings,
      pinned,
      inputs,
      data,
      rows: input.rows,
      unavailable,
      order: this.order,
    });
  }

  // --------------------------------------------------------------------------------------
  //   Drawing again when values arrive
  // --------------------------------------------------------------------------------------

  /** Calls `listener` when a value of one of `topics` (see Topic) arrives, once a frame at most
   * (see `bump`). */
  subscribeTo(topics: readonly Topic[], listener: () => void) {
    for (const topic of topics) {
      let listeners = this.listeners.get(topic);
      if (listeners === undefined) this.listeners.set(topic, (listeners = new Set()));
      listeners.add(listener);
    }
    return () => {
      for (const topic of topics) {
        const listeners = this.listeners.get(topic);
        listeners?.delete(listener);
        if (listeners?.size === 0) this.listeners.delete(topic);
      }
    };
  }

  /** Changes whenever a value of one of `topics` has arrived. */
  versionOf(topics: readonly Topic[]): number {
    let version = 0;
    for (const topic of topics) version += this.versions.get(topic) ?? 0;
    return version;
  }

  /** Calls `listener` when any value arrives (see ALL). */
  readonly subscribe = (listener: () => void) => this.subscribeTo([ALL], listener);

  /** Changes whenever any value has arrived. */
  readonly getVersion = () => this.versionOf([ALL]);

  /** The topic of a slot's value of a row (an entry's of its widget's one row, see ONE_ROW) as
   * the page shows it now (see `value`). */
  cellTopic(place: ValuePlace, rowKey: string): Topic {
    return cellTopicOf(place, rowKey, this.current);
  }

  /** Values of these topics have arrived: told with the others' (each once), once a frame at
   * most, and not before the page has rested as long as drawing those told last took. It is the
   * page that gives the workers each item (see pool.ts): working out a long table in every
   * frame, it would leave them waiting. */
  private bump(topics: Topic[]) {
    for (const topic of topics) this.arrived.add(topic);
    if (this.bumping || this.arrived.size === 0) return;
    this.bumping = true;
    requestAnimationFrame(() => {
      const from = performance.now();
      const told = new Set<Topic>([ALL, ...this.arrived]);
      this.arrived.clear();
      for (const topic of told) this.versions.set(topic, (this.versions.get(topic) ?? 0) + 1);
      for (const topic of told) tellAll(this.listeners.get(topic) ?? []);
      // In a task of its own: what was told is drawn by then.
      setTimeout(() => {
        setTimeout(() => {
          this.bumping = false;
          this.bump([]);
        }, performance.now() - from);
      });
    });
  }

  // --------------------------------------------------------------------------------------
  //   Its life
  // --------------------------------------------------------------------------------------

  /** Held by a mount of the page: its items are calculated only while it is held (a sheet made
   * for a render React throws away asks for nothing). */
  retain() {
    this.retained++;
    if (this.retained !== 1) return;
    this.subscribeWaiting();
    this.populate();
  }

  /** What the engine failed on (see Failed), calculated again, when the viewer asks: the
   * workers that failed start again (see Pool.retry), and what failed is forgotten (see
   * `forget`). */
  readonly retry = () => {
    this.input.pool.retry();
    this.forget("engine", false);
  };

  /** What took too long (see pool.ts), calculated again once the time limit changes (see
   * PageConfig.workers.timeLimit): forgotten (see `forget`), with what is being calculated (an
   * item calculating goes on after a part of it took too long, and reads what took too long of
   * the others). */
  readonly retryTimedOut = () => this.forget("timeout", true);

  /** Every item of the page holding a value failed for `reason` (its own, or one inherited from
   * one) forgotten, and the sheet made anew (see SheetInput.renew), so its new session reads
   * nothing the workers kept of this one; with `running`, every item of the page being
   * calculated let go of too (its new sheet calculates it anew). Nothing where none failed so. */
  private forget(reason: FailedData["reason"], running: boolean) {
    const { client, page } = this.input;
    const failed = client
      .getQueryCache()
      .findAll({ queryKey: ["item", page] })
      .filter((query) => {
        const data = query.state.data as ItemData | undefined;
        return (
          data !== undefined && Object.values(data.values).some((value) => failedFor(value, reason))
        );
      });
    if (failed.length === 0) return;
    if (running)
      for (const calculation of [...this.input.calculations.running.values()])
        if (calculation.page === page) calculation.drop();
    for (const query of failed) void client.resetQueries({ queryKey: query.queryKey, exact: true });
    this.input.renew();
  }

  /** No longer held by a mount: gone unless held again right away (React mounts a page twice
   * in development). Gone, it lets go of every item it read (a new sheet reads them again: they
   * stay in the cache a while), and closes its session (see closeIfGone). */
  release() {
    this.retained--;
    setTimeout(() => {
      if (this.retained > 0 || this.disposed) return;
      this.disposed = true;
      for (const used of this.used.values()) {
        used.unsubscribe?.();
        // Asked for no more (see `use` and `place`): its session is closing.
        used.unsubscribe = null;
        this.input.calculations.unwant(used.item.hash, this);
      }
      this.closeIfGone();
    });
  }

  /** Closes its session once it is gone and none of the calculations it started runs: one may
   * be wanted by a sheet after it (the same item, see Calculations), and goes on in this
   * session to its end. */
  private closeIfGone() {
    if (!this.disposed || this.active > 0 || !this.opened) return;
    this.opened = false;
    this.input.pool.close(this.input.session.id);
  }

  /** Its session, opened in the workers with its first item (see pool.ts). */
  private session(): string {
    if (!this.opened) {
      this.input.pool.open(this.input.session, this.input.wires);
      this.opened = true;
    }
    return this.input.session.id;
  }

  /** Lists everything on the page as items: each loaded table's trees, and every widget. */
  private populate() {
    if (this.populated) return;
    this.populated = true;
    for (const table of this.graph.spec.tables) {
      if (!this.input.complete.has(table.id)) continue;
      this.trees(table.id).roots.forEach((root, index) =>
        this.use(this.treeItem(table.id, root, this.current), PRIORITY.rest + index),
      );
    }
    this.graph.spec.widgets.forEach((widget, index) => {
      if (!this.widgetWaits(widget.id))
        this.use(this.widgetItem(widget.id, this.current), PRIORITY.rest + index);
    });
  }

  /** Whether every entry of a widget waits for rows not loaded yet (see `waits`). */
  private widgetWaits(id: string) {
    return this.graph.widgetSpec(id).entries.every((entry) => this.waits(entryKey(id, entry.id)));
  }

  // --------------------------------------------------------------------------------------
  //   What is on screen (see PRIORITY)
  // --------------------------------------------------------------------------------------

  /** What of a table is on screen: its rows listed, in their order (those of its open trees
   * with them), and the first and last drawn. A tree is on screen where one of its rows is
   * drawn and it is open (more than its top row listed, or nothing under it); else its place is
   * how far it is from those drawn (a closed tree drawn: none). */
  showing(table: string, listed: string[], first: number, last: number) {
    const trees = this.trees(table);
    const at = new Map<string, number>();
    const count = new Map<string, number>();
    listed.forEach((rowKey, index) => {
      const root = this.rootOf(table, rowKey);
      if (root === undefined) return;
      if (!at.has(root)) at.set(root, index);
      count.set(root, (count.get(root) ?? 0) + 1);
    });
    trees.roots.forEach((root, index) => {
      const from = at.get(root);
      let priority: number;
      // Not listed (e.g. a filter only hiding rows hides it): after all that is.
      if (from === undefined) priority = PRIORITY.rest + listed.length + index;
      else {
        const to = from + count.get(root)! - 1;
        const drawn = to >= first && from <= last;
        const open = count.get(root)! > 1 || this.rowsOfTree(table, root).length === 1;
        priority =
          drawn && open
            ? PRIORITY.screen + Math.max(from, first)
            : PRIORITY.rest + (from > last ? from - last : to < first ? first - to : 0);
      }
      this.place(this.treeItem(table, root, this.current), priority);
    });
  }

  /** Each table's rows pinned (see SessionData.pinned), by the tree each is in. */
  private readonly pinnedTrees = new Map<string, Map<string, string[]>>();

  /** A tree's rows pinned (see SessionData.pinned), sorted: each passes the filters, the rows
   * above and under it calculated for context (see protocol.ts's Target). */
  private pinnedIn(table: string, root: string): string[] {
    let byRoot = this.pinnedTrees.get(table);
    if (byRoot === undefined) {
      byRoot = new Map();
      for (const rowKey of [...(this.input.session.pinned[table] ?? [])].sort()) {
        const top = topKeyOf(rowKey);
        byRoot.set(top, [...(byRoot.get(top) ?? []), rowKey]);
      }
      this.pinnedTrees.set(table, byRoot);
    }
    return byRoot.get(root) ?? [];
  }

  /** An item the sheet no longer reads: let go of (see `use`), those not calculated yet no
   * longer calculated for it. */
  private unuse(used: Used) {
    used.unsubscribe?.();
    this.input.calculations.unwant(used.item.hash, this);
    this.used.delete(used.item.hash);
    const waiting = this.toSubscribe.indexOf(used);
    if (waiting >= 0) this.toSubscribe.splice(waiting, 1);
  }

  /** Whether a widget's card is in view (see `showing`). */
  widgetShowing(id: string, inView: boolean) {
    if (this.widgetWaits(id)) return;
    const index = this.graph.spec.widgets.findIndex((widget) => widget.id === id);
    this.place(
      this.widgetItem(id, this.current),
      (inView ? PRIORITY.screen - this.graph.spec.widgets.length : PRIORITY.rest) + index,
    );
  }

  /** An item the sheet reads at a new place in the queue (see `use`). */
  private place(item: SheetItem, priority: number) {
    const used = this.used.get(item.hash);
    if (used === undefined) {
      this.use(item, priority);
      return;
    }
    if (used.priority === priority) return;
    used.priority = priority;
    if (used.unsubscribe !== null && !used.data?.complete)
      this.want(item, this, priority).catch(() => {});
  }

  /** A chart shown (see shownHistory): what it reads is kept until it is closed (`unchart`). */
  charting(chart: object) {
    this.charts.add(chart);
  }

  /** A chart closed (see `charting`): unless shown again right away (React mounts a dialog twice
   * in development), the items it read are let go of where no other chart reads them, those not
   * calculated yet no longer calculated for it. */
  unchart(chart: object) {
    this.charts.delete(chart);
    setTimeout(() => {
      if (!this.charts.has(chart)) this.letGoOf(chart);
    });
  }

  private readonly charts = new Set<object>();

  private letGoOf(chart: object) {
    for (const [hash, charts] of this.charted) {
      if (!charts.delete(chart) || charts.size > 0) continue;
      this.charted.delete(hash);
      const used = this.used.get(hash);
      if (used !== undefined) this.unuse(used);
    }
  }

  /** The items charts read at other observations than the current (see `unchart`), by hash,
   * with the charts reading each. */
  private readonly charted = new Map<string, Set<object>>();

  /** An item read: by a chart (`chart`) at another observation than the current, calculated for
   * it (see `unchart`); else as it is (everything at the current one is calculated). */
  private read(item: SheetItem, at: string, chart: object | null): ItemData | undefined {
    if (chart === null || at === this.current) return this.dataOf(item);
    let charts = this.charted.get(item.hash);
    if (charts === undefined) this.charted.set(item.hash, (charts = new Set()));
    charts.add(chart);
    return this.use(item, PRIORITY.chart + this.order.outwardRank(at, this.current));
  }

  // --------------------------------------------------------------------------------------
  //   Items
  // --------------------------------------------------------------------------------------

  /** An item by what it is (`name`): its key worked out once (see value-keys.ts). */
  private known(name: string, make: () => Omit<SheetItem, "hash">): SheetItem {
    let item = this.items.get(name);
    if (item === undefined) {
      const made = make();
      item = { ...made, hash: JSON.stringify(made.queryKey) };
      this.items.set(name, item);
    }
    return item;
  }

  /** What tells apart which of a tree's rows an item holds every value of (see protocol.ts's
   * Target: of one the filters used in calculations hide, only some): those filters, which of
   * their columns' values each tests, and the tree's rows pinned (see pinnedIn); "" without such
   * filters. */
  private hiding(table: string, root: string): string {
    const filters = this.tableSpec(table).columns.flatMap((column) => {
      const key = columnKey(table, column.id);
      const filter = this.settings.filters[key];
      return filter === undefined ? [] : [[column.id, this.calcHow(key), filter]];
    });
    return filters.length === 0 ? "" : hash(JSON.stringify([filters, this.pinnedIn(table, root)]));
  }

  /** A tree at an observation (see protocol.ts's Target), told apart by what hides its rows (see
   * `hiding`). */
  private treeItem(table: string, root: string, at: string): SheetItem {
    return this.known(`tree\u0000${table}\u0000${root}\u0000${at}`, () => {
      const rows = this.trees(table).rowsOf.get(root);
      if (rows === undefined) throw new Error(`No tree ${table}/${root}`);
      const parts = this.keys.treeParts(table, rows, at);
      return {
        queryKey: [
          "item",
          this.input.page,
          "tree",
          table,
          root,
          at,
          this.hiding(table, root),
          partsHash(parts),
        ],
        target: { kind: "tree", table, rows, at },
        affinity: JSON.stringify([this.input.page, "tree", table, root]),
        parts,
      };
    });
  }

  /** A widget at an observation (see protocol.ts's Target): a tree of one row (see ONE_ROW). */
  private widgetItem(id: string, at: string): SheetItem {
    return this.known(`widget\u0000${id}\u0000${at}`, () => {
      const parts = this.keys.widgetParts(id, at);
      return {
        queryKey: ["item", this.input.page, "widget", id, ONE_ROW, at, "", partsHash(parts)],
        target: { kind: "widget", id, at },
        affinity: null,
        parts,
      };
    });
  }

  /** The values a ValuesTarget asks for, of observations of one partition (see partitionOf), as
   * an item: its key names, at each of its observations, what its tree's values there depend
   * on (the tree its rows are in, of a table's: see treeParts, of its rows loaded and every
   * column of its table, so of the rows made under them too), or its widget's (see
   * widgetParts), and what hides the rows of a tree it gathers (see `hiding`); calculated by the
   * worker of its tree's or widget's partition. */
  private valuesItem(target: ValuesTarget, partition: number): SheetItem {
    const name = `values\u0000${JSON.stringify(target)}`;
    return this.known(name, () => {
      const { place, at } = target;
      const root = "table" in place ? topKeyOf(target.rows[0]) : null;
      const parts =
        "table" in place
          ? at.map((on) =>
              partsHash(
                this.keys.treeParts(place.table, this.trees(place.table).rowsOf.get(root!)!, on),
              ),
            )
          : at.map((on) => partsHash(this.keys.widgetParts(place.widget, on)));
      return {
        queryKey: [
          "item",
          this.input.page,
          "values",
          hash(name),
          "",
          "",
          "table" in place && target.gathered ? this.hiding(place.table, root!) : "",
          hash(parts.join(",")),
        ],
        target,
        affinity: JSON.stringify([
          this.input.page,
          "values",
          "table" in place ? place.table : place.widget,
          root,
          partition,
        ]),
        parts: null,
      };
    });
  }

  /** An item the sheet reads: kept and calculated (at `priority`, see PRIORITY) while it is
   * held; its data, as last told. */
  private use(item: SheetItem, priority: number): ItemData | undefined {
    let used = this.used.get(item.hash);
    if (used === undefined) {
      if (this.disposed) return undefined;
      const observer = new QueryObserver<ItemData>(this.input.client, {
        queryKey: item.queryKey,
        // Filled by its calculation (see `calculate`), not fetched.
        enabled: false,
        staleTime: Infinity,
        gcTime: this.input.config.valueGcMs,
        structuralSharing: false,
      });
      used = { item, observer, unsubscribe: null, data: undefined, read: 0, priority };
      this.used.set(item.hash, used);
      this.toSubscribe.push(used);
      // Asked for once drawing is done, while the page holds it.
      if (this.toSubscribe.length === 1)
        queueMicrotask(() => {
          if (this.retained > 0) this.subscribeWaiting();
        });
    } else if (priority < used.priority) {
      used.priority = priority;
      if (used.unsubscribe !== null) this.want(item, this, priority).catch(() => {});
    }
    return used.data;
  }

  private subscribeWaiting() {
    for (const used of this.toSubscribe.splice(0)) {
      if (this.disposed) return;
      used.unsubscribe = used.observer.subscribe((result) => this.arrive(used, result.data));
      this.arrive(used, used.observer.getCurrentResult().data);
      if (!used.data?.complete) this.want(used.item, this, used.priority).catch(() => {});
    }
  }

  /** An item's data has changed: the topics of the values arrived since it was last told are
   * told (see ItemData's log). */
  private arrive(used: Used, data: ItemData | undefined) {
    const before = used.data;
    if (data === before) return;
    used.data = data;
    if (data === undefined) return;
    const from = before?.log === data.log ? used.read : 0;
    used.read = data.log.length;
    const { target } = used.item;
    // Complete, what it lacks isn't to come any more (see `awaits`).
    const topics: Topic[] = data.complete ? [ALL] : [];
    const rows = new Set<string>();
    for (const id of data.log.slice(from)) {
      if (target.kind === "values") {
        const { row, column, at } = parseValueAt(id);
        topics.push(cellTopicOf(this.placeIn(target, column), row, at));
        continue;
      }
      const { row, column } = parseId(id);
      if (target.kind === "widget") {
        topics.push(cellTopicOf({ widget: target.id, entry: column }, row, target.at));
        continue;
      }
      topics.push(cellTopicOf({ table: target.table, column }, row, target.at));
      if (target.at !== this.current) continue;
      topics.push(columnTopic(target.table, column));
      rows.add(row);
    }
    if (target.kind === "tree" && target.at === this.current)
      this.grow(target.table, target.rows[0]);
    if (target.kind === "tree" && rows.size > 0) {
      let log = this.arrivals.get(target.table);
      if (log === undefined) this.arrivals.set(target.table, (log = []));
      // Of a large tree, too many to spread.
      for (const row of rows) log.push(row);
    }
    this.bump(topics);
  }

  /** The rows of a table whose values at the observation the page shows arrived since `from` (a
   * place in their log; 0: since the sheet was made, those it found calculated already too),
   * and where the log ends now: what a table works out of each row's values (whether it shows
   * anything, passes the filters) is worked out again of those rows alone, a value never
   * changing once there. A row is there as often as its values arrived. */
  arrivedRows(table: string, from: number): { rows: readonly string[]; next: number } {
    const log = this.arrivals.get(table) ?? [];
    return { rows: from === 0 ? log : log.slice(from), next: log.length };
  }

  /** An item's data, of one it reads or not: as it is there now (a sheet let go of is told no
   * more, but what it calculates may go on for the one after it, see closeIfGone). */
  private dataOf(item: SheetItem): ItemData | undefined {
    // By its hash, the query's (see `known`): by its key, every read would hash it again.
    return this.input.client.getQueryCache().get(item.hash)?.state.data as ItemData | undefined;
  }

  // --------------------------------------------------------------------------------------
  //   Calculations
  // --------------------------------------------------------------------------------------

  /** An item's data once complete: calculated for `wanter` (a sheet, or a calculation needing
   * it) at `priority`, unless it already is. */
  private want(item: SheetItem, wanter: object, priority: number): Promise<ItemData> {
    const { calculations } = this.input;
    const running = calculations.running.get(item.hash);
    if (running !== undefined) {
      running.wanters.set(wanter, priority);
      calculations.reprioritize(running);
      return running.promise;
    }
    const cached = this.input.client.getQueryData<ItemData>(item.queryKey);
    if (cached?.complete) return Promise.resolve(cached);
    const calculation = this.calculate(item, cached, wanter, priority);
    calculations.running.set(item.hash, calculation);
    return calculation.promise;
  }

  /** What `calculation` needs: an item just before it (see PRIORITY). */
  private dep(calculation: Calculation, item: SheetItem): Promise<ItemData> {
    calculation.deps.add(item.hash);
    return this.want(item, calculation, priorityOf(calculation) - 0.5);
  }

  /** An item's calculation (see Calculations): queued in the pool, each attempt given what the
   * last one needed. */
  private calculate(
    item: SheetItem,
    cached: ItemData | undefined,
    wanter: object,
    priority: number,
  ): Calculation {
    const { client, calculations } = this.input;
    let data: ItemData = cached ?? this.seed(item);
    const { values, log } = data;
    const publish = () => {
      data = { ...data };
      client.setQueryData(item.queryKey, data);
    };
    if (data !== cached && log.length > 0) publish();
    /** Values arrived (see ItemData). */
    const add = (arrived: [string, Wired][]) => {
      for (const [id, value] of arrived) {
        if (!(id in values)) log.push(id);
        values[id] = value;
      }
    };
    const { target } = item;
    // What it is given (see Task), each asked for once (by its key, see wantedKey, rowsAt), and
    // what of it has arrived.
    const valuesGiven: Record<string, Wired> = {};
    const rows: Record<string, GatheredRow[]> = {};
    const asked = new Set<string>();
    const arrived = new Set<string>();
    const failed: Record<string, FailedData> = {};
    // What had arrived when the attempt running was given it (see `requeue`).
    let given = new Set<string>();
    let ended = false;
    this.active++;
    const { pool } = this.input;
    const calculation: Calculation = {
      page: this.input.page,
      promise: undefined as never,
      pool,
      queued: null,
      wanters: new Map([[wanter, priority]]),
      deps: new Set(),
      releases: [],
      drop: () => {},
    };
    calculation.promise = new Promise<ItemData>((resolve, reject) => {
      const end = () => {
        ended = true;
        // Out of the queue (one ended there already is left as it is).
        if (calculation.queued !== null) pool.drop(calculation.queued);
        calculations.running.delete(item.hash);
        for (const release of calculation.releases) release();
        for (const dep of calculation.deps) calculations.unwant(dep, calculation);
        this.active--;
        this.closeIfGone();
      };
      const finish = () => {
        data = { ...data, complete: true };
        client.setQueryData(item.queryKey, data);
        end();
        resolve(data);
      };
      const failAll = (failure: (id: string) => FailedData) => {
        add(
          this.idsOf(item, null)
            .filter((id) => !(id in values))
            .map((id) => [id, { failed: failure(id) }]),
        );
        finish();
      };
      const task = () => ({
        target,
        values: { ...valuesGiven },
        rows: { ...rows },
        has: [...log],
        failed: { ...failed },
      });
      // Tried again whenever something it waited for arrives (an entry, rows, its data): what
      // that lets it calculate may be what another thing it waits for needs (e.g. an entry
      // reading the values its data gives).
      const requeue = () => {
        if (ended || calculation.queued?.state !== "paused") return;
        given = new Set(arrived);
        calculation.queued.task = task();
        pool.requeue(calculation.queued);
      };
      /** What it asks for (see Task), given once there. */
      const ask = <T>(key: string, of: () => Promise<T>, give: (found: T) => void) => {
        if (asked.has(key)) return;
        asked.add(key);
        of().then(
          (found) => {
            give(found);
            arrived.add(key);
            requeue();
          },
          (error: unknown) => {
            if (!ended && !(error instanceof DOMException))
              failAll((id) => this.failure(item, id, "engine", String(error)));
          },
        );
      };
      const listener: ItemListener = {
        progress: (arrived) => {
          if (arrived.length === 0) return;
          add(arrived);
          publish();
        },
        paused: (neededValues, neededRows, loading) => {
          const keys = [...neededValues.map(wantedKey), ...neededRows.map(rowsAt)];
          if (!loading && keys.length > 0 && keys.every((key) => given.has(key))) {
            // It needs what it was given: the engine's failure, not a loop.
            failAll((id) => this.failure(item, id, "engine", `Asked again for ${keys[0]}`));
            return;
          }
          // Those at other observations than the one the page shows (a column's at any: its
          // row's tree there holds only some of a row the filters leave out, see Target), of each
          // slot's value of a row and of each rows read, asked for at once: only they are
          // calculated, each partition of their observations by a worker of its own (see
          // valuesAt, gatherAt).
          const later = <T extends { at: string }>(
            wanted: T[],
            keyOf: (one: T) => string,
            anywhere: (one: T) => boolean,
          ) =>
            wanted.filter(
              (one) => (one.at !== this.current || anywhere(one)) && !asked.has(keyOf(one)),
            );
          for (const wanted of groupBy(
            later(neededValues, wantedKey, (one) => "table" in one.place),
            ({ place, row, how }) => JSON.stringify([slotKey(place), row, how]),
          ).values()) {
            for (const one of wanted) asked.add(wantedKey(one));
            const at = this.order.ordered([wanted.map((one) => one.at)]);
            ask(
              `values:${hash(wanted.map(wantedKey).join(","))}`,
              () => this.valuesAt(wanted[0], at, calculation),
              (found) => {
                for (const one of wanted) {
                  valuesGiven[wantedKey(one)] = found.get(one.at)!;
                  arrived.add(wantedKey(one));
                }
              },
            );
          }
          for (const wanted of groupBy(
            later(neededRows, rowsAt, () => false),
            ({ reader, read }) => `${reader}\u0000${read}`,
          ).values()) {
            const { reader, read } = wanted[0];
            const at = this.order.ordered([wanted.map((one) => one.at)]);
            for (const one of wanted) asked.add(rowsAt(one));
            ask(
              `rows:${reader}:${read}:${hash(at.join(","))}`,
              () => this.gatherAt(reader, read, at, calculation),
              (found) => {
                for (const one of wanted) {
                  rows[rowsAt(one)] = found.get(one.at)!;
                  arrived.add(rowsAt(one));
                }
              },
            );
          }
          for (const wanted of neededValues)
            ask(
              wantedKey(wanted),
              () => this.entryValue(wanted, calculation),
              (found) => {
                valuesGiven[wantedKey(wanted)] = found;
              },
            );
          for (const wanted of neededRows)
            ask(
              rowsAt(wanted),
              () => this.gather(wanted, calculation),
              (found) => {
                rows[rowsAt(wanted)] = found;
              },
            );
          // One that arrived while it calculated.
          if (keys.some((key) => arrived.has(key) && !given.has(key))) requeue();
        },
        dataLoaded: requeue,
        done: finish,
        timedOut: (part) => {
          const missing = this.idsOf(item, part).filter((id) => !(id in values));
          for (const id of missing) failed[id] = this.failure(item, id, "timeout", null);
          add(missing.map((id) => [id, { failed: failed[id] }]));
          publish();
          requeue();
        },
        failed: (message) => failAll((id) => this.failure(item, id, "engine", message)),
      };
      calculation.drop = () => {
        if (ended) return;
        end();
        reject(new DOMException("No longer wanted", "AbortError"));
      };
      calculation.queued = pool.add(
        this.session(),
        task(),
        { priority: priorityOf(calculation), affinity: item.affinity },
        listener,
      );
    });
    // Its rejection (let go of, see `drop`) is its wanters', none of whom is left.
    calculation.promise.catch(() => {});
    return calculation;
  }

  /** A value of an item failing (see FailedData): where it is, what failed. */
  private failure(
    item: SheetItem,
    id: string,
    reason: FailedData["reason"],
    message: string | null,
  ): FailedData {
    const { target } = item;
    const { row, column } = target.kind === "values" ? parseValueAt(id) : parseId(id);
    const place: ValuePlace =
      target.kind === "values"
        ? this.placeIn(target, column)
        : target.kind === "widget"
          ? { widget: target.id, entry: column }
          : { table: target.table, column };
    const origin =
      "table" in place ? cellOrigin(place.table, column, row) : entryKey(place.widget, column);
    return { reason, origin, inherited: false, message };
  }

  /** Where a slot of a ValuesTarget is (see ValuePlace). */
  private placeIn(target: ValuesTarget, slot: string): ValuePlace {
    return "table" in target.place
      ? { table: target.place.table, column: slot }
      : { widget: target.place.widget, entry: slot };
  }

  /** The values an item holds (see valueId, valueAt), of one part of it (a row, of a
   * ValuesTarget at an observation, see FromWorker's `progress`; null: all of it). */
  private idsOf(item: SheetItem, part: string | null): string[] {
    const { target } = item;
    if (target.kind === "values") {
      const ofRow = (row: string, at: string) =>
        target.slots.map(({ id, how }) => valueAt(row, id, how, at));
      if (part !== null) {
        const at = part.lastIndexOf("@");
        return ofRow(part.slice(0, at), part.slice(at + 1));
      }
      // Its rows, those made under them as far as known where it gathers them (see `full`).
      const rows =
        "table" in target.place && target.gathered
          ? [
              ...new Set([
                ...target.rows,
                ...this.rowsOfTree(
                  target.place.table,
                  this.rootOf(target.place.table, target.rows[0])!,
                ),
              ]),
            ]
          : target.rows;
      return target.at.flatMap((at) => rows.flatMap((row) => ofRow(row, at)));
    }
    if (target.kind === "widget")
      return this.graph
        .widgetSpec(target.id)
        .entries.flatMap((entry) =>
          this.variants(entryKey(target.id, entry.id)).map((how) =>
            valueId(ONE_ROW, entry.id, how),
          ),
        );
    // Its rows: those loaded, and those made in it as far as known (see `full`).
    const rows =
      part === null
        ? this.rowsOfTree(target.table, target.rows[0])
        : this.rowsOfTree(target.table, target.rows[0]).filter((row) => row === part);
    return rows.flatMap((row) =>
      this.tableSpec(target.table).columns.flatMap((column) =>
        this.variants(columnKey(target.table, column.id)).map((how) =>
          valueId(row, column.id, how),
        ),
      ),
    );
  }

  /** An item's values another item of it holds (e.g. of a sheet before) that its own are: the
   * same parts of their column and row (see TreeParts). */
  private seed(item: SheetItem): ItemData {
    const seeded: ItemData = { values: {}, log: [], parts: item.parts, complete: false };
    const { parts } = item;
    if (parts === null) return seeded;
    const alike = this.input.calculations.alike(item);
    if (alike === undefined) return seeded;
    const { target } = item;
    // Those of the same tree (a widget's one row) at the same observation (see treeItem,
    // widgetItem). Not a made row's (see `full`): its data is its maker's value's, which its key
    // doesn't tell (the workers keep its values by its data, see ValueKeys.made).
    for (const [column, part] of Object.entries(parts.columns)) {
      const slot =
        target.kind === "tree"
          ? columnKey(target.table, column)
          : target.kind === "widget"
            ? entryKey(target.id, column)
            : null;
      const others = alike.get(alikeBy(column, part));
      if (slot === null || others === undefined) continue;
      const left = new Map(
        Object.keys(parts.rows).flatMap((row) =>
          this.variants(slot).map((how) => [valueId(row, column, how), row] as const),
        ),
      );
      for (const other of others) {
        if (left.size === 0) break;
        const found = other.state.data as ItemData | undefined;
        if (found === undefined || found.parts === null || other.queryHash === item.hash) continue;
        for (const [id, row] of left) {
          const value = found.values[id];
          if (value === undefined || found.parts.rows[row] !== parts.rows[row]) continue;
          seeded.values[id] = value;
          seeded.log.push(id);
          left.delete(id);
        }
      }
    }
    return seeded;
  }

  /** What `found` finds in an item's data once its values are there (they arrive one by one,
   * see ItemData): the item wanted for `calculation`, just before it (see `dep`). One complete
   * without it is the engine's failure (`missing` names what it lacks), not something to wait
   * for. */
  private ready<T>(
    calculation: Calculation,
    item: SheetItem,
    found: (data: ItemData) => T | undefined,
    missing: string,
  ): Promise<T> {
    const { client, calculations } = this.input;
    const { waiters } = calculations;
    return new Promise<T>((resolve, reject) => {
      let ended = false;
      const end = () => {
        ended = true;
        const of = waiters.get(item.hash);
        of?.delete(check);
        if (of?.size === 0) waiters.delete(item.hash);
      };
      const check = () => {
        if (ended) return;
        const data = client.getQueryData<ItemData>(item.queryKey);
        if (data === undefined) return;
        const value = found(data);
        if (value === undefined && !data.complete) return;
        end();
        if (value === undefined) reject(new Error(`${missing} was calculated without it`));
        else resolve(value);
      };
      let of = waiters.get(item.hash);
      if (of === undefined) waiters.set(item.hash, (of = new Set()));
      of.add(check);
      calculation.releases.push(end);
      this.dep(calculation, item).catch((error: unknown) => {
        if (ended) return;
        end();
        reject(error);
      });
      check();
    });
  }

  /** An entry's value an item reads but doesn't calculate (see WantedValue) at the observation
   * the page shows: from its widget's item there, which calculates every entry, once there (see
   * `ready`). */
  private entryValue(wanted: WantedValue, calculation: Calculation): Promise<Wired> {
    const { place, how, at } = wanted;
    if (!("widget" in place)) throw new Error(`A column's value ${slotKey(place)} asked for now`);
    return this.ready(
      calculation,
      this.widgetItem(place.widget, at),
      (data) => data.values[valueId(ONE_ROW, place.entry, how)],
      `${place.widget}@${at}`,
    );
  }

  /** The partition of the observations one is in (see ObservationOrder): its place among them,
   * dealt round-robin over the workers (round-robin partitioning, DeWitt & Gray 1992), so the
   * values of a chart or an average, at many observations, are calculated by as many workers at
   * once, those nearest the one shown first by each (see ObservationOrder.outwardRank); and the
   * values at one observation by one worker (see SheetItem.affinity), which keeps what they
   * share there (its series' observations, its values) in its memory. References (see
   * README.md, "References"): DeWitt & Gray, Parallel Database Systems, CACM 1992. */
  private partitionOf(at: string): number {
    return this.order.placeOf(at) % this.input.pool.size;
  }

  /** Observations (in their order) by partition (see partitionOf). */
  private partitions(at: readonly string[]): Map<number, string[]> {
    const byPartition = new Map<number, string[]>();
    for (const on of at) {
      const partition = this.partitionOf(on);
      const of = byPartition.get(partition);
      if (of === undefined) byPartition.set(partition, [on]);
      else of.push(on);
    }
    return byPartition;
  }

  /** A slot's value of a row (an entry's of its widget's one row), which of its values `how`
   * says, at observations other than the one the page shows (`at`, in their order), by
   * observation: of one ValuesTarget per partition of them (see partitionOf), once there (see
   * `ready`). */
  private async valuesAt(
    of: Omit<WantedValue, "at">,
    at: string[],
    calculation: Calculation,
  ): Promise<Map<string, Wired>> {
    const { place, row, how } = of;
    const slot = "table" in place ? place.column : place.entry;
    const found = await Promise.all(
      [...this.partitions(at)].map(([partition, dates]) =>
        this.ready(
          calculation,
          this.valuesItem(
            {
              kind: "values",
              place: "table" in place ? { table: place.table } : { widget: place.widget },
              rows: [row],
              slots: [{ id: slot, how }],
              at: dates,
              gathered: false,
            },
            partition,
          ),
          (data) => {
            const values = new Map<string, Wired>();
            for (const on of dates) {
              const value = data.values[valueAt(row, slot, how, on)];
              if (value === undefined) return undefined;
              values.set(on, value);
            }
            return values;
          },
          `${slotKey(place)}/${row} at ${dates.length} observations`,
        ),
      ),
    );
    return new Map(found.flatMap((values) => [...values]));
  }

  /** What a `rows` read (`name`, of `reader`) reads of a table: its columns, each once (see
   * SheetGraph's rows reads), as calculations read them (see calcHow). */
  private rowsRead(reader: string, name: string) {
    const read = this.graph.readsOf(reader).get(name)?.spec;
    if (read?.from !== "rows") throw new Error(`${reader} has no rows read ${name}`);
    const { table } = read;
    const columns = [
      ...new Set(
        Object.entries(read.columns).map(([column, of]) => {
          if (of.from !== "column") throw new Error(`${reader} reads ${column} of its rows`);
          return of.column;
        }),
      ),
    ].map((column) => [column, this.calcHow(columnKey(table, column))] as const);
    return { table, columns };
  }

  /** A row as a `rows` read reads it (see GatheredRow), of its values (`lookup`, by valueId):
   * those of its filters used in calculations, then, where it passes them, its columns read (see
   * passes); null where it doesn't, undefined until what tells is there. */
  private gatheredRow(
    table: string,
    rowKey: string,
    columns: readonly (readonly [string, How])[],
    lookup: (id: string) => Wired | undefined,
  ): GatheredRow | null | undefined {
    const passes = this.passes(table, rowKey, lookup);
    if (passes !== true) return passes === false ? null : undefined;
    const values: Record<string, Wired> = {};
    for (const [column, how] of columns) {
      const value = lookup(valueId(rowKey, column, how));
      if (value === undefined) return undefined;
      values[column] = value;
    }
    return { key: rowKey, values };
  }

  /** A table's rows as a `rows` read reads them, in their order (see rowKeys), of each tree's
   * (`trees`, by row: null those it leaves out). */
  private gathered(table: string, trees: Map<string, GatheredRow | null>[]): GatheredRow[] {
    const byRow = new Map(trees.flatMap((rows) => [...rows]));
    return this.rowKeys(table).flatMap((rowKey) => {
      const found = byRow.get(rowKey);
      return found ? [found] : [];
    });
  }

  /** The rows a `rows` read reads (see WantedRows) at the observation the page shows, with the
   * values it reads of each (as calculations read them), those a filter used in calculations
   * leaves out left out: from its table's trees' items there, each once it has them (see
   * `ready`: a tree's other values may need the reader itself, e.g. a best use reading the best
   * pack of all rows). */
  private async gather(wanted: WantedRows, calculation: Calculation): Promise<GatheredRow[]> {
    const { reader, read: name, at } = wanted;
    const { table, columns } = this.rowsRead(reader, name);
    const trees = await Promise.all(
      this.trees(table).roots.map((root) =>
        this.ready(
          calculation,
          this.treeItem(table, root, at),
          (data) => {
            if (!this.madeKnownIn(table, root)) return undefined;
            const rows = new Map<string, GatheredRow | null>();
            for (const rowKey of this.rowsOfTree(table, root)) {
              const found = this.gatheredRow(table, rowKey, columns, (id) => data.values[id]);
              if (found === undefined) return undefined;
              rows.set(rowKey, found);
            }
            return rows;
          },
          `${table}/${root}@${at}, read by ${reader}`,
        ),
      ),
    );
    return this.gathered(table, trees);
  }

  /** The rows a `rows` read reads (see `gather`) at other observations than the page shows
   * (`at`), by observation: of each of its table's trees, one ValuesTarget of what the read reads
   * and of what filters them per partition of them (see partitionOf, ValuesTarget's
   * `gathered`). */
  private async gatherAt(
    reader: string,
    name: string,
    at: string[],
    calculation: Calculation,
  ): Promise<Map<string, GatheredRow[]>> {
    const { table, columns } = this.rowsRead(reader, name);
    const { filters } = this.settings;
    const filtered = this.tableSpec(table).columns.flatMap((column) =>
      filters[columnKey(table, column.id)] === undefined ? [] : [column.id],
    );
    const slots = [
      ...new Map(
        [...filtered, ...columns.map(([column]) => column)].map((column) => [
          column,
          { id: column, how: this.calcHow(columnKey(table, column)) },
        ]),
      ).values(),
    ];
    const partitions = [...this.partitions(at)];
    const trees = await Promise.all(
      this.trees(table).roots.map(async (root) => {
        // Its rows are the same at every observation: those made, its tree's item has.
        if (this.graph.rowsColumnOf(table) !== null)
          await this.ready(
            calculation,
            this.treeItem(table, root, this.current),
            () => this.madeKnownIn(table, root) || undefined,
            `${table}/${root}, read by ${reader}`,
          );
        const byPartition = await Promise.all(
          partitions.map(([partition, dates]) =>
            this.gatheredAt(table, root, columns, slots, dates, partition, reader, calculation),
          ),
        );
        return new Map(byPartition.flatMap((byObservation) => [...byObservation]));
      }),
    );
    return new Map(
      at.map((on) => [
        on,
        this.gathered(
          table,
          trees.map((tree) => tree.get(on)!),
        ),
      ]),
    );
  }

  /** A tree's rows as a `rows` read (of `reader`) reads them (see gatherAt) at observations of
   * one partition (`at`, see partitionOf), by observation: of one ValuesTarget of them. */
  private gatheredAt(
    table: string,
    root: string,
    columns: readonly (readonly [string, How])[],
    slots: { id: string; how: How }[],
    at: string[],
    partition: number,
    reader: string,
    calculation: Calculation,
  ): Promise<Map<string, Map<string, GatheredRow | null>>> {
    return this.ready(
      calculation,
      this.valuesItem(
        {
          kind: "values",
          place: { table },
          rows: this.trees(table).rowsOf.get(root)!,
          slots,
          at,
          gathered: true,
        },
        partition,
      ),
      (data) => {
        const byObservation = new Map<string, Map<string, GatheredRow | null>>();
        for (const on of at) {
          const rows = new Map<string, GatheredRow | null>();
          for (const rowKey of this.rowsOfTree(table, root)) {
            const found = this.gatheredRow(
              table,
              rowKey,
              columns,
              (id) => data.values[`${id}@${on}`],
            );
            if (found === undefined) return undefined;
            rows.set(rowKey, found);
          }
          byObservation.set(on, rows);
        }
        return byObservation;
      },
      `${table}/${root} at ${at.length} observations, read by ${reader}`,
    );
  }

  /** Whether a row passes the filters used in calculations (see CalcSettings) by its own values
   * (`lookup`, by valueId: undefined until they are there), or is pinned (see Evaluator.excluded).
   * One that doesn't is left out of what reads its table's rows (one shown only for a row
   * above or under it too: drawn, not counted). */
  private passes(
    table: string,
    rowKey: string,
    lookup: (id: string) => Wired | undefined,
  ): boolean | undefined {
    if (this.input.session.pinned[table]?.includes(rowKey)) return true;
    const { filters } = this.settings;
    for (const column of this.tableSpec(table).columns) {
      const key = columnKey(table, column.id);
      const filter = filters[key];
      if (filter === undefined) continue;
      const value = lookup(valueId(rowKey, column.id, this.calcHow(key)));
      if (value === undefined) return undefined;
      // A failed one filters as no value, as the table filters it (see rows.ts).
      const crossed = value as Wired;
      if (!columnMatches(column, "failed" in crossed ? null : crossed.value, filter, rowKey))
        return false;
    }
    return true;
  }

  // --------------------------------------------------------------------------------------
  //   Rows
  // --------------------------------------------------------------------------------------

  tableSpec(id: string) {
    return this.graph.tableSpec(id);
  }

  /** The observations its loaded rows' data holds (see SheetState.dataAt), worked out once:
   * its rows are the same while it is. */
  dataAt(): readonly string[] | null {
    if (this.dataDates === undefined) {
      const { graph } = this;
      const tables = graph.spec.tables.filter(
        (table) => graph.tableSeriesReads(table.id).length > 0,
      );
      this.dataDates =
        tables.length === 0
          ? null
          : this.order.ordered(
              tables.flatMap((table) => {
                const tree = this.input.rows.get(table.id)!;
                return [...tree.keys()].flatMap((rowKey) =>
                  graph
                    .tableSeriesReads(table.id)
                    .map((read) =>
                      seriesOf(read, tree.get(rowKey)).observations.map(({ date }) => date),
                    ),
                );
              }),
            );
    }
    return this.dataDates;
  }

  private dataDates: readonly string[] | null | undefined;

  /** A table's rows (see `listed`): those loaded, then those its rows column makes, each row's
   * in the order of the rows making them, whichever was there first. */
  rowKeys(table: string) {
    const { byMaker } = this.listed(table);
    const keys = [...this.loaded(table).keys()];
    // Those made may make some in turn: they are gone through too.
    if (byMaker.size > 0)
      for (const key of keys) for (const made of byMaker.get(key) ?? []) keys.push(made);
    return keys;
  }

  row(table: string, rowKey: string) {
    const tree = this.tree(table);
    if (!tree.has(rowKey)) throw new Error(`Unknown row ${table}/${rowKey}`);
    return tree.get(rowKey);
  }

  /** A table's rows as loaded, in their tree (see RowTree). */
  private loaded(table: string): RowTree {
    const tree = this.input.rows.get(table);
    if (tree === undefined) throw new Error(`Unknown table ${table}`);
    return tree;
  }

  /** Each table's rows with those its rows column made (see `full`), and how often those listed
   * (see `listed`) changed. */
  private readonly fulls = new Map<string, Full>();
  private grown = 0;

  /** A table's rows in their tree with those its rows column made as far as known (see Full). */
  private full(table: string): Full {
    let full = this.fulls.get(table);
    if (full === undefined) {
      const making = this.graph.rowsColumnOf(table) !== null;
      const { roots, rowsOf } = this.trees(table);
      full = {
        tree: making ? this.loaded(table).copy() : this.loaded(table),
        made: new Map(),
        byRoot: new Map(),
        byMaker: new Map(),
        waiting: new Map(making ? roots.map((root) => [root, rowsOf.get(root)!]) : []),
      };
      this.fulls.set(table, full);
      for (const root of roots) this.grow(table, root);
    }
    return full;
  }

  /** Adds the rows made in a tree since (see Full): of each row waiting for its rows column's
   * value, loaded or made, as the page shows it, its rows under it (see addMade). Of the values
   * as they are there, told yet or not (see `bump`): what a calculation gathers is of every row
   * (see `gather`). */
  private grow(table: string, root: string) {
    const full = this.full(table);
    const { made, byRoot, waiting } = full;
    const makers = waiting.get(root);
    if (makers === undefined) return;
    const { id: making } = this.graph.rowsColumnOf(table)!;
    const before = this.input.before.get(table);
    const still: string[] = [];
    const visit = (maker: string) => {
      const value = this.valueIn(table, root, maker, making, this.current);
      if (value === PENDING) {
        still.push(maker);
        return;
      }
      const keys = Array.isArray(value) ? addMade(full, maker, value) : [];
      if (keys.length > 0 || before?.byMaker.has(maker)) this.grown++;
      if (keys.length === 0) return;
      byRoot.set(root, [...(byRoot.get(root) ?? []), ...keys]);
      for (const key of keys) {
        made.set(key, root);
        visit(key);
      }
    };
    makers.forEach(visit);
    if (still.length === 0) waiting.delete(root);
    else waiting.set(root, still);
  }

  /** Whether every row made in a tree is known (see `full`): until then, what reads its rows
   * waits. (With the rows column itself waiting for a table's rows, see `waits`, so does what
   * reads these: nothing shows it.) */
  private madeKnownIn(table: string, root: string): boolean {
    const making = this.graph.rowsColumnOf(table);
    if (making === null || this.waits(columnKey(table, making.id))) return true;
    this.grow(table, root);
    return !this.full(table).waiting.has(root);
  }

  /** Whether every row a table's rows column makes is known (see `full`). */
  private madeKnownOf(table: string): boolean {
    return this.graph.rowsColumnOf(table) === null || this.full(table).waiting.size === 0;
  }

  /** Whether every row of a table is known: those it loads, and those its rows column makes. */
  rowsKnown(table: string): boolean {
    return this.input.complete.has(table) && this.madeKnownOf(table);
  }

  /** A table's rows as the page lists them: those known (see `full`), and until the rows column
   * of one is there, those it made last (see SheetInput.before). Only listed so: what calculates
   * reads the rows known, and waits for the others (see `madeKnownIn`). */
  private listed(table: string): Listed {
    const full = this.full(table);
    const before = this.input.before.get(table);
    if (before === undefined || full.waiting.size === 0) return full;
    let kept = this.kept.get(table);
    if (kept?.grown !== this.grown) {
      const listed = { tree: full.tree.copy(), byMaker: new Map(full.byMaker) };
      const stay = (maker: string) => {
        const rows = before.byMaker.get(maker)?.map((key) => before.tree.get(key)) ?? [];
        addMade(listed, maker, rows).forEach(stay);
      };
      for (const makers of full.waiting.values()) makers.forEach(stay);
      this.kept.set(table, (kept = { grown: this.grown, listed }));
    }
    return kept.listed;
  }

  /** Each table's rows as last listed with rows made before (see `listed`), as of the rows known
   * then. */
  private readonly kept = new Map<string, { grown: number; listed: Listed }>();

  /** The rows of each table with a rows column as the page lists them (see `listed`): what the
   * sheet after it goes on from (see SheetInput.before). */
  listings(): ReadonlyMap<string, Listed> {
    return new Map(
      this.graph.spec.tables.flatMap(({ id }) =>
        this.graph.rowsColumnOf(id) === null ? [] : [[id, this.listed(id)] as const],
      ),
    );
  }

  /** A table's rows in their tree (see `listed`). */
  tree(table: string): RowTree {
    return this.listed(table).tree;
  }

  /** The tree a row is in (see Trees): a made row's maker's (see `full`). */
  private rootOf(table: string, rowKey: string): string | undefined {
    return this.trees(table).rootOf.get(rowKey) ?? this.full(table).made.get(rowKey);
  }

  /** The rows of a tree (see Trees): those loaded, and those made in it as far as known. */
  private rowsOfTree(table: string, root: string): string[] {
    this.grow(table, root);
    const rows = this.trees(table).rowsOf.get(root) ?? [];
    const made = this.full(table).byRoot.get(root);
    return made === undefined ? rows : [...rows, ...made];
  }

  /** Each table's trees (see Trees), of its rows as loaded. */
  private readonly treesOf = new Map<string, Trees>();

  private trees(table: string): Trees {
    let trees = this.treesOf.get(table);
    if (trees === undefined) {
      const tree = this.loaded(table);
      const roots = [...tree.childrenOf(null)];
      const rowsOf = new Map(roots.map((root) => [root, [root, ...tree.below(root)]]));
      const rootOf = new Map(
        [...rowsOf].flatMap(([root, rows]) => rows.map((row) => [row, root] as const)),
      );
      trees = { roots, rowsOf, rootOf };
      this.treesOf.set(table, trees);
    }
    return trees;
  }

  // --------------------------------------------------------------------------------------
  //   Averages
  // --------------------------------------------------------------------------------------

  private averagedSet: Set<string> | undefined;

  /** The slots averaged (shown or calculated), by key: their arrows are drawn as read over
   * time (see averagedSlots). */
  averagedSlots(): Set<string> {
    return (this.averagedSet ??= averagedSlots(this.graph, this.settings));
  }

  /** Which of a slot's values its item holds (see variantsOf). */
  private variants(slot: string): How[] {
    return variantsOf(this.graph, this.settings, slot);
  }

  /** Which of a slot's values the page shows (see shownVariant). */
  private shownHow(slot: string): How {
    return shownVariant(this.graph, this.settings, slot);
  }

  /** Which of a slot's values calculations read (see calcVariant): its item holds it at every
   * observation (see variantsOf). */
  private calcHow(slot: string): How {
    return calcVariant(this.graph, this.settings, slot);
  }

  // --------------------------------------------------------------------------------------
  //   Values
  // --------------------------------------------------------------------------------------

  /** What of all it loads an item's slots read (see ItemLoads), each sorted. */
  loadsOf(item: { table: string } | { widget: string }): ItemLoads {
    const slots =
      "table" in item
        ? this.tableSpec(item.table).columns.map(({ id }) => columnKey(item.table, id))
        : this.graph.widgetSpec(item.widget).entries.map(({ id }) => entryKey(item.widget, id));
    const loads = slots.map((slot) => this.keys.loadsOf(slot));
    const sorted = (names: string[]) => [...new Set(names)].sort();
    return {
      tables: sorted(loads.flatMap(({ tables }) => [...tables])),
      data: sorted(loads.flatMap(({ data }) => [...data])),
    };
  }

  /** Whether a slot's values (by key) wait for the rows of a table that hasn't loaded (see
   * ValueKeys.loadsOf), nor failed to (then they fail, see Unavailable): worked out once each. */
  private readonly waiting = new Map<string, boolean>();

  private waits(key: string) {
    let waits = this.waiting.get(key);
    if (waits === undefined) {
      const { complete, session } = this.input;
      waits = [...this.keys.loadsOf(key).tables].some(
        (table) => !complete.has(table) && !Object.hasOwn(session.unavailable.tables, table),
      );
      this.waiting.set(key, waits);
    }
    return waits;
  }

  /** A slot's value of a row (an entry's of its widget's one row, see ONE_ROW) now as the page
   * shows it: its average where it is averaged (see shownVariant); as it crosses (a "function"
   * one as its code, see shownOf); PENDING until calculated. */
  value(place: ValuePlace, rowKey: string): unknown {
    return this.valueOf(place, rowKey, this.current, null);
  }

  /** Whether a slot's value of a row that isn't there (see `value`) is still to come: of a row
   * the filters used in calculations hide, most are never calculated (see protocol.ts's
   * Target). */
  awaits(place: ValuePlace, rowKey: string): boolean {
    if (!("table" in place) || this.waits(slotKey(place))) return true;
    const root = this.rootOf(place.table, rowKey);
    return (
      root === undefined ||
      this.dataOf(this.treeItem(place.table, root, this.current))?.complete !== true
    );
  }

  /** A slot's value of a row at an observation as the page shows it (see `value`), read by a
   * chart (see `read`). */
  private valueOf(place: ValuePlace, rowKey: string, at: string, chart: object | null): unknown {
    if (this.waits(slotKey(place))) return PENDING;
    const path = "table" in place && this.graph.pathColumnOf(place.table)?.id === place.column;
    if (chart !== null && at !== this.current && !path)
      return this.chartValue(place, rowKey, at, chart);
    if (!("table" in place)) {
      const id = valueId(ONE_ROW, place.entry, this.shownHow(slotKey(place)));
      const found = this.read(this.widgetItem(place.widget, at), at, chart)?.values[id];
      return found === undefined ? PENDING : decode(found);
    }
    const { table, column } = place;
    // A row's path is its place in the table's tree, whatever the observation: shown without
    // waiting for its tree's item (the workers' is the same, see RowTree.pathOf).
    if (path) {
      const tree = this.tree(table);
      return tree.has(rowKey) ? tree.pathOf(rowKey) : PENDING;
    }
    const root = this.rootOf(table, rowKey);
    if (root === undefined) return PENDING;
    return this.valueIn(table, root, rowKey, column, at, chart);
  }

  /** A slot's value of a row at another observation than the page shows, as a chart reads it
   * (see `read`): of one ValuesTarget of its value at each observation of `at`'s partition (see
   * partitionOf) it may change on but the one the page shows (see changeDates). */
  private chartValue(place: ValuePlace, rowKey: string, at: string, chart: object): unknown {
    if ("table" in place && this.rootOf(place.table, rowKey) === undefined) return PENDING;
    const how = this.shownHow(slotKey(place));
    const partition = this.partitionOf(at);
    const slot = "table" in place ? place.column : place.entry;
    const item = this.valuesItem(
      {
        kind: "values",
        place: "table" in place ? { table: place.table } : { widget: place.widget },
        rows: [rowKey],
        slots: [{ id: slot, how }],
        at: this.changeDates(place, rowKey).filter(
          (date) => date !== this.current && this.partitionOf(date) === partition,
        ),
        gathered: false,
      },
      partition,
    );
    const found = this.read(item, at, chart)?.values[valueAt(rowKey, slot, how, at)];
    return found === undefined ? PENDING : decode(found);
  }

  /** A column's value of a row at an observation, from its tree's item (see `valueOf`). */
  private valueIn(
    table: string,
    root: string,
    rowKey: string,
    column: string,
    at: string,
    chart: object | null = null,
  ): unknown {
    if (this.waits(columnKey(table, column))) return PENDING;
    const id = valueId(rowKey, column, this.shownHow(columnKey(table, column)));
    const found = this.read(this.treeItem(table, root, at), at, chart)?.values[id];
    return found === undefined ? PENDING : decode(found);
  }

  // --------------------------------------------------------------------------------------
  //   Histories
  // --------------------------------------------------------------------------------------

  /** The observations a slot's value of a row may change on (see changeDatesOf): of the rows
   * made as far as known, worked out again once more are (see `full`). */
  changeDates(place: ValuePlace, rowKey: string): string[] {
    if (this.dates?.grown !== this.grown)
      this.dates = {
        grown: this.grown,
        of: changeDatesOf({
          graph: this.graph,
          order: this.order,
          row: (table, rowKey) => this.row(table, rowKey),
          rowKeys: (table) => this.rowKeys(table),
          related: (table, rowKey, relation) => this.tree(table).related(rowKey, relation),
          filtered: (table) =>
            this.tableSpec(table).columns.flatMap((column) =>
              this.settings.filters[columnKey(table, column.id)] === undefined ? [] : [column.id],
            ),
        }),
      };
    return this.dates.of(place, rowKey);
  }

  /** Whether every row the tables' rows columns make is known (see `full`): until then, a
   * value's change dates may lack those of rows not made yet. */
  private madeKnown(): boolean {
    return this.graph.spec.tables.every((table) => this.madeKnownOf(table.id));
  }

  /** Whether a slot's value of a row shows its history: its slot charts one (see
   * SheetGraph.hasHistory), and it may change on more than one observation. */
  showsHistory(place: ValuePlace, rowKey: string): boolean {
    return this.graph.hasHistory(slotKey(place)) && this.changeDates(place, rowKey).length > 1;
  }

  /** A slot's value's history as its chart shows it: its value as the page shows it at each
   * observation it may change on (see changeDates), past the current one too, a pending or
   * failed one too, and whether all of it is there (its change dates too: every row made known,
   * see madeKnown). Its observations are calculated for `chart` while it reads them (see
   * `unchart`). */
  shownHistory(place: ValuePlace, rowKey: string, chart: object): ShownHistory {
    const dates = this.changeDates(place, rowKey);
    // Counted back from the current one (see Observed), those after it forward.
    const current = this.order.upTo(dates, this.current).length - 1;
    const observations = dates.map((at, i) => ({
      at,
      offset: i - current,
      value: this.valueOf(place, rowKey, at, chart),
    }));
    return {
      observations,
      complete:
        this.madeKnown() && observations.every((observation) => observation.value !== PENDING),
    };
  }
}

/** A short key of a tree's parts (see TreeParts): its columns' (the same object for every tree
 * of a table at an observation, hashed once) and its rows'. */
const columnsHashes = new WeakMap<object, string>();
const partsHash = (parts: TreeParts) => {
  let columns = columnsHashes.get(parts.columns);
  if (columns === undefined) {
    columns = hash(Object.values(parts.columns).join(","));
    columnsHashes.set(parts.columns, columns);
  }
  return `${columns}:${hash(Object.values(parts.rows).join(","))}`;
};
