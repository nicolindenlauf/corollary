import { col, data, formula, rows, widget, type SheetDef } from "@nico.lindenlauf/corollary";

// What the app attaches to its slots (columns and entries), tables and widgets: here, a title.
declare module "@nico.lindenlauf/corollary" {
  interface SlotMeta {
    title: string;
  }
  interface ItemMeta {
    title: string;
  }
}

type Fruit = { name: string; price: number };

const FRUITS: Fruit[] = [
  { name: "Apple", price: 0.5 },
  { name: "Pear", price: 0.8 },
  { name: "Mango", price: 1.9 },
];

// Where a value comes from, shown in its header: the source and the path in it.
const fruits = (key: string) => ({ source: "sheet.ts: FRUITS", path: [key] });

export const shop: SheetDef = {
  // Its own data besides its rows (by name): none.
  data: {},
  tables: [
    {
      id: "fruits",
      links: true,
      meta: { title: "Fruits" },
      rows: { load: async () => FRUITS, each: (fruit: Fruit) => [fruit] },
      // The column telling its rows apart (see TableDef.ids).
      ids: "name",
      labels: "name",
      expanded: false,
      columns: [
        {
          id: "name",
          kind: "text",
          meta: { title: "Name" },
          ...formula(
            { name: data(fruits("name"), (fruit: Fruit) => fruit.name) },
            ({ name }) => name,
          ),
        },
        {
          id: "price",
          kind: "float",
          meta: { title: "Price" },
          ...formula(
            { price: data(fruits("price"), (fruit: Fruit) => fruit.price) },
            ({ price }) => price,
          ),
        },
      ],
    },
  ],
  widgets: [
    // Holds a formula: a value of the "function" kind, which other formulas call.
    {
      id: "rules",
      links: true,
      meta: { title: "Rules" },
      entries: [
        {
          id: "withTax",
          kind: "function",
          meta: { title: "With tax" },
          ...formula({}, () => (price: number) => price * 1.19),
        },
      ],
    },
    // Calculates one value from a column: it reads every row the table lists.
    {
      id: "summary",
      links: true,
      meta: { title: "Summary" },
      entries: [
        {
          id: "total",
          kind: "float",
          meta: { title: "Total with tax" },
          ...formula(
            {
              fruits: rows("fruits", { price: col<number>("price") }),
              withTax: widget<{ withTax: (price: number) => number }>("rules").get("withTax"),
            },
            ({ fruits, withTax }) => fruits.reduce((sum, fruit) => sum + withTax(fruit.price), 0),
          ),
        },
      ],
    },
  ],
};

// The app's sheets, by id.
export const sheets = async (id: string) => {
  if (id !== "shop") throw new Error(`No sheet ${id}`);
  return shop;
};

// The texts of language-dependent values (choices, yes and no, …) in each language. This sheet
// has none, and one language.
export const language = {
  texts: (value: unknown) => ({ en: String(value) }),
  viewer: () => "en",
};
