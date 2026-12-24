/**
 * The playground's sheets as declared: they check out against its templates (every renderer and
 * editor a slot names, its kind has), its settings start at their defaults, and the engine
 * refuses what a sheet can't be.
 */
import type { SheetDef } from "@nico.lindenlauf/corollary";
import { col, formula, widget, widgetFamily } from "@nico.lindenlauf/corollary";
import { afterAll, describe, expect, it } from "vitest";
import { sheetOf } from "../src/sheets.ts";
import { SHOP, testEngine } from "./support.ts";

const engine = testEngine();
afterAll(() => engine.close());

const shop = sheetOf("shop", SHOP);
const dice = sheetOf("dice", null);

describe("the sheets", () => {
  it("check out", () => {
    expect(() => engine.check(shop)).not.toThrow();
    expect(() => engine.check(dice)).not.toThrow();
  });

  it("are made once of what they are opened with", () => {
    expect(sheetOf("shop", { ...SHOP })).toBe(shop);
    expect(sheetOf("shop", { ...SHOP, days: 7 })).not.toBe(shop);
    expect(() => sheetOf("nope", null)).toThrow("No sheet nope");
  });

  it("start their settings at their defaults", () => {
    const settings = engine.defaultsOf(shop);
    expect(settings.autoHide).toBe(true);
    expect(settings.widgets["region-eu"].entries.vat.input).toBe(19);
    expect(settings.widgets.rules.links).toBe(false);
    expect(settings.tables.products.columns.price).toMatchObject({
      filter: null,
      filterInCalculations: true,
      averagePast: 0,
    });
    expect(engine.defaultsOf(dice).tables.dice.columns.count.input).toEqual({});
  });
});

describe("the engine refuses", () => {
  /** The shop with its market widget's entries replaced. */
  const withMarket = (entries: SheetDef["widgets"][number]["entries"]): SheetDef => ({
    ...shop,
    widgets: shop.widgets.map((one) => (one.id === "market" ? { ...one, entries } : one)),
  });

  it("a cycle", () => {
    expect(() =>
      engine.check(
        withMarket([
          {
            id: "a",
            kind: "int",
            meta: { title: "A" },
            ...formula({ b: widget<{ b: number }>("market").get("b") }, ({ b }) => b),
          },
          {
            id: "b",
            kind: "int",
            meta: { title: "B" },
            ...formula({ a: widget<{ a: number }>("market").get("a") }, ({ a }) => a),
          },
        ]),
      ),
    ).toThrow("Dependency cycle");
  });

  it("a column of a row read without one", () => {
    expect(() =>
      engine.check(
        withMarket([
          {
            id: "price",
            kind: "money",
            meta: { title: "Price" },
            ...formula({ price: col<number>("price") }, ({ price }) => price),
          },
        ]),
      ),
    ).toThrow("without a row");
  });

  it("one of a family chosen by itself, or by a widget's entry for a column", () => {
    const regions = widgetFamily<{ vat: number }>(["eu", "us"], (name) => `region-${name}`, {
      meta: { title: "Region" },
    });
    expect(() =>
      engine.check(
        withMarket([
          {
            id: "home",
            kind: "percent",
            meta: { title: "Home" },
            ...formula(
              {
                vat: regions.by(widget<{ home: string }>("market").get("home"), String).get("vat"),
              },
              ({ vat }) => vat,
            ),
          },
        ]),
      ),
    ).toThrow("market/home reads itself");
    // The same in every row: a widget's entry.
    expect(() =>
      engine.check({
        ...shop,
        tables: shop.tables.map((table) => ({
          ...table,
          columns: [
            ...table.columns,
            {
              id: "homeVat",
              kind: "percent",
              meta: { title: "VAT at home" },
              ...formula(
                {
                  vat: regions
                    .by(widget<{ home: string }>("market").get("home"), String)
                    .get("vat"),
                },
                ({ vat }) => vat,
              ),
            },
          ],
        })),
      }),
    ).toThrow("reads nothing of its row");
  });

  it("a renderer its kind has none of", () => {
    expect(() =>
      engine.check(
        withMarket([
          {
            id: "day",
            kind: "date",
            // A badge draws choices only.
            renderer: "badge" as never,
            meta: { title: "Day" },
            ...formula({}, () => "2026-12-11"),
          },
        ]),
      ),
    ).toThrow("no renderer badge");
  });

  it("a sort field a value hasn't, or a list has no total of", () => {
    const sortedBy = (sortField: string) =>
      withMarket([
        {
          id: "sent",
          kind: "list",
          meta: { title: "Sent" },
          fields: [{ id: "to", kind: "text", role: "key", read: (one: { to: string }) => one.to }],
          sortField,
          ...formula({}, () => [{ to: "Oslo" }]),
        },
      ]);
    expect(() => engine.check(sortedBy("day"))).toThrow("no field day");
    expect(() => engine.check(sortedBy("to"))).toThrow("sorts by a summed field, not to");
  });
});
