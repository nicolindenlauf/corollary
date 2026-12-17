/**
 * The shop: its products over the last days, each with a price and a stock as of the day shown
 * (two series of its own), in categories, a T-shirt in sizes the table makes under it; a price
 * with VAT by the region a product is sold in (one of a family of widgets); and a market widget
 * reading every product the filters leave, and the VAT of the region it names home (one of the
 * family again, chosen by an entry). Observed over days, measured in days.
 */
import {
  ancestors,
  children,
  col,
  data,
  defineTable,
  descendants,
  fail,
  formula,
  history,
  input,
  localDate,
  maybe,
  observation,
  parent,
  rows,
  series,
  sheetData,
  strict,
  widget,
  widgetFamily,
  type SheetDef,
  type WidgetDef,
} from "@nico.lindenlauf/corollary";
import { COUPONS, daysUpTo, productsOf, type Product, type Region } from "./data.ts";
import type { Texts } from "./kinds.ts";

/** What the shop is opened at: the days up to `today`, `days` of them. */
export type ShopParams = { today: string; days: number };

/** The values of the widgets formulas read, by entry. */
type Rules = { mean: (values: number[]) => number | null };
type Rates = { vat: number; factor: number };
type Market = { index: number; coupon: string; discount: number; home: string; homeVat: number };

const REGIONS: Record<Region, Texts> = {
  eu: { en: "Europe", de: "Europa" },
  us: { en: "Americas", de: "Amerika" },
};

const STATUS: Record<string, Texts> = {
  in: { en: "In stock", de: "Vorrätig" },
  low: { en: "Low", de: "Knapp" },
  out: { en: "Sold out", de: "Ausverkauft" },
};

/** Where a product's value comes from: the served products, and its field there. */
const served = (...path: string[]) => ({ source: "data.ts: productsOf", path });

/** A region's widget: its VAT, entered by the viewer, and the factor prices are multiplied by. */
const region = (id: Region, vat: number): WidgetDef => ({
  id: `region-${id}`,
  links: true,
  meta: { title: REGIONS[id].en },
  entries: [
    {
      id: "vat",
      kind: "percent",
      editor: "slider",
      meta: { title: "VAT" },
      ...formula({ vat: input(vat, { range: { min: 0, max: 30, step: 1 } }) }, ({ vat }) => vat),
    },
    {
      id: "factor",
      kind: "float",
      meta: { title: "Price factor" },
      ...formula({ vat: widget<Rates>(`region-${id}`).get("vat") }, ({ vat }) => 1 + vat / 100),
    },
  ],
});

/** The region widgets, one of which a value reads. */
const regions = widgetFamily<Rates>(["eu", "us"], (name) => `region-${name}`, {
  meta: { title: "Region" },
});
/** The region widget a product's region names. */
const ofRegion = regions.by(col<Region>("region"), (name) => name);
/** The region widget the market names home (none where it names no region). */
const ofHome = regions.by(widget<Market>("market").get("home"), (name) =>
  Object.hasOwn(REGIONS, name) ? name : null,
);

const products = (days: string[]) =>
  defineTable<Product>({
    id: "products",
    links: true,
    meta: { title: "Products" },
    comment: {
      kind: "link",
      value: {
        href: "https://github.com/nicolindenlauf/corollary#where-to-go-from-here",
        text: "Nested rows",
      },
    },
    rows: {
      load: async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return productsOf(days);
      },
      each: (product: Product) => [product],
    },
    ids: "id",
    labels: "name",
    expanded: true,
    // A T-shirt's sizes stay small to large, however the table is sorted.
    keepChildOrder: (product) => product.sizes !== undefined,
    columns: [
      {
        id: "id",
        kind: "text",
        // The name says it better: left out while auto-hiding.
        autoHidden: true,
        meta: { title: "Id" },
        ...formula({ id: data(served("id"), (product: Product) => product.id) }, ({ id }) => id),
      },
      {
        id: "path",
        kind: "path",
        meta: { title: "In" },
        ...formula(
          { path: data(served("path"), (product: Product) => product.path) },
          ({ path }) => path,
        ),
      },
      {
        id: "name",
        kind: "text",
        meta: { title: "Name" },
        ...formula(
          { name: data(served("name"), (product: Product) => product.name) },
          ({ name }) => name,
        ),
      },
      {
        id: "region",
        kind: "choice",
        meta: { title: "Region", choices: REGIONS },
        ...formula(
          { region: data(served("region"), (product: Product) => product.region) },
          ({ region }) => region,
        ),
      },
      {
        id: "prices",
        meta: { title: "Price" },
        columns: [
          {
            id: "price",
            kind: "money",
            meta: { title: "Price" },
            comment: {
              kind: "text",
              value: "Its newest price up to the day; a category's cheapest",
            },
            ...formula(
              { price: series<Product, number>(served("prices"), (product) => product.prices) },
              ({ price }) => price,
            ),
            nested: formula({ prices: children(col<number>("price")) }, ({ prices }) => {
              const priced = prices.filter((price) => price !== null);
              return priced.length === 0 ? null : Math.min(...priced);
            }),
          },
          {
            id: "change",
            kind: "percent",
            meta: { title: "Since the day before" },
            ...formula(
              { price: history(col<number>("price")) },
              ({ price }) => (price.at(0) / price.at(-1) - 1) * 100,
            ),
          },
          {
            id: "week",
            kind: "money",
            detail: "sparkline",
            meta: { title: "7-day mean" },
            ...formula(
              { price: history(col<number>("price")), mean: widget<Rules>("rules").get("mean") },
              ({ price, mean }) => {
                const week = price.within(7).map(({ value }) => value);
                return { value: mean(week), detail: week };
              },
            ),
          },
        ],
      },
      {
        id: "stocks",
        meta: { title: "Stock" },
        columns: [
          {
            id: "stock",
            kind: "int",
            meta: { title: "Stock" },
            ...formula(
              { stock: series<Product, number>(served("stock"), (product) => product.stock) },
              ({ stock }) => stock,
            ),
            // Of a row with rows under it: what the products under it have (those with a SKU).
            nested: formula(
              {
                skus: descendants(col<string>("sku")),
                stocks: descendants(col<number>("stock")),
              },
              ({ skus, stocks }) => {
                const counted = stocks.filter(
                  (stock, index): stock is number => skus[index] !== null && stock !== null,
                );
                return counted.length === 0 ? null : counted.reduce((sum, stock) => sum + stock, 0);
              },
            ),
          },
          {
            id: "share",
            kind: "percent",
            meta: { title: "Of the row above" },
            ...formula(
              { stock: col<number>("stock"), whole: parent(col<number>("stock")) },
              ({ stock, whole }) => (whole === 0 ? null : (stock / whole) * 100),
            ),
          },
          {
            id: "status",
            kind: "choice",
            renderer: "badge",
            meta: { title: "Status", choices: STATUS },
            ...formula({ stock: col<number>("stock") }, ({ stock }) =>
              stock === 0 ? "out" : stock < 5 ? "low" : "in",
            ),
          },
        ],
      },
      {
        id: "gross",
        kind: "money",
        // Sorted by it, every product is ranked on its own, whatever it is in.
        sortsFlat: true,
        meta: { title: "With VAT" },
        ...formula(
          { price: col<number>("price"), factor: ofRegion.get("factor") },
          ({ price, factor }) => price * factor,
        ),
      },
      {
        id: "note",
        kind: "text",
        meta: { title: "Note" },
        ...formula(
          {
            own: maybe(data(served("note"), (product: Product) => product.note)),
            above: ancestors(col<string>("note")),
          },
          ({ own, above }) => own ?? above.find((note) => note !== null) ?? null,
        ),
      },
      {
        id: "sku",
        kind: "text",
        meta: { title: "SKU" },
        ...formula(
          { sku: data(served("sku"), (product: Product) => product.sku) },
          ({ sku }) => sku,
        ),
      },
      {
        id: "sizes",
        kind: "rows",
        meta: { title: "Sizes" },
        ...formula(
          {
            sizes: data(served("sizes"), (product: Product) => product.sizes),
            region: data(served("region"), (product: Product) => product.region),
          },
          // Each size a row under the product, sold where the product is.
          ({ sizes, region }) => sizes.map((size) => ({ ...size, region })),
        ),
      },
    ],
  });

/** Functions other formulas call, its arrows left out until the viewer shows them. */
const rules: WidgetDef = {
  id: "rules",
  links: false,
  meta: { title: "Rules" },
  entries: [
    {
      id: "mean",
      kind: "function",
      meta: { title: "Mean" },
      ...formula(
        {},
        () => (values: number[]) =>
          values.length === 0
            ? null
            : values.reduce((sum, value) => sum + value, 0) / values.length,
      ),
    },
  ],
};

/** Every product the filters leave (where used in calculations), and a coupon. */
const market: WidgetDef = {
  id: "market",
  links: true,
  meta: { title: "Market" },
  comment: { kind: "text", value: "Of the products the filters used in calculations leave" },
  entries: [
    {
      id: "day",
      kind: "date",
      meta: { title: "Day" },
      ...formula({ day: observation() }, ({ day }) => day),
    },
    {
      id: "basket",
      meta: { title: "Basket" },
      entries: [
        {
          id: "index",
          kind: "money",
          meta: { title: "Mean price" },
          ...formula(
            {
              products: rows("products", { sku: col<string>("sku"), price: col<number>("price") }),
              mean: widget<Rules>("rules").get("mean"),
            },
            ({ products, mean }) =>
              mean(
                products.flatMap(({ sku, price }) =>
                  sku === null || price === null ? [] : [price],
                ),
              ),
          ),
        },
        {
          id: "indexChange",
          kind: "percent",
          meta: { title: "Since the day before" },
          ...formula({ index: history(widget<Market>("market").get("index")) }, ({ index }) => {
            const [before, now] = index.last(2);
            return now === undefined ? null : (now.value / before.value - 1) * 100;
          }),
        },
        {
          id: "cheapest",
          kind: "text",
          meta: { title: "Cheapest" },
          ...formula(
            {
              products: rows("products", {
                sku: col<string>("sku"),
                name: col<string>("name"),
                gross: col<number>("gross"),
              }),
            },
            ({ products }) =>
              products
                .filter(({ sku, gross }) => sku !== null && gross !== null)
                .sort((a, b) => a.gross - b.gross)[0]?.name ?? fail("No product has a price"),
          ),
        },
        {
          id: "byStatus",
          kind: "breakdown",
          partKind: "int",
          partOrder: ["in", "low", "out"],
          meta: { title: "Products by status", choices: STATUS },
          ...formula(
            {
              products: rows("products", {
                sku: col<string>("sku"),
                status: col<string>("status"),
              }),
            },
            ({ products }) => {
              const parts: Record<string, number> = {};
              for (const { sku, status } of products)
                if (sku !== null && status !== null) parts[status] = (parts[status] ?? 0) + 1;
              return parts;
            },
          ),
        },
      ],
    },
    {
      id: "coupons",
      meta: { title: "Coupon" },
      entries: [
        {
          id: "coupon",
          kind: "text",
          meta: { title: "Code" },
          ...formula({ code: input("") }, ({ code }) => code),
        },
        {
          id: "discount",
          kind: "percent",
          meta: { title: "Discount" },
          ...formula(
            {
              code: widget<Market>("market").get("coupon"),
              coupons: sheetData(
                "coupons",
                { source: "data.ts: COUPONS", path: [] },
                (coupons: Record<string, number>) => coupons,
              ),
            },
            ({ code, coupons }) =>
              code.trim() === ""
                ? null
                : strict(coupons, (missing) => `No coupon ${missing}`)[code.trim().toUpperCase()],
          ),
        },
        {
          id: "deal",
          kind: "money",
          meta: { title: "Mean price, discounted" },
          ...formula(
            {
              index: widget<Market>("market").get("index"),
              discount: maybe(widget<Market>("market").get("discount")),
            },
            ({ index, discount }) => index * (1 - (discount ?? 0) / 100),
          ),
        },
      ],
    },
    {
      id: "taxes",
      kind: "text",
      meta: { title: "VAT" },
      ...formula(
        {
          eu: widget<Rates>("region-eu").all(),
          us: widget<Rates>("region-us").all(),
        },
        ({ eu, us }) => `${eu.vat} % / ${us.vat} %`,
      ),
    },
    {
      id: "home",
      kind: "text",
      meta: { title: "Home region" },
      // Where none is entered, the one most products are sold in: its editor shows which.
      ...formula(
        { entered: input(""), products: rows("products", { region: col<string>("region") }) },
        ({ entered, products }) => {
          if (entered.trim() !== "") return entered.trim();
          const sold: Record<string, number> = {};
          for (const { region } of products)
            if (region !== null) sold[region] = (sold[region] ?? 0) + 1;
          return Object.entries(sold).sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
        },
      ),
    },
    {
      id: "homeVat",
      kind: "percent",
      meta: { title: "VAT at home" },
      ...formula({ vat: ofHome.get("vat") }, ({ vat }) => vat),
    },
    {
      id: "opened",
      kind: "date",
      meta: { title: "Opened on" },
      ...formula(
        {
          at: sheetData(
            "opened",
            { source: "the page's clock", path: [] },
            (opened: { at: string }) => opened.at,
          ),
        },
        ({ at }) => localDate(new Date(at)),
      ),
    },
  ],
};

/** The shop, observed over `params.days` days up to `params.today`. */
export const shopSheet = (params: ShopParams): SheetDef => ({
  data: {
    // Given, the same at every opening; and loaded each time it opens.
    coupons: { value: COUPONS },
    opened: { load: async () => ({ at: new Date().toISOString() }) },
  },
  tables: [products(daysUpTo(params.today, params.days))],
  widgets: [rules, region("eu", 19), region("us", 7), market],
});
