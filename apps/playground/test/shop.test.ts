/**
 * The engine on the shop, through its API (Engine.open, the handles): every read, nesting,
 * filters and averages used in calculations, pinning, hiding and auto-hiding, sorting, and
 * histories. What each value should be is worked out of the same data (see data.ts).
 */
import { HIDDEN, localDate } from "@nico.lindenlauf/corollary";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { isCountDay, priceOf, stockOf } from "../src/data.ts";
import {
  DAYS,
  mean,
  openSheet,
  row,
  SHOP,
  SHOP_OBSERVATIONS,
  testEngine,
  valueOf,
  type Opened,
} from "./support.ts";

const engine = testEngine();
afterAll(() => engine.close());

let shop: Opened;
beforeEach(async () => {
  shop = await openSheet(engine, "shop", SHOP, SHOP_OBSERVATIONS);
});
afterEach(() => shop.release());

const LAST = DAYS.at(-1)!;
const BEFORE = DAYS.at(-2)!;

const FRUIT = row("fruit");
const APPLE = row("fruit", "apple");
const PEAR = row("fruit", "pear");
const MANGO = row("fruit", "mango");
const SEASONAL = row("seasonal");
const DURIAN = row("seasonal", "durian");
const CLOTHES = row("clothes");
const CAP = row("clothes", "cap");
const SHIRT = row("clothes", "shirt");
const SIZES = ["S", "M", "L"].map((size) => row("clothes", "shirt", size));

/** The products with a SKU: their row, name, SKU and region. */
const LEAVES = [
  { key: APPLE, name: "Apple", sku: "F-APL", region: "eu" },
  { key: PEAR, name: "Pear", sku: "F-PER", region: "eu" },
  { key: MANGO, name: "Mango", sku: "F-MNG", region: "us" },
  { key: DURIAN, name: "Durian", sku: "S-DUR", region: "us" },
  { key: CAP, name: "Cap", sku: "C-CAP", region: "us" },
  ...["S", "M", "L"].map((size, index) => ({
    key: SIZES[index],
    name: `Size ${size}`,
    sku: `C-TS-${size}`,
    region: "eu",
  })),
];

/** The products by their price with VAT, the cheapest first. */
const byGross = () =>
  LEAVES.toSorted(
    (a, b) => priceOf(a.sku, LAST) * FACTOR[a.region] - priceOf(b.sku, LAST) * FACTOR[b.region],
  );

/** The keys of the rows above a row, the top first. */
const above = (key: string) => {
  const ids = JSON.parse(key) as string[];
  return ids.slice(0, -1).map((_, index) => row(...ids.slice(0, index + 1)));
};

const FACTOR: Record<string, number> = { eu: 1.19, us: 1.07 };

/** A SKU's stock as of a day: as counted last (none before its first count). */
const stockAsOf = (sku: string, day: string) => {
  const counted = DAYS.filter((one) => one <= day && isCountDay(one)).at(-1);
  return counted === undefined ? "none" : stockOf(sku, counted);
};

const products = () => shop.sheet.table("products");
const cell = (key: string, column: string) => products().cell(key, column);
const entry = (widget: string, id: string) => shop.sheet.widget(widget).cell(id);

describe("reads", () => {
  it("of the row's data, and of its series as of the day shown", async () => {
    await expect.poll(() => valueOf(cell(APPLE, "name"))).toBe("Apple");
    await expect.poll(() => valueOf(cell(APPLE, "region"))).toBe("eu");
    await expect.poll(() => valueOf(cell(APPLE, "price"))).toBe(priceOf("F-APL", LAST));
    await expect.poll(() => valueOf(cell(APPLE, "stock"))).toBe(stockAsOf("F-APL", LAST));

    shop.observe(DAYS[4]);
    await expect.poll(() => valueOf(cell(APPLE, "price"))).toBe(priceOf("F-APL", DAYS[4]));
    // Counted every third day: as counted last, until counted again.
    await expect.poll(() => valueOf(cell(APPLE, "stock"))).toBe(stockAsOf("F-APL", DAYS[4]));
  });

  it("of a series none before its first observation", async () => {
    await expect.poll(() => valueOf(cell(DURIAN, "price"))).toBe(priceOf("S-DUR", LAST));
    shop.observe(DAYS[0]);
    await expect.poll(() => valueOf(cell(DURIAN, "price"))).toBe("none");
    // What reads it is none too, but what reads it with `maybe` (see the note).
    await expect.poll(() => valueOf(cell(DURIAN, "gross"))).toBe("none");
  });

  it("of related rows: children, descendants, the parent and the ancestors", async () => {
    const prices = (keys: string[], sku: (key: string) => string) =>
      keys.map((key) => priceOf(sku(key), LAST));
    const skuOf = (key: string) => LEAVES.find((leaf) => leaf.key === key)!.sku;
    // A category's price is its cheapest product's (its children's), a T-shirt's its sizes'.
    await expect
      .poll(() => valueOf(cell(FRUIT, "price")))
      .toBe(Math.min(...prices([APPLE, PEAR, MANGO], skuOf)));
    const shirt = Math.min(...prices(SIZES, skuOf));
    await expect.poll(() => valueOf(cell(SHIRT, "price"))).toBe(shirt);
    await expect
      .poll(() => valueOf(cell(CLOTHES, "price")))
      .toBe(Math.min(shirt, priceOf("C-CAP", LAST)));
    // Its stock is what the products under it have (its descendants with a SKU).
    const stock = (keys: string[]) =>
      keys.reduce((sum, key) => sum + (stockAsOf(skuOf(key), LAST) as number), 0);
    await expect.poll(() => valueOf(cell(FRUIT, "stock"))).toBe(stock([APPLE, PEAR, MANGO]));
    await expect.poll(() => valueOf(cell(CLOTHES, "stock"))).toBe(stock([CAP, ...SIZES]));
    // A product's share of its parent's stock.
    await expect
      .poll(() => valueOf(cell(APPLE, "share")))
      .toBeCloseTo((stock([APPLE]) / stock([APPLE, PEAR, MANGO])) * 100, 9);
    await expect.poll(() => valueOf(cell(FRUIT, "share"))).toBe("none");
    // A note is its own, else the nearest one above it.
    await expect.poll(() => valueOf(cell(SIZES[0], "note"))).toBe("Ships in 5 days");
    await expect.poll(() => valueOf(cell(APPLE, "note"))).toBe("none");
  });

  it("over time: the day before, and the days within a week", async () => {
    await expect
      .poll(() => valueOf(cell(APPLE, "change")))
      .toBeCloseTo((priceOf("F-APL", LAST) / priceOf("F-APL", BEFORE) - 1) * 100, 9);
    const week = DAYS.slice(-7).map((day) => priceOf("F-APL", day));
    await expect.poll(() => valueOf(cell(APPLE, "week"))).toBeCloseTo(mean(week), 9);
    // Its detail: the prices it is the mean of.
    const state = cell(APPLE, "week").get();
    expect(state.status === "ready" && state.detail).toEqual(week);

    // On the first day there is no day before.
    shop.observe(DAYS[0]);
    await expect.poll(() => valueOf(cell(APPLE, "change"))).toBe("none");
  });

  it("of one of a family of widgets, by the row's region; and what the viewer enters", async () => {
    for (const { key, sku, region } of [LEAVES[0], LEAVES[2]])
      await expect
        .poll(() => valueOf(cell(key, "gross")))
        .toBeCloseTo(priceOf(sku, LAST) * FACTOR[region], 9);
    shop.sheet.widget("region-eu").enter("vat", 25);
    await expect
      .poll(() => valueOf(cell(APPLE, "gross")))
      .toBeCloseTo(priceOf("F-APL", LAST) * 1.25, 9);
    expect(valueOf(cell(MANGO, "gross"))).toBeCloseTo(priceOf("F-MNG", LAST) * 1.07, 9);
    // Kept in tare, as the request asked.
    expect(shop.registry.read("shop/widgets/region-eu/entries/vat/input")).toBe(25);
    // Its editor draws with its cell.
    const region = shop.sheet.widget("region-eu");
    expect(region.get().entries.find(({ id }) => id === "vat")?.editor?.cell).toBe(
      region.cell("vat"),
    );
  });

  it("of one of a family of widgets, by a widget's entry", async () => {
    await expect.poll(() => valueOf(entry("market", "homeVat"))).toBe(19);
    shop.sheet.widget("market").enter("home", "us");
    await expect.poll(() => valueOf(entry("market", "homeVat"))).toBe(7);
    // The one it names now, and only it, is read.
    shop.sheet.widget("region-us").enter("vat", 8);
    await expect.poll(() => valueOf(entry("market", "homeVat"))).toBe(8);
    // Naming none, it is none.
    shop.sheet.widget("market").enter("home", "mars");
    await expect.poll(() => valueOf(entry("market", "homeVat"))).toBe("none");
  });

  it("of every row a table lists, as filters used in calculations leave them", async () => {
    const index = (region?: string) =>
      mean(
        LEAVES.filter((leaf) => region === undefined || leaf.region === region).map(({ sku }) =>
          priceOf(sku, LAST),
        ),
      );
    await expect.poll(() => valueOf(entry("market", "index"))).toBeCloseTo(index(), 9);
    await expect.poll(() => valueOf(entry("market", "cheapest"))).toBe(byGross()[0].name);

    products().filter("region", "eu");
    await expect.poll(() => valueOf(entry("market", "index"))).toBeCloseTo(index("eu"), 9);
    // The rows it hides; those with rows passing under them stay for context (not counted).
    expect(products().get().count).toEqual({ listed: 6, total: 12 });
    expect(
      products()
        .get()
        .rows.find(({ key }) => key === FRUIT)?.context,
    ).toBe("above");

    // Only hiding rows, the filter leaves calculations as they were.
    products().useFilterInCalculations("region", false);
    await expect.poll(() => valueOf(entry("market", "index"))).toBeCloseTo(index(), 9);
  });

  it("of the observation, and of the sheet's own data, given and loaded", async () => {
    await expect.poll(() => valueOf(entry("market", "day"))).toBe(LAST);
    await expect.poll(() => valueOf(entry("market", "opened"))).toBe(localDate(new Date()));
    await expect.poll(() => valueOf(entry("market", "taxes"))).toBe("19 % / 7 %");

    shop.sheet.widget("market").enter("coupon", "welcome");
    await expect.poll(() => valueOf(entry("market", "discount"))).toBe(10);
    const index = valueOf(entry("market", "index")) as number;
    await expect.poll(() => valueOf(entry("market", "deal"))).toBeCloseTo(index * 0.9, 9);
  });
});

describe("failures", () => {
  it("fail a value with its message, and what reads it with it", async () => {
    shop.sheet.widget("market").enter("coupon", "NOPE");
    await expect.poll(() => entry("market", "discount").get().status).toBe("failed");
    expect(entry("market", "discount").get()).toMatchObject({
      reason: "error",
      message: "No coupon NOPE",
      inherited: false,
    });
    await expect
      .poll(() => entry("market", "deal").get())
      .toMatchObject({
        status: "failed",
        message: "No coupon NOPE",
        inherited: true,
      });
  });
});

describe("averages", () => {
  it("are shown, and used in calculations where the viewer says", async () => {
    const days = DAYS.slice(-3).map((day) => priceOf("F-APL", day));
    products().average("price", { past: 2, future: 0 });
    await expect.poll(() => valueOf(cell(APPLE, "price"))).toBeCloseTo(mean(days), 9);
    // Only shown: what reads the price reads it of the day.
    expect(valueOf(cell(APPLE, "gross"))).toBeCloseTo(priceOf("F-APL", LAST) * 1.19, 9);
    products().useAverageInCalculations("price", true);
    await expect.poll(() => valueOf(cell(APPLE, "gross"))).toBeCloseTo(mean(days) * 1.19, 9);
  });
});

describe("rows", () => {
  it("nest by their path, under a row the rows a column makes", async () => {
    await expect
      .poll(() =>
        products()
          .get()
          .rows.map(({ key }) => key),
      )
      .toEqual([CLOTHES, CAP, SHIRT, ...SIZES, FRUIT, APPLE, MANGO, PEAR, SEASONAL, DURIAN]);
    const depthOf = (key: string) =>
      products()
        .get()
        .rows.find((one) => one.key === key)?.depth;
    expect([depthOf(CLOTHES), depthOf(SHIRT), depthOf(SIZES[0])]).toEqual([0, 1, 2]);
    // Made rows read their own data, and what the row making them gave them.
    await expect.poll(() => valueOf(cell(SIZES[0], "sku"))).toBe("C-TS-S");
    await expect.poll(() => valueOf(cell(SIZES[0], "region"))).toBe("eu");

    products().toggleExpanded(CLOTHES);
    await expect
      .poll(() =>
        products()
          .get()
          .rows.map(({ key }) => key),
      )
      .toEqual([CLOTHES, FRUIT, APPLE, MANGO, PEAR, SEASONAL, DURIAN]);
    expect(shop.registry.read("shop/tables/products/toggled")).toEqual([CLOTHES]);
  });

  it("sort among their siblings, the sizes keeping their order; or each on its own", async () => {
    products().toggleSort("name", { add: false });
    products().toggleSort("name", { add: false });
    await expect
      .poll(() =>
        products()
          .get()
          .rows.map(({ key }) => key),
      )
      .toEqual([SEASONAL, DURIAN, FRUIT, PEAR, MANGO, APPLE, CLOTHES, SHIRT, ...SIZES, CAP]);
    expect(shop.registry.read("shop/tables/products/sort")).toEqual([{ id: "name", desc: true }]);

    // Undone in tare, it is sorted as before.
    shop.registry.undo("shop");
    await expect.poll(() => products().get().rows[0].key).toBe(CLOTHES);

    // A column sorting flat lists every row on its own, ranked across levels.
    products().clearSort("name");
    products().toggleSort("gross", { add: false });
    const ranked = byGross();
    await expect.poll(() => products().get().rows[0]?.key).toBe(ranked[0].key);
    expect(
      products()
        .get()
        .rows.every(({ depth }) => depth === 0),
    ).toBe(true);
    // Each labelled with the rows above it.
    expect(products().get().rows[0].path).toEqual(above(ranked[0].key));
  });

  it("pinned come first, with the rows above them", async () => {
    products().pin(DURIAN, true);
    await expect
      .poll(() =>
        products()
          .get()
          .rows.slice(0, 2)
          .map(({ key }) => key),
      )
      .toEqual([SEASONAL, DURIAN]);
    expect(products().get().rows[1].pinned).toBe(true);
    expect(shop.registry.read("shop/tables/products/pinned")).toEqual([DURIAN]);
  });
});

describe("slots", () => {
  it("hide and show again", async () => {
    products().move(["sku"], HIDDEN);
    await expect
      .poll(() =>
        products()
          .get()
          .hidden.map(({ id }) => id),
      )
      .toEqual(["sku"]);
    expect(
      products()
        .get()
        .columns.some(({ id }) => id === "sku"),
    ).toBe(false);
    products().resetPosition("sku");
    await expect.poll(() => products().get().hidden).toEqual([]);
  });

  it("are auto-hidden: marked ones, those showing nothing, and rows showing nothing", async () => {
    await expect.poll(() => products().get().leftOut).toEqual(["id"]);
    // On the first day, the durian isn't sold yet: its category shows nothing but its name,
    // and is drawn as one with it; nothing has a day before.
    shop.observe(DAYS[0]);
    await expect.poll(() => products().get().leftOut).toContain("change");
    await expect
      .poll(
        () =>
          products()
            .get()
            .rows.find(({ key }) => key === DURIAN)?.path,
      )
      .toEqual([SEASONAL]);
    expect(
      products()
        .get()
        .rows.some(({ key }) => key === SEASONAL),
    ).toBe(false);

    shop.sheet.setAutoHide(false);
    await expect
      .poll(() =>
        products()
          .get()
          .rows.some(({ key }) => key === SEASONAL),
      )
      .toBe(true);
    expect(products().get().leftOut).toEqual([]);
  });
});

describe("histories", () => {
  it("chart a value at every observation it changes on", async () => {
    const history = shop.sheet.history({ table: "products", row: APPLE, column: "price" });
    const stop = history.subscribe(() => {});
    try {
      await expect.poll(() => history.get().complete).toBe(true);
      const state = history.get();
      expect(state.chart).toBe("line");
      if (state.chart === "own") return;
      expect(state.at).toEqual(DAYS);
      expect(state.series[0].values).toEqual(DAYS.map((day) => priceOf("F-APL", day)));
    } finally {
      stop();
    }
  });

  it("chart a breakdown's parts, stacked", async () => {
    const history = shop.sheet.history({ widget: "market", entry: "byStatus" });
    const stop = history.subscribe(() => {});
    try {
      await expect.poll(() => history.get().complete).toBe(true);
      const state = history.get();
      expect(state).toMatchObject({ chart: "parts", stacked: true });
      if (state.chart === "own") return;
      // Only at the days it changes on (stock is counted every third day), the last one's
      // parts counting every product.
      expect(state.at.every((day) => isCountDay(day) || day === DAYS[0])).toBe(true);
      const last = state.at.length - 1;
      expect(state.series.reduce((sum, { values }) => sum + (values[last] ?? 0), 0)).toBe(
        LEAVES.length,
      );
    } finally {
      stop();
    }
  });
});
