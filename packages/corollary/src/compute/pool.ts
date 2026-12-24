/**
 * The calculation workers (see worker/entry.ts), PageConfig.workers of them, and the queue of
 * items they calculate (see protocol.ts's Target): every value the page shows is calculated by
 * one of them, so nothing calculated freezes the page. Each worker has every
 * session's rows (see SessionData). A worker with nothing to calculate takes the first item of
 * the queue it may: one whose affinity (see Item) no worker has taken yet, or one it has (a
 * tree's items at an observation, or of a partition of the observations, are one worker's job:
 * its series' observations there and its values there are in that worker's memory); one that
 * paused to load data, only the worker that loads it; any other, any worker. The queue is in
 * the order of the items' priorities, which their sheet gives (see Sheet: what is on screen
 * first, what an item needs just before it); nothing is sent to a worker ahead of time, so
 * nothing waits behind what no longer matters.
 *
 * In the terms of Mokhov, Mitchell & Peyton Jones (Build Systems à la Carte, ICFP 2018), this is
 * a parallel restarting scheduler (§4.1.2, §6.2): n workers take items from one queue; an item
 * whose values need what another builds is paused, and queued again once it has it (see
 * Sheet's `dep`: what it needs goes just before it). Keeping the items of an affinity on one
 * worker is affinity scheduling (Squillante & Lazowska 1993): it holds their series'
 * observations, and the values of its trace store (see worker/traces.ts), in its memory.
 *
 * An item's clock runs while its worker calculates a part of it (a row, see FromWorker's
 * `progress`), not while it waits: a part past PageConfig.workers.timeLimit is too long, and its
 * worker, which can't be interrupted otherwise, is replaced; a new time limit times the parts
 * calculating then by it. A worker failing outside its items (e.g.
 * its scripts not loading) ends, the item it calculated failing with its error; its slot stays
 * empty until the viewer retries (see `retry`). Workers load their scripts one at a time, in
 * turns (see `pageLoads`).
 */
import type { PageConfig } from "../api.ts";
import { tellAll } from "../engine/listeners.ts";
import type {
  FromWorker,
  SessionData,
  Task,
  ToWorker,
  WantedValue,
  WantedRows,
  Wired,
  Wires,
} from "./protocol.ts";

/** What becomes of an item (see Item), told to its sheet. */
export type ItemListener = {
  /** Values of it calculated (see FromWorker's `progress`). */
  progress: (values: [string, Wired][]) => void;
  /** Its attempt calculated all it could: the rest needs these values and these rows gathered
   * (see Task), and the data it loads (`loading`, see `dataLoaded`). Requeued (see
   * Pool.requeue) once it has them. */
  paused: (values: WantedValue[], rows: WantedRows[], loading: boolean) => void;
  /** The data it paused for has loaded, or won't (its worker ended): requeued, it loads anew. */
  dataLoaded: () => void;
  done: () => void;
  /** A part of it (see FromWorker's `progress`) took too long: its worker was replaced. */
  timedOut: (part: string) => void;
  /** The engine failed on it (its worker, or its code): what it hasn't calculated fails. */
  failed: (message: string) => void;
};

/** An item of the queue (see protocol.ts's Target). */
export type Item = {
  readonly id: number;
  readonly session: string;
  /** Its next attempt: given anew by its sheet before it is requeued. */
  task: Omit<Task, "id">;
  priority: number;
  /** What tells the worker calculating it (see above): items of the same affinity go to the
   * same worker; null: any worker may. */
  readonly affinity: string | null;
  state: "queued" | "running" | "paused" | "ended";
  /** The worker it waits for data in (see above). */
  bound: number | null;
  /** The worker holding series' observations in memory for it (see worker/entry.ts's load),
   * until it is done there or let go of. */
  pinnedIn: number | null;
  listener: ItemListener | null;
};

type Slot = {
  index: number;
  /** Its worker, once started in its turn (see Pool.pageLoads): what is sent to it waits in
   * `unsent` until then. */
  worker: Worker | null;
  unsent: ToWorker[];
  /** Whether it asks for an item (see FromWorker's `ready`), the item it calculates, the part
   * of it (see FromWorker's `progress`), since when, and the timer ending it; how long each part
   * of the attempt has calculated so far (a row may be calculated in parts, e.g. its filters'
   * values first, see worker/entry.ts). */
  ready: boolean;
  running: Item | null;
  part: string | null;
  since: number;
  timer: ReturnType<typeof setTimeout> | null;
  spent: Map<string, number>;
};

/** The items queued, in the order workers take them: by priority, of the same one those added
 * first. Kept in order as they come, go and move: looked for anew for each item a worker takes,
 * a long table's would be walked through as often as it has rows. */
class Queue {
  private readonly items: Item[] = [];

  /** Where an item is, or goes. */
  private at({ priority, id }: Item): number {
    let [low, high] = [0, this.items.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      const other = this.items[middle];
      if (other.priority < priority || (other.priority === priority && other.id < id))
        low = middle + 1;
      else high = middle;
    }
    return low;
  }

  add(item: Item) {
    this.items.splice(this.at(item), 0, item);
  }

  /** Takes an item out, at the priority it was added with. */
  remove(item: Item) {
    const at = this.at(item);
    if (this.items[at] === item) this.items.splice(at, 1);
  }

  find(wanted: (item: Item) => boolean): Item | undefined {
    return this.items.find(wanted);
  }

  all(): Item[] {
    return [...this.items];
  }
}

/** A worker script on another origin (the dev server's) can't be started as a worker: a blob
 * of this page's origin imports it instead. */
const start = (script: string): Worker => {
  const url = new URL(script, location.href);
  if (url.origin === location.origin) return new Worker(url, { type: "module" });
  const blob = new Blob([`import ${JSON.stringify(url.href)};`], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(blob), { type: "module" });
};

/** The longest a timer runs, in milliseconds: one set for longer (e.g. Infinity) would end at
 * once. */
const LONGEST_TIMER = 2 ** 31 - 1;

/** What the pool is made of: its workers (see PageConfig.workers). */
type PoolConfig = { workers: PageConfig["workers"] };

/** The app's workers and their queue (see the top), started as items first need them. */
export class Pool {
  private readonly config: PoolConfig;
  /** Stops following the time limit (see `terminate`). */
  private readonly unsubscribe: () => void;
  /** Whether it is terminated (see `terminate`): nothing is calculated any more. */
  private closed = false;

  constructor(config: PoolConfig) {
    this.config = config;
    // The parts calculating now, timed by the new limit (see `clock`).
    this.unsubscribe = config.workers.timeLimit.subscribe(() => {
      for (const slot of this.slots) if (slot?.part != null) this.clock(slot, slot.part);
    });
  }

  /** Ends it for good (see Engine.close): every worker stopped, every item let go of (its
   * listener told nothing), every session and the rows sent forgotten; no item is added after. */
  terminate() {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    for (const item of this.items.values()) item.listener = null;
    for (const slot of this.slots) if (slot) this.stop(slot);
    for (const item of [...this.items.values()]) this.end(item);
    this.sessions.clear();
    this.wires.clear();
    this.affinities.clear();
  }

  /** By index: none before an item first needs it, or after its worker failed. */
  private readonly slots: (Slot | undefined)[] = [];
  /** The items not ended, by id, and those of them queued; which worker each affinity's are
   * calculated by. */
  private readonly items = new Map<number, Item>();
  private readonly queue = new Queue();
  private readonly affinities = new Map<string, number>();
  private nextItem = 1;
  /** The slots whose worker failed (see `fail`), with its error. */
  private readonly failedSlots = new Map<number, string>();
  /** The sessions open, by id (a replacement worker gets them too), with how many of their
   * items haven't ended, and whether they are to be closed once none is left (see `close`). */
  private readonly sessions = new Map<
    string,
    { data: SessionData; items: number; closing: boolean }
  >();
  /** The loaded rows sent, by id, with how many open sessions use them. */
  private readonly wires = new Map<string, { wires: Wires; sessions: number }>();
  /** Who is told when whether any item is left changes (see `busy`). */
  private readonly listeners = new Set<() => void>();
  private dispatching = false;

  /** How many workers there are at most (see PageConfig.workers). */
  get size(): number {
    return this.config.workers.count;
  }

  /** Whether items are being calculated (see useSyncExternalStore). */
  readonly busy = () => this.items.size > 0;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Adds an item to the queue (see Item). */
  add(
    session: string,
    task: Omit<Task, "id">,
    place: { priority: number; affinity: string | null },
    listener: ItemListener,
  ): Item {
    if (this.closed) throw new Error("An item of an engine closed (see Engine.close)");
    const open = this.sessions.get(session);
    if (open === undefined) throw new Error(`An item of a session not open: ${session}`);
    open.items++;
    const item: Item = {
      id: this.nextItem++,
      session,
      task,
      priority: place.priority,
      affinity: place.affinity,
      state: "queued",
      bound: null,
      pinnedIn: null,
      listener,
    };
    const was = this.items.size > 0;
    this.items.set(item.id, item);
    this.queue.add(item);
    if (!was) tellAll(this.listeners);
    this.dispatchSoon();
    return item;
  }

  /** Queues a paused item again, its task as its sheet gave it anew. */
  requeue(item: Item) {
    if (item.state !== "paused") return;
    item.state = "queued";
    this.queue.add(item);
    this.dispatchSoon();
  }

  /** Moves an item to a new place in the queue. */
  prioritize(item: Item, priority: number) {
    if (item.priority === priority) return;
    const queued = item.state === "queued";
    if (queued) this.queue.remove(item);
    item.priority = priority;
    if (!queued) return;
    this.queue.add(item);
    this.dispatchSoon();
  }

  /** An item no longer wanted: out of the queue; one being calculated is let go of once its
   * attempt is done. */
  drop(item: Item) {
    if (item.state === "ended") return;
    item.listener = null;
    if (item.state === "running") return;
    if (item.pinnedIn !== null) {
      const slot = this.slots[item.pinnedIn];
      if (slot) this.send(slot, { type: "drop", item: item.id });
    }
    this.end(item);
  }

  private end(item: Item) {
    if (item.state === "ended") return;
    if (item.state === "queued") this.queue.remove(item);
    item.state = "ended";
    this.items.delete(item.id);
    if (this.items.size === 0) tellAll(this.listeners);
    const open = this.sessions.get(item.session);
    if (open === undefined) return;
    open.items--;
    this.closeIfDone(item.session);
  }

  // --------------------------------------------------------------------------------------
  //   Sessions
  // --------------------------------------------------------------------------------------

  /** Gives every worker a session (see SessionData), and the loaded rows it uses if they
   * haven't them yet: the items added after it calculate in it. */
  open(session: SessionData, wires: Wires) {
    if (this.sessions.has(session.id)) return;
    const sent = this.wires.get(wires.id);
    if (sent === undefined) {
      this.wires.set(wires.id, { wires, sessions: 1 });
      for (const slot of this.slots) if (slot) this.send(slot, { type: "wires", wires });
    } else sent.sessions++;
    this.sessions.set(session.id, { data: session, items: 0, closing: false });
    for (const slot of this.slots) if (slot) this.send(slot, { type: "session", session });
  }

  /** Closes a session no longer used: once none of its items is left, in every worker. */
  close(session: string) {
    const open = this.sessions.get(session);
    if (open === undefined) return;
    open.closing = true;
    this.closeIfDone(session);
  }

  private closeIfDone(session: string) {
    const open = this.sessions.get(session);
    if (open === undefined || !open.closing || open.items > 0) return;
    this.sessions.delete(session);
    for (const slot of this.slots) if (slot) this.send(slot, { type: "close", session });
    const sent = this.wires.get(open.data.wires);
    if (sent !== undefined && --sent.sessions === 0) {
      this.wires.delete(open.data.wires);
      for (const slot of this.slots)
        if (slot) this.send(slot, { type: "drop-wires", id: open.data.wires });
    }
  }

  // --------------------------------------------------------------------------------------
  //   Workers
  // --------------------------------------------------------------------------------------

  /** A worker for a slot, started in its turn. */
  private spawn(index: number): Slot {
    const slot: Slot = {
      index,
      worker: null,
      unsent: [],
      ready: false,
      running: null,
      part: null,
      since: 0,
      timer: null,
      spent: new Map(),
    };
    this.slots[index] = slot;
    this.send(slot, {
      type: "setup",
      setup: { app: this.config.workers.setup },
    });
    for (const { wires } of this.wires.values()) this.send(slot, { type: "wires", wires });
    for (const { data } of this.sessions.values())
      this.send(slot, { type: "session", session: data });
    this.starts.push({
      slot,
      go: () => {
        const worker = start(this.config.workers.url);
        slot.worker = worker;
        worker.addEventListener("message", (event: MessageEvent<FromWorker>) =>
          this.receive(slot, event.data),
        );
        worker.addEventListener("error", (event) => this.fail(slot, event));
        for (const message of slot.unsent.splice(0)) worker.postMessage(message);
      },
    });
    this.nextTurn();
    return slot;
  }

  private send(slot: Slot, message: ToWorker) {
    if (slot.worker === null) slot.unsent.push(message);
    else slot.worker.postMessage(message);
  }

  /** The workers waiting for their turn to load scripts, a page's (see FromWorker's `load`)
   * before those to start (so started ones calculate first), and the one loading now: one at a
   * time, as Firefox may evaluate a module as empty when several workers load the same at once,
   * their imports of it then failing ("doesn't provide an export named"; see
   * https://github.com/sanity-io/sanity/pull/16291). */
  private readonly pageLoads: { slot: Slot; go: () => void }[] = [];
  private readonly starts: { slot: Slot; go: () => void }[] = [];
  private loading: Slot | null = null;

  private nextTurn() {
    if (this.loading !== null) return;
    const next = this.pageLoads.shift() ?? this.starts.shift();
    if (next === undefined) return;
    this.loading = next.slot;
    next.go();
  }

  /** A worker has loaded what it was loading, or ended: the next one's turn. */
  private loaded(slot: Slot) {
    if (this.loading !== slot) return;
    this.loading = null;
    this.nextTurn();
  }

  /** Ends a slot's worker: its items waiting for data in it are requeued (see
   * ItemListener.dataLoaded), nothing of it is left to start or load. */
  private stop(slot: Slot) {
    slot.worker?.terminate();
    if (slot.timer !== null) clearTimeout(slot.timer);
    slot.timer = null;
    for (const turns of [this.pageLoads, this.starts])
      turns.splice(0, turns.length, ...turns.filter((turn) => turn.slot !== slot));
    this.loaded(slot);
    if (this.slots[slot.index] === slot) this.slots[slot.index] = undefined;
    for (const item of this.items.values()) {
      // What it held in memory went with it.
      if (item.pinnedIn === slot.index) item.pinnedIn = null;
      if (item.state === "paused" && item.bound === slot.index) {
        item.bound = null;
        item.listener?.dataLoaded();
      }
    }
  }

  // --------------------------------------------------------------------------------------
  //   The queue
  // --------------------------------------------------------------------------------------

  /** Gives the workers asking for items theirs, soon: once the page's current task (e.g. adding
   * every item of a sheet) is done. */
  private dispatchSoon() {
    if (this.dispatching) return;
    this.dispatching = true;
    setTimeout(() => {
      this.dispatching = false;
      this.dispatch();
    });
  }

  private dispatch() {
    if (this.closed) return;
    if (this.queue.find(() => true) === undefined) return;
    // With every worker failed (see `fail`), one queued since fails as those before it did.
    if (this.failedSlots.size === this.config.workers.count) {
      const message = [...this.failedSlots.values()].at(-1)!;
      for (const item of this.queue.all()) {
        this.end(item);
        item.listener?.failed(message);
      }
      return;
    }
    // A worker for every slot an item may need (each started in its turn), but those failed.
    for (let index = 0; index < this.config.workers.count; index++)
      if (!this.slots[index] && !this.failedSlots.has(index)) this.spawn(index);
    for (const slot of this.slots) {
      if (!slot?.ready) continue;
      const item = this.queue.find((one) => this.mayTake(slot, one));
      if (item !== undefined) this.give(slot, item);
    }
  }

  /** Whether a worker may take an item (see above). */
  private mayTake(slot: Slot, { bound, affinity }: Item): boolean {
    if (bound !== null && bound !== slot.index) return false;
    const taken = affinity === null ? undefined : this.affinities.get(affinity);
    return taken === undefined || taken === slot.index;
  }

  private give(slot: Slot, item: Item) {
    if (item.affinity !== null) this.affinities.set(item.affinity, slot.index);
    this.queue.remove(item);
    item.state = "running";
    item.bound = null;
    slot.ready = false;
    slot.running = item;
    this.send(slot, { type: "item", session: item.session, task: { ...item.task, id: item.id } });
  }

  private receive(slot: Slot, message: FromWorker) {
    switch (message.type) {
      case "load":
        this.pageLoads.push({ slot, go: () => this.send(slot, { type: "load" }) });
        this.nextTurn();
        return;
      case "loaded":
        this.loaded(slot);
        return;
      case "ready":
        slot.ready = true;
        slot.running = null;
        this.clock(slot, null);
        // A new attempt's parts start anew.
        slot.spent.clear();
        this.dispatch();
        return;
    }
    const item = this.items.get(message.item);
    if (item === undefined) return;
    switch (message.type) {
      case "progress":
        // A new part's clock (values sent within one don't give it more time).
        if (message.next !== slot.part) this.clock(slot, message.next);
        item.listener?.progress(message.values);
        return;
      case "paused":
        this.clock(slot, null);
        item.state = "paused";
        if (message.loading) item.bound = item.pinnedIn = slot.index;
        if (item.listener === null) this.drop(item);
        else item.listener.paused(message.values, message.rows, message.loading);
        return;
      case "loaded-data":
        if (item.bound === slot.index) item.listener?.dataLoaded();
        return;
      case "done":
        this.clock(slot, null);
        this.end(item);
        item.listener?.done();
        return;
      case "failed":
        this.clock(slot, null);
        this.end(item);
        item.listener?.failed(message.message);
    }
  }

  /** Times the part of an item a worker calculates now (none: it calculates nothing), from the
   * time it has calculated so far in the attempt. */
  private clock(slot: Slot, part: string | null) {
    if (slot.timer !== null) clearTimeout(slot.timer);
    slot.timer = null;
    const now = performance.now();
    if (slot.part !== null)
      slot.spent.set(slot.part, (slot.spent.get(slot.part) ?? 0) + now - slot.since);
    slot.part = part;
    if (part === null) return;
    slot.since = now;
    slot.timer = setTimeout(
      () => this.timeOut(slot),
      Math.min(this.config.workers.timeLimit.get() - (slot.spent.get(part) ?? 0), LONGEST_TIMER),
    );
  }

  private timeOut(slot: Slot) {
    const item = slot.running;
    const part = slot.part;
    this.stop(slot);
    this.spawn(slot.index);
    if (item === null || part === null) return;
    item.state = "paused";
    if (item.listener === null) this.drop(item);
    else item.listener.timedOut(part);
  }

  /** Starts the workers that failed (see `fail`) again, as items next need them: when the
   * viewer asks (see Sheet.retry), never on its own. */
  retry() {
    this.failedSlots.clear();
    this.dispatchSoon();
  }

  /** Ends a worker that failed outside its items: not the values' failure but the engine's,
   * shown where the values are (see worker/entry.ts's attempt), not left waiting. Its slot
   * stays empty until the viewer retries (see `retry`: a worker failing so, e.g. its scripts not
   * loading, would fail again at once); with every slot so, every item left fails. */
  private fail(slot: Slot, event: Event) {
    const item = slot.running;
    this.stop(slot);
    // A script failing to load comes as a plain event, without a message (the browser's
    // console has it).
    const message =
      (event instanceof ErrorEvent && event.message) ||
      `Worker ${slot.index} failed: see the browser's console`;
    this.failedSlots.set(slot.index, message);
    // Its affinities go to the other workers.
    for (const [affinity, index] of this.affinities)
      if (index === slot.index) this.affinities.delete(affinity);
    const failing =
      this.failedSlots.size === this.config.workers.count
        ? [...this.items.values()]
        : item === null
          ? []
          : [item];
    for (const each of failing) {
      this.end(each);
      each.listener?.failed(message);
    }
  }
}
