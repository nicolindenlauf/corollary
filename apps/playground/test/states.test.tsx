/**
 * A cell's states (see CellState) while its value is calculated again: what a page has to draw,
 * and how often it is told to.
 */
import {
  createEngine,
  withRequest,
  type CellState,
  type SheetHandle,
} from "@nico.lindenlauf/corollary";
import { useHandle } from "@nico.lindenlauf/corollary/react";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { PAGE_CONFIG } from "../src/engine.tsx";
import { SLOW } from "./states.ts";
import workerUrl from "./states.worker.ts?worker&url";
import { DICE_OBSERVATIONS } from "./support.ts";

const engine = createEngine({
  ...PAGE_CONFIG,
  ...SLOW,
  dev: false,
  workers: { ...PAGE_CONFIG.workers, url: workerUrl, count: 1 },
});
afterAll(() => engine.close());

let sheet: SheetHandle;
beforeEach(async () => {
  let settings = engine.defaultsOf(await SLOW.sheets("slow", null));
  const listeners = new Set<() => void>();
  sheet = await engine.open("slow", null, {
    settings: {
      get: () => settings,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    observations: { get: () => DICE_OBSERVATIONS, subscribe: () => () => {} },
    onRequest: (request) => {
      settings = withRequest(settings, request);
      for (const listener of listeners) listener();
    },
    width: () => ({ start: 100, min: 50 }),
  });
  sheet.retain();
});
afterEach(() => sheet.release());

const cell = (entry: string) => sheet.widget("slow").cell(entry);
const enter = (entered: number) => sheet.widget("slow").enter("entered", entered);
const shown = (state: CellState | null): unknown =>
  state?.status === "ready" ? state.value : (state?.status ?? null);

it("has what a value was before while it is calculated again: a value, a failure, none", async () => {
  const root = cell("root");
  const history = sheet.history({ widget: "slow", entry: "root" });
  const stop = root.subscribe(() => {});
  let before: unknown = null;
  for (const [entered, expected] of [
    [4, 2],
    [-1, "failed"],
    [0, "none"],
    [9, 3],
  ] as const) {
    enter(entered);
    await expect.poll(() => root.get()).toMatchObject({ status: "pending" });
    const state = root.get();
    expect(state.status === "pending" && shown(state.before)).toBe(before);
    // Its history's is the same.
    expect(history.get().current).toBe(state);
    await expect.poll(() => shown(root.get())).toBe(expected);
    before = expected;
  }
  stop();
});

it("is drawn as pending once, however often it changes until it is there", async () => {
  const drawn: CellState[] = [];
  const Root = () => {
    drawn.push(useHandle(cell("root")));
    return null;
  };
  await render(<Root />);
  await expect.poll(() => shown(drawn.at(-1)!)).toBe(1);
  drawn.length = 0;
  for (const entered of [4, 9, 16, 25]) {
    enter(entered);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await expect.poll(() => shown(drawn.at(-1)!)).toBe(5);
  // One state for each it goes on from (a slow machine gets to more than the first).
  const pending = drawn.flatMap((state) => (state.status === "pending" ? [state] : []));
  expect(pending.length).toBeGreaterThan(0);
  expect(new Set(pending).size).toBe(new Set(pending.map(({ before }) => before)).size);
});

it("draws a value that is not a number", async () => {
  const Nan = () => <output>{String(shown(useHandle(cell("nan"))))}</output>;
  const screen = await render(<Nan />);
  await expect.element(screen.getByRole("status")).toHaveTextContent("NaN");
});
