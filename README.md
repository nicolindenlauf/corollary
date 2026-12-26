# Corollary

A headless engine for sheets of calculated values, each a corollary of what it reads: it follows
from those, and from nothing else. You declare tables and widgets, alike: a widget is a table of
one row. Their slots (a table's columns, a widget's entries) each hold a value of a kind,
calculated by a formula of what the slot reads. The engine calculates them in web workers, over
days or simulation runs, and keeps track of what depends on what. It nests, filters and pins a
table's rows; TanStack Table, inside it, sorts and expands them. It hands everything back as
handles. Your app draws every element, as it does with TanStack Table.

## Who does what

|              | The engine                                                                                        | Your app                                             |
| ------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Values**   | Calculates them in workers; resolves what each reads and what reads it                            | Declares them: kind, reads, formula, meta            |
| **Formulas** | Gives the few functions most formulas need, documented (see Formulas below)                       | Writes them; its own functions are values they read  |
| **Tables**   | Sorts, filters, nests, pins, orders and sizes columns and rows (TanStack Table)                   | Draws them                                           |
| **Settings** | Reads them; its sockets emit what a setting is to become                                          | Keeps them, and writes what the sockets ask for      |
| **Drawing**  | Resolves each value's templates and hands them back with their input; draws the dependency arrows | Gives the templates, per kind; draws everything else |
| **Language** | None: it asks your language map for the texts of language-dependent values                        | Every word                                           |

The engine draws no markup of its own, apart from the dependency arrows: a value whose kind has
no renderer shows as its text.

## A minimal app

A table of fruits with two columns, and two widgets:

- one holds a formula: a function other formulas call;
- the other calculates one value from a column: every fruit's price with tax, added up.

### `sheet.ts`: the declarations

The page and the workers both import this file. Formulas are functions, and functions can't be
sent to a worker.

```ts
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
```

### `worker.ts`: the calculation worker

```ts
import { runWorker, WORKER_DEFAULTS } from "@nico.lindenlauf/corollary/worker";
import { language, sheets } from "./sheet.ts";

runWorker({ ...WORKER_DEFAULTS, kinds: {}, language, sheets });
```

### `engine.tsx`: the engine, its templates and the settings

The settings are the app's to keep. Here they live in memory. The engine's sockets emit requests,
and `withRequest` applies them. An app keeping each setting on its own (a key each in its store, as
the playground keeps them in tare) opens the sheet with `settingsByPath(engine.defaultsOf(sheet),
{ read, write, subscribe })` as its `settings` and `onRequest` instead: each is read at its path,
only those its store says changed are read again, and what stays the same stays the same objects.
`settingPaths` lists the settings with their defaults, e.g. to declare them.

```tsx
import {
  createEngine,
  localDate,
  PAGE_DEFAULTS,
  withRequest,
  type SettingsRequest,
  type SheetSettings,
} from "@nico.lindenlauf/corollary";
import { language, sheets, shop } from "./sheet.ts";
// The worker script's address, as the bundler builds it (here Vite's way).
import workerUrl from "./worker.ts?worker&url";

// Every field is required: the defaults are spread, so what it runs with is in the code.
export const engine = createEngine({
  ...PAGE_DEFAULTS,
  // In development (here Vite's flag), the engine tells in the console what formulas name
  // besides their reads (see Formulas, below).
  dev: import.meta.env.DEV,
  kinds: {},
  language,
  sheets,
  // What draws values, by kind. Any kind left out shows its values as text (a function as its
  // code).
  templates: {
    float: { renderers: { default: ({ value }) => value.toFixed(2) } },
  },
  workers: {
    ...PAGE_DEFAULTS.workers,
    url: workerUrl,
    // How long one part of a calculation may take, in milliseconds: the app's to keep (here
    // fixed; a setting the viewer changes is subscribed to, and what took too long is
    // calculated again).
    timeLimit: { get: () => 10_000, subscribe: () => () => {} },
    setup: null,
  },
});

let settings: SheetSettings = engine.defaultsOf(shop);
const listeners = new Set<() => void>();

export const settingsSource = {
  get: () => settings,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const write = (request: SettingsRequest) => {
  settings = withRequest(settings, request);
  for (const listener of listeners) listener();
};

// What the sheet is observed at (see "Over time"): here, one day, today.
const today = localDate(new Date());
export const observationsSource = {
  get: () => ({ list: [today], current: today, measured: null }),
  subscribe: () => () => {},
};
```

### `App.tsx`: drawing it

All the markup is the app's. The handles give the state, and `useHandle` draws again when it
changes.

```tsx
import type {
  CellHandle,
  ReadyCell,
  TableHandle,
  Template,
  WidgetHandle,
} from "@nico.lindenlauf/corollary";
import { flexRender, useHandle, useSheet } from "@nico.lindenlauf/corollary/react";
import { engine, observationsSource, settingsSource, write } from "./engine.tsx";

// What the sheet is opened with stays the same object from one render to the next: a new one
// opens it anew.
const width = () => ({ start: 120, min: 60 });

export const App = () => {
  const sheet = useSheet(engine, "shop", null, {
    settings: settingsSource,
    observations: observationsSource,
    onRequest: write,
    width,
  });
  if (sheet === null) return <p>Loading…</p>;
  return (
    <>
      <Table table={sheet.table("fruits")} />
      <Widget widget={sheet.widget("rules")} />
      <Widget widget={sheet.widget("summary")} />
    </>
  );
};

/** A table: its columns' titles (a click sorts, hovering shows the formula), and its rows. */
const Table = ({ table }: { table: TableHandle }) => {
  const { def, columns, rows } = useHandle(table);
  return (
    <table>
      <caption>{def.meta.title}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.id}
              title={column.formula.code}
              onClick={(event) => table.toggleSort(column.id, { add: event.shiftKey })}
            >
              {column.def.meta.title}
              {column.sort && (column.sort.desc ? " ↓" : " ↑")}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            {columns.map((column) => (
              <td key={column.id}>
                <Cell cell={table.cell(row.key, column.id)} draw={column.templates.cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

/** A widget: each of its entries, by its title. */
const Widget = ({ widget }: { widget: WidgetHandle }) => {
  const { def, entries } = useHandle(widget);
  return (
    <section>
      <h2>{def.meta.title}</h2>
      {entries.map((entry) => (
        <p key={entry.id} title={entry.formula.code}>
          {entry.def.meta.title}: <Cell cell={widget.cell(entry.id)} draw={entry.templates.cell} />
        </p>
      ))}
    </section>
  );
};

/** A cell's value: drawn by its template once it is calculated. */
const Cell = ({ cell, draw }: { cell: CellHandle; draw: Template<ReadyCell> }) => {
  const state = useHandle(cell);
  if (state.status === "pending") return "…";
  if (state.status === "none") return "—";
  if (state.status === "failed") return <span title={state.message ?? state.reason}>⚠</span>;
  return flexRender(draw, state);
};
```

### What happens

- **Loading and calculating:** the sheet loads its rows, and the workers calculate:
  - each fruit's price from its data;
  - the Rules widget's function;
  - the summary's total from every row the table lists: (0.5 + 0.8 + 1.9) × 1.19, shown as
    `3.81`.
- **Sorting:** the table starts sorted by its labelling column, "name" (or the column its
  `sortedBy` names), and goes back to it whenever no column is sorted. A click on "Price"
  sorts the table by price. The engine emits
  `[{ path: ["tables", "fruits", "sort"], value: [{ id: "price", desc: false }] }]`, the app
  writes it, and the table follows. The total stays as it is: it reads the rows, not their order.
- **Formulas on hover:** hovering a title shows its formula's code, e.g. `({ price }) => price`.
  The total's lists what it reads: `fruits` and `withTax`.
- **Templates:** prices show with two decimals, by their template. The names and the function
  have none: they show as their text (the function's is its code).

## Where to go from here

- **Kinds:** besides the engine's own (`text`, `int`, `float`, `percent`, `date`, `choice`,
  `breakdown`, `record`, `list`, `function`, …), the app registers its own:
  - declare its value type by declaration merging (`interface Kinds { price: number }`);
  - give its facts in `kinds`: what its numbers are (whole, or how many decimals of them mean
    something; their unit), how it compares, filters, averages and charts.
- **Templates:** per kind, any of these:
  - renderers by name (a slot picks one with `renderer`);
  - editors by name, for slots reading an input (`input(…)`), drawn with its `EditorState`:
    what is entered, how to enter a value, and the slot's cell (what its formula makes of it,
    e.g. what stands in while nothing is entered);
  - a filter control, drawn with the column's `FilterState`;
  - a history chart, drawn with a slot's `HistoryState`;
  - how a comment of it is drawn (a slot's, a table's or a widget's `comment`: e.g. a link to a
    page explaining it).

  Each slot's resolved templates are on its state (`templates`), an item's comment's on its
  own. The engine checks every name a sheet gives when it opens it.

- **Reads:** a slot's formula may read:
  - columns of its row, of the rows above and below it (`parent`, `children`, …), or over time
    (`history`);
  - every row of a table (`rows`): an entry only. A column reads something of its row (a value
    the same in every row is a widget's entry), so whatever crosses tables crosses through a
    widget, where the arrows show it; the engine refuses a sheet doing otherwise;
  - widgets' entries (`widget(id)`: all of them, some, or one, also over time with `history`),
    and one of a family of widgets a column of the row chooses, or a widget's entry
    (`widgetFamily`);
  - what the viewer enters (`input`: an entry's value, a column's one per row);
  - the row's data (`data`), its series (`series`, each taken of the row: a row may have
    several), and the sheet's own data (`sheetData`);
  - the observation it is calculated at (`observation`: its key).

  Read with `maybe`, a value that is none reaches the formula; otherwise the formula's value is
  none too.

- **Formulas:** a formula is plain JavaScript, a function of what it reads. The arrows show those
  reads, and its code is what hovering its title shows, so it names, besides its reads,
  JavaScript's built-ins and the formulas' library, and as little else as it can. The library
  holds only what most apps' formulas need, what JavaScript lacks or makes easy to get wrong (a
  sum is no function of it: `reduce` writes it plainly):
  - `CalculationError`: thrown where code a formula runs can't give a value (e.g. a rule the
    viewer wrote failing on a row). The value fails with its message, and so does what reads
    it. Any other error a formula throws fails its whole item, as the engine's own failure.
  - `fail(message)`: throws a `CalculationError` where an expression is (JavaScript throws only
    as a statement), e.g. `rows.find(…) ?? fail("No such row")`.
  - `strict(record, missing)`: the record, but reading a key it lacks fails the value (a
    `CalculationError` with `missing(key)`) instead of giving undefined. E.g. a table's rows by
    a column of theirs, where a filter used in calculations leaves some out.
  - `daysBetween(from, to)`, `addDays(date, days)`, `localDate(moment)`: dates as the date
    kinds hold them (as an app's days observed may be), `"2026-11-21"`, counted in whole days whatever the
    time zone. A moment's local date is how a formula gets "today": of a value it reads (a now
    the app's data holds), never of the clock, which would leave it out of the arrows.

  The app's own functions that several formulas call are values too: entries of the `function`
  kind (as the Rules widget's `withTax`), read like any value, so the arrows show who calls
  them. A widget holding many of them (or the sheet's constants, as entries of its data) may
  start with its arrows left out (`links: false`) until the viewer shows them. A function a
  formula imports instead works too, but nothing on the sheet shows it: keep that for where
  reading it as a value would make what happens harder to follow, and say so: a slot's
  `imports` lists what its code names that way (e.g. the module a function value comes from).
  In development (`dev`), the engine tells in the console each slot whose code (its formula, its
  `nested` one, its reads' takes; as shown, see `withCode`) names anything besides its reads, its
  own locals, ECMAScript's built-ins, the library and its imports, once; it never refuses it.

- **Nested rows:** a table's id column tells a row from its siblings (`ids`); a column of kind
  `path` (the ids of the rows above, from the row's data) nests them, and one of kind `rows`
  makes rows under a row. A column may have a second formula, `nested`, for a row with rows
  under it (e.g. their total). Sorting keeps the tree unless a column sorted by `sortsFlat`;
  a filter keeps the rows above and below a row passing it (a pinned row passes), drawn for
  context (`RowState.context` says which), not counted; of siblings, those holding a pinned
  row come first. While auto-hiding, a row showing nothing but its label is drawn as one with
  its only row.
- **Groups:** as TanStack Table's column groups, a table's `columns` (a widget's `entries`) may
  hold groups of slots, nested as deep as needed: `{ id, meta, columns: [...] }`
  (`ColumnGroupDef`, `EntryGroupDef`; their meta the app's, declared by merging into
  `GroupMeta`). A slot's state names its groups, the outermost first (`groups`); an item's
  state gives, level by level, the runs of its slots drawn under one group (`groups`), and of
  those hidden (`hiddenGroups`): a run ends where the viewer moved a slot out of its group.
  Moving a group is moving its slots (`move`); `slotsOf` lists an item's slots, its groups
  left out.
- **Settings:** all of them the app's. Sorting, filters, averages, pinned and expanded rows,
  the order of columns and entries (and which are hidden), column widths, and entered inputs
  are all paths in `SheetSettings`. Only what calculations read
  calculates anything again.
- **Loading:** a sheet's state (`useHandle(sheet)`) says of each table's rows (`tables`) and of its
  own data (`data`) whether they are there, or why they couldn't be loaded, and what it is doing
  (`activity`: loading, calculating). A value reading the rows of a table waits for them; one
  reading the sheet's own data reads none while it loads. Where what it reads couldn't be loaded,
  it fails (`unavailable`, its `message` saying why). If your sheet can do without some data, catch
  the error in its `load`, and give what stands in for it. A table's and a widget's state name what
  of all this their values read (`tables`, `data`), so your page can say which still wait.
- **Calculated again:** a value whose setting, rows or observation changed is `pending` until it
  is calculated. Its state then has the one before (`before`: a value, none or a failure), which
  your page may draw until the next is there, so what it shows changes once. A table sorts and
  filters its rows by it meanwhile, and keeps those a row made, so each stays where it is until
  its own value is there.
- **Opened anew:** `useSheet` opens its sheet anew as what it is opened with changes (e.g. its
  params). The one before stays drawn until the new one has its rows and data; its `params` say
  which it is, for what your page draws beside it. (Changed again by then, the new one is given up,
  its loads aborted.) The new one goes on from the one before, as after any change: until its values
  are calculated, they stand as they were last, so the page doesn't blank. (Where your app opens its
  sheets itself, `replaces` names the one before, and `signal` gives one up.) To start afresh
  instead, e.g. for another document, give the component using it another `key`. Of another id it is
  null until it has opened: your page draws other tables then.
- **Over time:** a sheet is opened at its observations (`observations`): their keys in order,
  the oldest first, the one it is calculated at (`current`), and, where they are measured, their
  unit (one the browser names, e.g. `"day"`, `"kilometer"`) and each one's position in it, else
  null (only counted). The app works them out (e.g. the days of a range up to today, or seeds
  from one to another); the engine knows nothing of what they are. A value's observations are
  those it may change on (its change dates: those of what it reads, a series' entries, every one
  where it reads the observation itself); it holds from one until the next, and is calculated at
  the one it holds since (see How values are calculated). A formula reads back only as far as
  they go: a value's history (`at`, `last`, `within` an amount of the unit where measured, `all`,
  each counted from there), its average over its observations around the one evaluated (the
  viewer's `averagePast` and `averageFuture` of each slot, as far as they go), and its chart,
  which draws every one, those after the current one too, come from its handle.
- **Language:** the engine sorts language-dependent values by their text in the viewer's
  language and searches them in every language. Both come from the app's language map.
- **Long tables:** `useVirtualRows` draws only the rows near the screen, and tells the table
  which to calculate first.
- **Dependency arrows:** `<SheetLinks>` around the page, plus `useLinkTarget` on each column
  heading, each widget entry and each item's header, draws arrows from what the hovered slot
  reads and to what reads it, also between slots of one item (and of a slot focused or kept,
  as `shownBy` says: `useLinkTarget` gives `keep`, for your app to call, e.g. on a click). Of a
  family of widgets, they go to what chooses one and to the ones chosen now (a column's: those its
  rows choose), following the choice as it changes. An item may leave its arrows out
  (`links`, at first as it declares, then as the viewer switches them). Every field of
  `<SheetLinks>` is required: spread `LINKS_DEFAULTS`, and change what you want:
  - `look`: colours (your CSS's custom properties follow your theme), widths, dashes, heads,
    anchors, and opacity by depth;
  - `chip`: a target above or below the screen stands in as a chip at that edge: its label,
    its template, its size, and where links meet it;
  - `anchors`: where links meet each target, as points on its element's edges (by default a
    column's title on top, an entry at its sides, an item's header on top or at the bottom);
  - `routing`: whether links between targets side by side are bundled, and how far curves
    reach;
  - `shownBy`: hovering, the keyboard's focus, and keeping one target or several;
  - `depth`: how many links away from a target shown its links are drawn, each way (further
    ones fainter, as `look.opacity` says);
  - `told`: what `useLinkTarget` and `useLinkHolds` tell each target, of the targets shown and
    their links: whether it is shown, and how many links away it is related, for your app to
    highlight;
  - `insets`: what covers the window's edges (e.g. a sticky header), which chips stay clear
    of;
  - `arrows`: the template drawing them, given them laid out (`LinkGeometry`: lines, strokes,
    chips and dots), `look` and the chips' template; by default an SVG over the page.
    `linkGeometry` lays links out of where their ends are, without the page: for links of your
    own, or ends you measured yourself.

## How values are calculated

In the terms of _Build Systems à la Carte_ [1] (its sections, below, are the ICFP paper's), each
value (a slot of a row at an observation) is a _key_, its formula with its reads a _task_ (its
reads are the task's `fetch`), and what the page asks the workers for are _target keys_. A build
system is a _scheduler_, deciding in which order keys are built, and a _rebuilder_, deciding
whether a key is built again. The code says which part it is where it is (start with
[compute/pool.ts](packages/corollary/src/compute/pool.ts) and
[compute/worker/evaluator.ts](packages/corollary/src/compute/worker/evaluator.ts)).

|                         | Here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | In the literature                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Scheduler, in a worker  | A value reading one of its item's not calculated yet, which holds where it is read (the same validity interval), calculates it there and then, on the call stack                                                                                                                                                                                                                                                                                                                      | Suspending (§4.1.3), as the paper's busy build system (§3.3)                                          |
| Scheduler, across items | A value reading what its worker lacks (a series' entry; a value another item calculates: an entry of another widget, a value at another observation, as an average or a history reads it; a table's rows) is aborted; its item pauses until the page gives it that, then starts again, finding what it calculated before                                                                                                                                                              | Restarting (§4.1.2), as Excel and Bazel                                                               |
| In parallel             | Items wait in one queue by priority (what is on screen first, what an item needs just before it). Values at other observations are calculated by items per partition of the observations, dealt round-robin over the workers, so a chart's or an average's are calculated by all of them at once, each observation a part with its own time limit. A tree's items at an observation, and those of a tree's or widget's partition, go to one worker, which holds their series' entries | A parallel restarting scheduler (§6.2); round-robin partitioning [5]; affinity scheduling [4]         |
| Rebuilder               | A value's key is the hash of its terminal inputs: the settings and formulas (their code) of everything it is calculated from, its rows' data, what the viewer entered, the observations it can see                                                                                                                                                                                                                                                                                    | Deep constructive traces (§4.2.4); self-tracking (§6.5)                                               |
| Store                   | A session's values in its worker; across sessions, the worker's trace store, by key, the least recently used evicted; the page's query cache, by item. Nothing calculated is kept from one visit to the next                                                                                                                                                                                                                                                                          | The store (§3.1); constructive traces (§4.2.3); eviction (§6.4)                                       |
| Minimality              | In a session, each value is calculated once at most; in a new one (a setting changed), only those whose key changed                                                                                                                                                                                                                                                                                                                                                                   | Minimal (Definition 2.1); no early cutoff (§2.3: deep traces have none)                               |
| Demand                  | At the observation the page shows, every value of the table (it shows them all); at others, only those asked for (a chart's, those a calculation reads there) and what they are calculated from                                                                                                                                                                                                                                                                                       | Demand-driven incremental computation [3]                                                             |
| Over observations       | A value holds from one of its change dates until the next, so it is calculated on those only (one that changes on none, once). Its change dates are its static reads': a read choosing at run time counts all it may choose, never fewer                                                                                                                                                                                                                                              | Valid time [2]; static dependencies over-approximating dynamic ones, as Excel's INDIRECT (§2.2, §3.7) |

What this asks of a formula: to be deterministic, a function of its reads alone. A deep trace
keeps a value as it first came out (§4.2.4, §6.4's "Frankenbuild"), so a formula reading the
clock or chance would never come out anew; the engine can't tell, so it is the formula's to
keep. A series' entries are taken to stay as they are once there, but its newest (see
`newestVersion`).

## Where things are

| Folder                              | Holds                                                                                                                                                                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/corollary/src/`           | The package: its entry points (`index.ts`, `worker.ts`, `react.ts`) and its public types (`api.ts`: the entry points re-export them, the engine imports them)                                                                                              |
| `…/engine/`                         | The calculation's parts: how values, formulas and reads work (`reads.ts`), the specs a sheet is made of (`spec.ts`) and their graph (`graph.ts`), the kinds of values (`kinds.ts`), settings, filters, averages and the keys values are kept under         |
| `…/compute/`                        | Calculating: the workers (`pool.ts`, one per core but the page's own), what they calculate with (`worker/`: the evaluator, the series' observations and kept values), and the page's values as it reads them (`sheet.ts`)                                  |
| `…/data/`, `…/handles/`, `…/react/` | Loading a sheet's rows and its own data (`data/loads.ts`), and the sockets asking for settings (`data/sockets.ts`); the handles an app draws from (a sheet, a table, a widget, a cell, a history); the React entry's hooks and the arrows (`react/links/`) |
| `apps/playground/`                  | The example above, grown to use every feature (`pnpm dev`): a shop over days, dice over runs; and the engine's tests on it, through its API and as drawn, in headless Chromium (`test/`, `pnpm test`). The example itself, as above and tested (`readme/`) |
| `scripts/`                          | What the package's build and publishing run, and the check of the package as packed (`pnpm check:package`)                                                                                                                                                 |

## References

1. Andrey Mokhov, Neil Mitchell, Simon Peyton Jones. _Build Systems à la Carte._ Proceedings of
   the ACM on Programming Languages 2 (ICFP), article 79, 2018.
   [doi:10.1145/3236774](https://doi.org/10.1145/3236774). Extended as _Build systems à la
   carte: Theory and practice_, Journal of Functional Programming 30, e11, 2020.
   [doi:10.1017/S0956796820000088](https://doi.org/10.1017/S0956796820000088).
2. Richard Snodgrass, Ilsoo Ahn. _A Taxonomy of Time in Databases._ ACM SIGMOD 1985, 236–246.
   [PDF](https://www2.cs.arizona.edu/~rts/pubs/SIGMOD85.pdf).
3. Matthew A. Hammer, Khoo Yit Phang, Michael Hicks, Jeffrey S. Foster. _Adapton: Composable,
   Demand-Driven Incremental Computation._ PLDI 2014, 156–166.
   [doi:10.1145/2594291.2594324](https://doi.org/10.1145/2594291.2594324).
4. Mark S. Squillante, Edward D. Lazowska. _Using Processor-Cache Affinity Information in
   Shared-Memory Multiprocessor Scheduling._ IEEE Transactions on Parallel and Distributed
   Systems 4(2), 131–143, 1993. [doi:10.1109/71.207589](https://doi.org/10.1109/71.207589).
5. David DeWitt, Jim Gray. _Parallel Database Systems: The Future of High Performance Database
   Systems._ Communications of the ACM 35(6), 85–98, 1992.
   [doi:10.1145/129888.129894](https://doi.org/10.1145/129888.129894).

[api.ts](packages/corollary/src/api.ts) describes every type, [CHANGELOG.md](CHANGELOG.md) what each
version changes and breaks.
