/**
 * The playground as a viewer uses it, drawn in Chromium: its sheets, the arrows on hovering a
 * value, sorting, a value's history, entering a value, and its language. Its settings are kept
 * in tare in memory, reset after each test.
 */
import type { SheetHandle } from "@nico.lindenlauf/corollary";
import { LINKS_DEFAULTS, SheetLinks, useLinkTarget } from "@nico.lindenlauf/corollary/react";
import { tare } from "@nico.lindenlauf/tare";
import { afterEach, beforeAll, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { App } from "../src/App.tsx";
import { engine, SETUPS, type SheetSetup } from "../src/engine.tsx";
import { SHEET, VIEWER } from "../src/settings.ts";

beforeAll(() => tare.start({ storage: null }));
afterEach(() => tare.reset(""));

/** The arrows drawn now: the strokes of the engine's SVG over the page. */
const strokes = () => document.querySelectorAll("svg path").length;

it("draws the shop: its widgets, its products nested, each value by its kind's template", async () => {
  const screen = await render(<App />);
  await expect.element(screen.getByRole("heading", { name: "Products" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Market" })).toBeVisible();
  // Rows a column makes, under the row making them; a choice as a badge; money in euros.
  await expect.element(screen.getByText("Size M")).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "In stock" }).first()).toBeVisible();
  await expect.element(screen.getByText(/ €$/).first()).toBeVisible();
  // A comment of the app's kind, as its template draws it.
  await expect.element(screen.getByRole("link", { name: "Nested rows" })).toBeVisible();
  // What auto-hiding leaves out, named.
  await expect.element(screen.getByText("Auto-hidden: Id")).toBeVisible();
});

it("draws arrows from what a value reads and to what reads it, while hovered or kept", async () => {
  const screen = await render(<App />);
  const title = screen.getByRole("button", { name: /^With VAT/ });
  await expect.element(title).toBeVisible();
  await expect.poll(() => document.querySelector(".activity")?.textContent).toBe("Up to date");
  expect(strokes()).toBe(0);

  await title.hover();
  await expect.poll(strokes).toBeGreaterThan(0);
  await screen.getByRole("heading", { name: "Products" }).hover();
  await screen.getByText("Corollary playground").hover();
  await expect.poll(strokes).toBe(0);

  // Kept, they stay.
  await screen
    .getByRole("columnheader", { name: /^With VAT/ })
    .getByTitle("Keep its arrows shown")
    .click();
  await screen.getByText("Corollary playground").hover();
  await expect.poll(strokes).toBeGreaterThan(0);
});

it("shows no arrows of what is taken out under the pointer, or with the focus", async () => {
  const { id, params, options } = SETUPS.shop;
  const shop = await engine.open(id, params, options);
  const shownBy = { hover: true, focus: true, keep: "one" } as const;
  const price = { in: "table", item: "products", column: "price" } as const;
  const Title = () => <button {...useLinkTarget(price).props}>Price</button>;
  /** Told as the title is, and never under the pointer itself. */
  const Told = () => <output>{useLinkTarget(price).shown ? "Shown" : "Left"}</output>;
  const page = (there: boolean) => (
    <SheetLinks {...LINKS_DEFAULTS} sheet={shop} shownBy={shownBy}>
      {there && <Title />}
      <Told />
      <p>Elsewhere</p>
    </SheetLinks>
  );
  const screen = await render(page(true));
  const told = screen.getByRole("status");
  await screen.getByRole("button").hover();
  await expect.element(told).toHaveTextContent("Shown");
  await screen.rerender(page(false));
  await expect.element(told).toHaveTextContent("Left");

  await screen.getByText("Elsewhere").hover();
  await screen.rerender(page(true));
  await userEvent.tab();
  await expect.element(screen.getByRole("button")).toHaveFocus();
  await expect.element(told).toHaveTextContent("Shown");
  await screen.rerender(page(false));
  await expect.element(told).toHaveTextContent("Left");
});

it("shows no arrows of what the sheet replacing one no longer has, while still hovered", async () => {
  const open = ({ id, params, options }: SheetSetup) => engine.open(id, params, options);
  const [shop, dice] = await Promise.all([open(SETUPS.shop), open(SETUPS.dice)]);
  /** A page drawing the header of the shop's products, whatever its sheet. */
  const page = (sheet: SheetHandle) => (
    <SheetLinks {...LINKS_DEFAULTS} sheet={sheet}>
      <Header />
    </SheetLinks>
  );
  const Header = () => {
    const header = useLinkTarget({ in: "table", item: "products" });
    return <h2 {...header.props}>{header.shown ? "Shown" : "Not shown"}</h2>;
  };
  const screen = await render(page(shop));
  await screen.getByRole("heading").hover();
  await expect.element(screen.getByText("Shown", { exact: true })).toBeVisible();
  await screen.rerender(page(dice));
  await expect.element(screen.getByText("Not shown")).toBeVisible();
});

it("stays drawn as the shop opens over more days, its days following", async () => {
  const screen = await render(<App />);
  const day = screen.getByRole("slider", { name: "Day" });
  await expect.element(day).toHaveAttribute("max", "13");
  await expect.element(screen.getByText("Size M")).toBeVisible();
  const table = document.querySelector("table");
  await screen.getByRole("combobox", { name: "Over" }).selectOptions("28 days");
  await expect.element(day).toHaveAttribute("max", "27");
  await expect.element(screen.getByText("Size M")).toBeVisible();
  // The same element: the page never went.
  expect(document.querySelector("table")).toBe(table);
});

it("sorts by a column's title, the sort kept in tare and undone", async () => {
  const screen = await render(<App />);
  const title = screen.getByRole("button", { name: /^Price/ });
  await expect.element(title).toBeVisible();
  await title.click();
  await title.click();
  await expect
    .poll(() => tare.read("shop/tables/products/sort"))
    .toEqual([{ id: "price", desc: true }]);
  await expect.element(screen.getByRole("button", { name: "Price ↓" })).toBeVisible();
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect.element(screen.getByRole("button", { name: "Price ↑" })).toBeVisible();
});

it("opens a value's history, charted by its kind's template", async () => {
  const screen = await render(<App />);
  const apple = screen.getByRole("row").filter({ hasText: "Apple" });
  const price = apple.getByTitle("Its history").first();
  await expect.element(price).toBeVisible();
  await price.click();
  const dialog = screen.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByRole("img")).toBeVisible();
  await expect.poll(() => document.querySelectorAll('[role="dialog"] polyline').length).toBe(1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});

it("shows what stands in for what isn't entered, in its editor", async () => {
  const screen = await render(<App />);
  const home = screen.getByRole("textbox", { name: "Home region" });
  await expect.element(home).toHaveAttribute("placeholder", "eu");
  // Of the products a filter used in calculations leaves.
  await userEvent.selectOptions(screen.getByLabelText("Filter Region"), "us");
  await expect.element(home).toHaveAttribute("placeholder", "us");
  await userEvent.fill(home, "eu");
  await expect.poll(() => tare.read("shop/widgets/market/entries/home/input")).toBe("eu");
});

it("enters how many of a die are thrown, in the dice", async () => {
  tare.write(SHEET, "dice");
  const screen = await render(<App />);
  await expect.element(screen.getByRole("heading", { name: "This run" })).toBeVisible();
  const d6 = screen.getByRole("row").filter({ hasText: "d6" });
  const thrown = d6.getByRole("spinbutton", { name: "Thrown" });
  await expect.element(thrown).toHaveValue(1);
  await userEvent.fill(thrown, "3");
  await expect
    .poll(() => tare.read("dice/tables/dice/columns/count/input"))
    .toEqual({ '["d6"]': 3 });
  // The expected value of three throws.
  await expect.element(d6.getByText("10.50")).toBeVisible();
});

it("names choices in the viewer's language", async () => {
  tare.write(VIEWER, "de");
  const screen = await render(<App />);
  await expect.element(screen.getByRole("cell", { name: "Europa" }).first()).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "Vorrätig" }).first()).toBeVisible();
});
