/**
 * The playground's data, as a backend would serve it, made up and the same every time: the
 * shop's products (in categories, a T-shirt in sizes), each with two series (its price, every
 * day; its stock, counted every third day), and the workers' loader of their observations. The
 * page loads the rows (see shop.ts), the workers the observations (see worker.ts); the tests
 * work out what each should be from the same functions.
 */
import { addDays, daysBetween, type Series } from "@nico.lindenlauf/corollary";
import type { ObservationSink, SeriesLoader } from "@nico.lindenlauf/corollary/worker";

/** The day the made-up market starts counting from. */
const EPOCH = "2026-01-01";

/** `count` days up to `today`, the oldest first. */
export const daysUpTo = (today: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => addDays(today, index - count + 1));

export type Region = "eu" | "us";

/** A product as the shop serves it: a category (`path` empty) or a product in one, its SKU and
 * its base price, and how many of the last days it has been sold (all of them unless given). */
type Item = {
  id: string;
  name: string;
  path: string[];
  region?: Region;
  sku?: string;
  base?: number;
  note?: string;
  lastDays?: number;
  sizes?: { size: string; sku: string; base: number }[];
};

const CATALOG: Item[] = [
  { id: "fruit", name: "Fruit", path: [] },
  { id: "apple", name: "Apple", path: ["fruit"], region: "eu", sku: "F-APL", base: 0.5 },
  { id: "pear", name: "Pear", path: ["fruit"], region: "eu", sku: "F-PER", base: 0.8 },
  { id: "mango", name: "Mango", path: ["fruit"], region: "us", sku: "F-MNG", base: 1.9 },
  { id: "seasonal", name: "Seasonal", path: [] },
  {
    id: "durian",
    name: "Durian",
    path: ["seasonal"],
    region: "us",
    sku: "S-DUR",
    base: 7.5,
    lastDays: 3,
  },
  { id: "clothes", name: "Clothes", path: [], note: "Ships in 5 days" },
  {
    id: "shirt",
    name: "T-shirt",
    path: ["clothes"],
    region: "eu",
    sizes: [
      { size: "S", sku: "C-TS-S", base: 12 },
      { size: "M", sku: "C-TS-M", base: 12.5 },
      { size: "L", sku: "C-TS-L", base: 13 },
    ],
  },
  { id: "cap", name: "Cap", path: ["clothes"], region: "us", sku: "C-CAP", base: 9 },
];

/** A row of the products table: as served, with its series (empty for a category), and a
 * T-shirt's sizes as the rows its "sizes" column makes under it (see shop.ts). */
export type Product = Omit<Item, "sizes" | "lastDays"> & {
  prices: Series;
  stock: Series;
  sizes?: Product[];
};

const BASES = new Map(
  CATALOG.flatMap((item) => [
    ...(item.sku === undefined ? [] : [[item.sku, item.base!] as const]),
    ...(item.sizes ?? []).map((size) => [size.sku, size.base] as const),
  ]),
);

/** A number of a SKU's own, from 0 to 9.6, so products don't move in step. */
const hash = (sku: string) =>
  ([...sku].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 97) / 10;

/** A SKU's price on a day: its base, up to 12 % either way, in cents. */
export const priceOf = (sku: string, day: string) => {
  const base = BASES.get(sku);
  if (base === undefined) throw new Error(`No product ${sku}`);
  const wave = Math.sin(daysBetween(EPOCH, day) * 0.9 + hash(sku));
  return Math.round(base * (1 + 0.12 * wave) * 100) / 100;
};

/** Whether a SKU's stock is counted on a day: every third one. */
export const isCountDay = (day: string) => daysBetween(EPOCH, day) % 3 === 0;

/** A SKU's stock as counted on a day: from 0 to 22. */
export const stockOf = (sku: string, day: string) =>
  Math.round(hash(sku) * 70 + daysBetween(EPOCH, day) * 5) % 23;

/** An observation's key: its series, its SKU and its day. */
const keyOf = (series: "price" | "stock", sku: string, day: string) => `${series}:${sku}:${day}`;

const NO_SERIES: Series = { observations: [], newestVersion: null };

/** A SKU's series over `days`: its prices every day, its stock every count day. */
const seriesOf = (sku: string, days: string[]) => ({
  prices: {
    observations: days.map((date) => ({ date, key: keyOf("price", sku, date) })),
    newestVersion: null,
  },
  stock: {
    observations: days.filter(isCountDay).map((date) => ({ date, key: keyOf("stock", sku, date) })),
    newestVersion: null,
  },
});

/** The products as served for the sheet observed over `days`. */
export const productsOf = (days: string[]): Product[] =>
  CATALOG.map(({ sizes, lastDays, ...item }) => {
    const sold = days.slice(-(lastDays ?? days.length));
    return {
      ...item,
      ...(item.sku === undefined
        ? { prices: NO_SERIES, stock: NO_SERIES }
        : seriesOf(item.sku, sold)),
      ...(sizes && {
        prices: NO_SERIES,
        stock: NO_SERIES,
        sizes: sizes.map(({ size, sku }) => ({
          id: size,
          name: `Size ${size}`,
          path: [],
          sku,
          ...seriesOf(sku, sold),
        })),
      }),
    };
  });

/** The coupons the shop takes, and their discounts in percent. */
export const COUPONS: Record<string, number> = { WELCOME: 10, HALF: 50 };

/** What a series' observation is, by its key (see keyOf); undefined where there is none. */
export const observed = (key: string): number | undefined => {
  const [series, sku, day] = key.split(":");
  if (!BASES.has(sku)) return undefined;
  return series === "price"
    ? priceOf(sku, day)
    : series === "stock"
      ? stockOf(sku, day)
      : undefined;
};

/** The workers' loader (see WorkerConfig.series): every observation asked for, worked out
 * after a moment, as if fetched. */
export const seriesLoader = (_setup: unknown, into: ObservationSink): SeriesLoader => ({
  load: async (wanted) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const { key } of wanted) {
      const value = observed(key);
      if (value === undefined) into.unavailable(key);
      else into.loaded(key, value, null);
    }
  },
});
