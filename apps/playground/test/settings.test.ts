/**
 * Settings kept one by one (settingsByPath): each read at its path, its default where none is
 * kept; followed from the first read on, only what is told changed read again, what stays the same
 * the same objects, and the sheet told of a change only; what a socket asks for read as it is
 * written.
 */
import {
  settingPaths,
  settingsByPath,
  type SettingPath,
  type SettingsByPath,
  type SheetSettings,
} from "@nico.lindenlauf/corollary";
import { expect, it } from "vitest";
import { sheetOf } from "../src/sheets.ts";
import { SHOP, SHOP_OBSERVATIONS, testEngine } from "./support.ts";

const slot = { position: "^", averagePast: 0, averageFuture: 0, averageInCalculations: false };
const DEFAULTS: SheetSettings = {
  autoHide: true,
  tables: {
    t: {
      links: true,
      sort: [],
      toggled: [],
      pinned: [],
      columns: { a: { ...slot, width: null, filter: null, filterInCalculations: true } },
    },
  },
  widgets: {
    w: { links: true, entries: { x: { ...slot, input: 1 }, y: { ...slot } } },
    v: { links: false, entries: { z: { ...slot } } },
  },
};

const WIDTH: SettingPath = ["tables", "t", "columns", "a", "width"];
const X: SettingPath = ["widgets", "w", "entries", "x", "input"];

/** A store of settings by path, counting its reads, its listener told by hand. */
const store = () => {
  const kept = new Map<string, unknown>();
  let told: ((changed: readonly SettingPath[] | null) => void) | null = null;
  const of = {
    reads: 0,
    kept,
    tell: (changed: readonly SettingPath[] | null) => told?.(changed),
    byPath: {
      read: (path) => {
        of.reads++;
        return kept.get(path.join("/"));
      },
      write: (request) => {
        for (const { path, value } of request) kept.set(path.join("/"), value);
      },
      subscribe: (listener) => {
        told = listener;
        return () => {
          told = null;
        };
      },
    } satisfies SettingsByPath,
  };
  return of;
};

it("lists every setting with its value", () => {
  const paths = settingPaths(DEFAULTS);
  expect(paths).toContainEqual([["autoHide"], true]);
  expect(paths).toContainEqual([WIDTH, null]);
  expect(paths).toContainEqual([X, 1]);
  expect(paths).toContainEqual([["widgets", "v", "links"], false]);
  // 1 + a table's 4 and its column's 7 + two widgets' links and their entries' 4, 5 and 4.
  expect(paths).toHaveLength(1 + 4 + 7 + 2 + 4 + 5 + 4);
});

it("reads each setting at its path, its default where none is kept", () => {
  const of = store();
  of.kept.set(WIDTH.join("/"), 120);
  const { settings } = settingsByPath(DEFAULTS, of.byPath);
  const read = settings.get();
  expect(read.tables.t.columns.a.width).toBe(120);
  expect(read.widgets.w.entries.x.input).toBe(1);
  // What holds nothing kept is the default's own.
  expect(read.widgets).toBe(DEFAULTS.widgets);
});

it("followed, reads again only what is told changed, the rest the same objects", () => {
  const of = store();
  const { settings } = settingsByPath(DEFAULTS, of.byPath);
  let heard = 0;
  const stop = settings.subscribe(() => heard++);
  const before = settings.get();
  of.reads = 0;

  of.kept.set(X.join("/"), 5);
  of.tell([X]);
  const after = settings.get();
  expect(of.reads).toBe(1);
  expect(heard).toBe(1);
  expect(after.widgets.w.entries.x.input).toBe(5);
  expect(after.widgets.w.entries.y).toBe(before.widgets.w.entries.y);
  expect(after.widgets.v).toBe(before.widgets.v);
  expect(after.tables).toBe(before.tables);

  // Told of a change that changes nothing: nothing to tell, the same object.
  of.tell([X]);
  expect(heard).toBe(1);
  expect(settings.get()).toBe(after);

  // Not told which: every one read again, and still the same object where none changed.
  of.reads = 0;
  of.tell(null);
  expect(of.reads).toBe(settingPaths(DEFAULTS).length);
  expect(settings.get()).toBe(after);
  stop();
});

it("reads what a socket asks for as it is written", () => {
  const of = store();
  const { settings, onRequest } = settingsByPath(DEFAULTS, of.byPath);
  let heard = 0;
  const stop = settings.subscribe(() => heard++);
  onRequest([{ path: WIDTH, value: 80 }]);
  // Before the store tells: the next socket reads it.
  expect(settings.get().tables.t.columns.a.width).toBe(80);
  expect(heard).toBe(1);
  stop();
});

it("left by every listener, reads anew", () => {
  const of = store();
  const { settings } = settingsByPath(DEFAULTS, of.byPath);
  settings.subscribe(() => {})();
  of.kept.set("autoHide", false);
  expect(settings.get().autoHide).toBe(false);
});

it("reads each setting once as its sheet opens, and what changes before any listens", async () => {
  const engine = testEngine();
  const defaults = engine.defaultsOf(sheetOf("shop", SHOP));
  const of = store();
  const { settings, onRequest } = settingsByPath(defaults, of.byPath);
  const sheet = await engine.open("shop", SHOP, {
    settings,
    onRequest,
    observations: { get: () => SHOP_OBSERVATIONS, subscribe: () => () => {} },
    width: () => ({ start: 100, min: 50 }),
    replaces: null,
    signal: null,
  });
  of.kept.set("autoHide", false);
  of.tell([["autoHide"]]);
  expect(settings.get().autoHide).toBe(false);
  sheet.retain();
  expect(of.reads).toBe(settingPaths(defaults).length + 1);
  sheet.release();
  engine.close();
});
