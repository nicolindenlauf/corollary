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
beforeEach(() => {
  waiting = new Map();
  opened = [];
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
vi.spyOn(engine, "open").mockImplementation(async (...asked) => {
  const sheet = await open(...asked);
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

const OPTIONS: Record<SheetId, OpenOptions> = {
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
    // One asked for no more when it opens is never drawn, nor held.
    await opens(8);
    await expect.poll(() => opened.length).toBe(2);
    await expect.element(drawn).toHaveTextContent("Products 7");
    expect(held()).toEqual([7]);

    await opens(9);
    await expect.element(drawn).toHaveTextContent("Products 9");
    expect(held()).toEqual([9]);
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
  // And back, the one it was let go of: opened anew.
  await screen.rerender(<Page id="shop" days={7} />);
  await expect.element(drawn).toHaveTextContent("Opening");
  expect(held()).toEqual([]);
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
