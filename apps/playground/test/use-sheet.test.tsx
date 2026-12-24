/**
 * A sheet opened while it is drawn (useSheet): the one before stays drawn, and held, until the
 * one replacing it has opened; one of another id doesn't; whatever is drawn no more is let go of.
 * Each sheet opens when its test says so.
 */
import { createEngine, type OpenOptions, type SheetHandle } from "@nico.lindenlauf/corollary";
import { useSheet } from "@nico.lindenlauf/corollary/react";
import { Component, type ReactNode, StrictMode } from "react";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { PAGE_CONFIG, SETUPS } from "../src/engine.tsx";
import { sheetOf, type SheetId } from "../src/sheets.ts";
import { SHOP } from "./support.ts";

/** What a sheet asked for waits for, by its days: to open, or to fail. */
let waiting: Map<number, { open: () => void; fail: () => void }>;
/** Every sheet opened, with how often it was retained and released. */
let opened: SheetHandle[];
/** The sheet each one asked for was to be opened in place of (see OpenOptions.replaces). */
let asked: OpenOptions["replaces"][];
/** The days of those given up before they had opened (see OpenOptions.signal). */
let givenUp: number[];
beforeEach(() => {
  waiting = new Map();
  opened = [];
  asked = [];
  givenUp = [];
});

const engine = createEngine({
  ...PAGE_CONFIG,
  dev: false,
  workers: { ...PAGE_CONFIG.workers, count: 1 },
  sheets: async (id, params) => {
    if (id === "shop")
      await new Promise<void>((resolve, reject) =>
        waiting.set((params as typeof SHOP).days, {
          open: resolve,
          fail: () => reject(new Error("No such days")),
        }),
      );
    return sheetOf(id, params);
  },
});
afterAll(() => engine.close());

const open = engine.open;
vi.spyOn(engine, "open").mockImplementation(async (id, params, options) => {
  asked.push(options.replaces);
  const sheet = await open(id, params, options).catch((error: unknown) => {
    if (error === options.signal?.reason) givenUp.push((params as typeof SHOP).days);
    throw error;
  });
  vi.spyOn(sheet, "retain");
  vi.spyOn(sheet, "release");
  opened.push(sheet);
  return sheet;
});

/** The days of the sheets held now. */
const held = () =>
  opened
    .filter(
      ({ retain, release }) =>
        vi.mocked(retain).mock.calls.length > vi.mocked(release).mock.calls.length,
    )
    .map(({ params }) => (params as typeof SHOP | null)?.days);

/** The days of the sheet each was opened in place of, in the order they were asked for; null: of
 * none. */
const replaced = () =>
  asked.map((sheet) => (sheet === null ? null : (sheet.params as typeof SHOP).days));

const OPTIONS: Record<SheetId, Omit<OpenOptions, "replaces" | "signal">> = {
  shop: SETUPS.shop.options,
  dice: SETUPS.dice.options,
};

/** Draws its sheet's table, and the days it was opened over. */
const Page = ({ id, days }: { id: SheetId; days: number }) => {
  const sheet = useSheet(engine, id, id === "shop" ? { ...SHOP, days } : null, OPTIONS[id]);
  if (sheet === null) return <output>Opening</output>;
  const { def } = sheet.table(id === "shop" ? "products" : "dice").get();
  const over = (sheet.params as typeof SHOP | null)?.days;
  return <output>{[def.meta.title, over].join(" ")}</output>;
};

const opens = async (days: number) => {
  await expect.poll(() => waiting.has(days)).toBe(true);
  waiting.get(days)!.open();
};

it.each([false, true])(
  "stays drawn until the one replacing it has opened (strict: %s)",
  async (strict) => {
    const page = (days: number) =>
      strict ? (
        <StrictMode>
          <Page id="shop" days={days} />
        </StrictMode>
      ) : (
        <Page id="shop" days={days} />
      );
    const screen = await render(page(7));
    const drawn = screen.getByRole("status");
    await expect.element(drawn).toHaveTextContent("Opening");
    await opens(7);
    await expect.element(drawn).toHaveTextContent("Products 7");

    await screen.rerender(page(8));
    await screen.rerender(page(9));
    // One asked for no more when it could open is given up: never drawn, nor held.
    await opens(8);
    await expect.poll(() => givenUp).toEqual([8]);
    await expect.element(drawn).toHaveTextContent("Products 7");
    expect(held()).toEqual([7]);

    await opens(9);
    await expect.element(drawn).toHaveTextContent("Products 9");
    await expect.poll(held).toEqual([9]);
    // Each opened in place of the one drawn then. (Strict, React opens the first twice.)
    expect(replaced()).toEqual(strict ? [null, null, 7, 7] : [null, 7, 7]);
    await screen.unmount();
    expect(held()).toEqual([]);
  },
);

it("draws none of another id until it has opened", async () => {
  const screen = await render(<Page id="shop" days={7} />);
  const drawn = screen.getByRole("status");
  await opens(7);
  await expect.element(drawn).toHaveTextContent("Products 7");
  // The page asks for the dice's table at once: the shop has none.
  await screen.rerender(<Page id="dice" days={7} />);
  await expect.element(drawn).toHaveTextContent("Dice");
  expect(held()).toEqual([undefined]);
  expect(replaced()).toEqual([null, null]);
  // And back, the one it was let go of: opened anew.
  await screen.rerender(<Page id="shop" days={7} />);
  await expect.element(drawn).toHaveTextContent("Opening");
  expect(held()).toEqual([]);
});

it("opens a sheet given no params", async () => {
  const Dice = () => {
    const sheet = useSheet(engine, "dice", undefined, OPTIONS.dice);
    return <output>{sheet === null ? "Opening" : sheet.table("dice").get().def.meta.title}</output>;
  };
  const screen = await render(<Dice />);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Dice");
});

class Boundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null };
  static getDerivedStateFromError = ({ message }: Error) => ({ message });
  override render() {
    const { message } = this.state;
    return message === null ? this.props.children : <p role="alert">{message}</p>;
  }
}

it("throws where the one replacing it fails to open, letting go of it", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const page = (days: number) => (
    <Boundary>
      <Page id="shop" days={days} />
    </Boundary>
  );
  const screen = await render(page(7));
  await opens(7);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Products 7");
  await screen.rerender(page(8));
  await expect.poll(() => waiting.has(8)).toBe(true);
  waiting.get(8)!.fail();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("No such days");
  expect(held()).toEqual([]);
  logged.mockRestore();
});
