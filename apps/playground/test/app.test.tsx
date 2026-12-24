/**
 * The playground as a viewer uses it, drawn in Chromium: its sheets, the arrows on hovering a
 * value, sorting, a value's history, entering a value, and its language. Its settings are kept
 * in tare in memory, reset after each test.
 */
import type { Loader, SheetHandle } from "@nico.lindenlauf/corollary";
import { LINKS_DEFAULTS, SheetLinks, useLinkTarget } from "@nico.lindenlauf/corollary/react";
import { tare } from "@nico.lindenlauf/tare";
import { afterEach, beforeAll, expect, it, vi, onTestFinished } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { App } from "../src/App.tsx";
import { engine, SETUPS, type SheetSetup, shopSetup } from "../src/engine.tsx";
import { SHEET, VIEWER } from "../src/settings.ts";
import { sheetOf } from "../src/sheets.ts";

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

it.each(["the page", "an area that scrolls"])(
  "keeps its arrows on what they are of as something above grows in %s",
  async (where) => {
    const screen = await render(<App />);
    const main = document.querySelector("main")!;
    // As large as it was, whatever grows in it.
    if (where !== "the page") Object.assign(main.style, { height: "800px", overflow: "auto" });
    // The browser doesn't scroll with what grows, which would have them measured again.
    const page = document.documentElement;
    page.style.overflowAnchor = main.style.overflowAnchor = "none";
    onTestFinished(() => void page.style.removeProperty("overflow-anchor"));
    const above = document.createElement("div");
    main.prepend(above);
    await screen
      .getByRole("columnheader", { name: /^With VAT/ })
      .getByTitle("Keep its arrows shown")
      .click();
    await screen.getByText("Corollary playground").hover();
    await expect.poll(strokes).toBeGreaterThan(0);
    const title = document.querySelector('[data-link="products.gross"]')!;
    /** How far down from its title its arrows' nearest end is. */
    const off = () => {
      const { top } = title.getBoundingClientRect();
      const ends = [...document.querySelectorAll("svg circle")];
      return Math.min(...ends.map((end) => Math.abs(Number(end.getAttribute("cy")) - top)));
    };
    title.closest("table")!.scrollIntoView({ block: "center" });
    await expect.poll(off).toBeLessThan(1);
    const was = title.getBoundingClientRect().top;
    above.style.height = "60px";
    expect(title.getBoundingClientRect().top).toBeCloseTo(was + 60);
    await expect.poll(off).toBeLessThan(1);
    above.remove();
  },
);

it("draws arrows to the one of a family of widgets chosen now", async () => {
  /** Whether a slot's element is related to the arrows shown (see toldClass). */
  const related = (key: string) =>
    document.querySelector(`[data-link="${key}"]`)?.classList.contains("related") ?? false;
  const screen = await render(<App />);
  const home = screen.getByText("VAT at home", { exact: true });
  await expect.element(home).toBeVisible();
  await expect.poll(() => document.querySelector(".activity")?.textContent).toBe("Up to date");

  await home.hover();
  await expect.poll(() => related("region-eu/vat")).toBe(true);
  expect(related("market/home")).toBe(true);
  expect(related("region-us/vat")).toBe(false);

  // Chosen anew, the arrows follow.
  tare.write("shop/widgets/market/entries/home/input", "us");
  await expect.poll(() => related("region-us/vat")).toBe(true);
  expect(related("region-eu/vat")).toBe(false);

  // A column's, to those its rows choose: here both.
  await screen.getByRole("button", { name: /^With VAT/ }).hover();
  await expect.poll(() => related("region-eu/factor") && related("region-us/factor")).toBe(true);
});

it("keeps the arrows to the one chosen while the choice is calculated again", async () => {
  const { id, params, options, kept } = SETUPS.shop;
  const shop = await engine.open(id, params, { ...options, replaces: null, signal: null });
  shop.retain();
  /** The region widgets' entries at the arrows' ends, each time they were drawn. */
  const drawn: string[] = [];
  const told: typeof LINKS_DEFAULTS.told = {
    ...LINKS_DEFAULTS.told,
    target: (target, now) => {
      const regions = now.links.flatMap(({ from }) =>
        from.in === "widget" && from.item.startsWith("region-") ? [from.item] : [],
      );
      if (now.shown.length > 0) drawn.push(regions.join(" "));
      return LINKS_DEFAULTS.told.target(target, now);
    },
  };
  const HomeVat = () => {
    const { props } = useLinkTarget({ in: "widget", item: "market", entry: "homeVat" });
    return <h2 {...props}>VAT at home</h2>;
  };
  const page = (sheet: SheetHandle) => (
    <SheetLinks {...LINKS_DEFAULTS} sheet={sheet} told={told}>
      <HomeVat />
    </SheetLinks>
  );
  const screen = await render(page(shop));
  const homeVat = shop.widget("market").cell("homeVat");
  const vat = () => {
    const state = homeVat.get();
    return state.status === "ready" ? state.value : state.status;
  };
  await expect.poll(vat).toBe(19);
  await screen.getByRole("heading").hover();
  await expect.poll(() => drawn.at(-1)).toBe("region-eu");

  // A filter used in calculations: the home region is worked out again, and comes out the same.
  drawn.length = 0;
  const filter = ["tables", "products", "columns", "price", "filter"] as const;
  kept.onRequest([{ path: filter, value: { min: 0.1 } }]);
  shop.widget("region-eu").enter("vat", 20);
  await expect.poll(vat).toBe(20);
  expect(drawn.filter((regions) => regions !== "region-eu")).toEqual([]);

  // Another one chosen: from the one before to it, never to none.
  shop.widget("market").enter("home", "us");
  await expect.poll(() => drawn.at(-1)).toBe("region-us");
  expect(drawn).not.toContain("");

  // Nor while a sheet opened in its place, over other days, works it out.
  drawn.length = 0;
  const other = shopSetup(7);
  const next = await engine.open(id, other.params, {
    ...other.options,
    replaces: shop,
    signal: null,
  });
  next.retain();
  await screen.rerender(page(next));
  await expect.poll(() => next.get().activity.calculating).toBe(true);
  await expect.poll(() => next.get().activity.calculating).toBe(false);
  expect(new Set(drawn)).toEqual(new Set(["region-us"]));
  shop.release();
  next.release();
});

it("shows no arrows of what is taken out under the pointer, or with the focus", async () => {
  const { id, params, options } = SETUPS.shop;
  const shop = await engine.open(id, params, { ...options, replaces: null, signal: null });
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
  const open = ({ id, params, options }: SheetSetup) =>
    engine.open(id, params, { ...options, replaces: null, signal: null });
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
  await expect.poll(() => document.querySelector(".pending")).toBeNull();
  const table = document.querySelector("table")!;
  const page = () =>
    JSON.stringify({
      names: [...table.querySelectorAll("tbody td:first-child")].map((cell) => cell.textContent),
      titles: table.querySelectorAll("thead tr:last-child th").length,
      blank: document.querySelectorAll(".pending").length,
    });
  const doing = () => document.querySelector(".activity")!.textContent;
  await expect.poll(doing).toBe("Up to date");
  // What it shows, and says it is doing, in every frame until the shop is calculated over them.
  const seen = { pages: new Set([page()]), doing: new Set([doing()]) };
  let watching = true;
  const watch = () => {
    if (!watching) return;
    seen.pages.add(page());
    seen.doing.add(doing());
    requestAnimationFrame(watch);
  };
  watch();
  await screen.getByRole("combobox", { name: "Over" }).selectOptions("28 days");
  await expect.element(day).toHaveAttribute("max", "27");
  await expect.poll(doing).toBe("Up to date");
  watching = false;
  expect([...seen.pages]).toHaveLength(1);
  expect([...seen.doing]).toEqual(["Up to date", "Loading…", "Calculating…"]);
  // The same element: the page never went.
  expect(document.querySelector("table")).toBe(table);
});

it("goes on drawing its values while they are calculated again, for another day", async () => {
  const screen = await render(<App />);
  const apple = screen.getByRole("row").filter({ hasText: "Apple" });
  await expect.element(apple.getByTitle("Its history").first()).toBeVisible();
  await expect.poll(() => document.querySelector(".pending")).toBeNull();
  const drawn = apple.element();
  const was = drawn.textContent;
  let went = 0;
  let faded = 0;
  const watched = new MutationObserver(() => {
    went += drawn.querySelectorAll(".pending").length;
    faded += drawn.querySelectorAll(".again").length;
  });
  watched.observe(drawn, { subtree: true, childList: true, attributes: true });
  await userEvent.fill(screen.getByRole("slider", { name: "Day" }), "5");
  await expect.poll(() => drawn.textContent).not.toBe(was);
  await expect.poll(() => drawn.querySelector(".again")).toBeNull();
  watched.disconnect();
  expect(went).toBe(0);
  expect(faded).toBeGreaterThan(0);
});

it("tells what its sheet couldn't load", async () => {
  const { opened } = sheetOf("shop", SETUPS.shop.params).data as Record<string, Loader<unknown>>;
  const load = vi.spyOn(opened, "load").mockRejectedValue(new Error("Offline"));
  const screen = await render(<App />);
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Couldn't load opened (Offline)");
  load.mockRestore();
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
  const redo = screen.getByRole("button", { name: "Redo" });
  await expect.element(redo).toBeDisabled();
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect.element(screen.getByRole("button", { name: "Price ↑" })).toBeVisible();
  await expect.element(redo).toBeEnabled();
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
