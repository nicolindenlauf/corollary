// Packs the package as it would be published (prepack builds it), installs the tarball into a
// throwaway consumer with only the dependencies it declares, and checks it there: what is
// packed, that every entry loads in plain Node, and that the README's app type-checks against
// the packed types under both bundler and nodenext resolution. The workspace imports the
// package's sources, so this is where its dist is first used.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "packages/corollary");
const { name } = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const ENTRIES = { index: name, worker: `${name}/worker`, react: `${name}/react` };
const dir = mkdtempSync(join(tmpdir(), "corollary-package-"));
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const fail = (message) => {
  console.error(`check-package: ${message}`);
  process.exitCode = 1;
};

try {
  run("pnpm", ["pack", "--pack-destination", dir], source);
  const tarball = join(
    dir,
    readdirSync(dir).find((file) => file.endsWith(".tgz")),
  );

  const packed = run("tar", ["tzf", tarball], dir).split("\n");
  for (const file of ["LICENSE", "README.md", "package.json"].concat(
    Object.keys(ENTRIES).flatMap((entry) => [`dist/${entry}.js`, `dist/${entry}.d.ts`]),
  ))
    if (!packed.includes(`package/${file}`)) fail(`${file} isn't packed`);
  for (const file of packed)
    if (file.startsWith("package/src/") || file.startsWith("package/test/"))
      fail(`${file} is packed`);

  const consumer = join(dir, "consumer");
  const installed = join(consumer, "node_modules", name);
  mkdirSync(installed, { recursive: true });
  run("tar", ["xzf", tarball, "-C", installed, "--strip-components=1"]);

  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  if (manifest.private) fail("it is private");
  if (JSON.stringify(manifest.exports).includes("src/")) fail("the exports still point at src");
  const readme = readFileSync(join(installed, "README.md"), "utf8");
  if (/\]\((?![a-z][a-z0-9+.-]*:|#)/i.test(readme)) fail("the README still links relatively");

  // What it declares it needs, and React's types, from the workspace: an import of anything
  // else fails, as it would for a consumer.
  for (const dependency of Object.keys({
    ...manifest.dependencies,
    ...manifest.peerDependencies,
    "@types/react": null,
  })) {
    const at = join(consumer, "node_modules", dependency);
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(join(source, "node_modules", dependency), at);
  }

  writeFileSync(join(consumer, "package.json"), JSON.stringify({ type: "module" }));
  // The README's app, its JSX left out.
  writeFileSync(
    join(consumer, "use.ts"),
    `import {
  col,
  createEngine,
  data,
  formula,
  localDate,
  PAGE_DEFAULTS,
  rows,
  widget,
  withRequest,
  type CellHandle,
  type ReadyCell,
  type SettingsRequest,
  type SheetDef,
  type SheetSettings,
  type Template,
} from "${ENTRIES.index}";
import { flexRender, useHandle, useSheet } from "${ENTRIES.react}";
import { runWorker, WORKER_DEFAULTS } from "${ENTRIES.worker}";

declare module "${ENTRIES.index}" {
  interface SlotMeta {
    title: string;
  }
  interface ItemMeta {
    title: string;
  }
}

type Fruit = { name: string; price: number };
const fruits = (key: string) => ({ source: "FRUITS", path: [key] });

export const shop: SheetDef = {
  data: {},
  tables: [
    {
      id: "fruits",
      links: true,
      meta: { title: "Fruits" },
      rows: { load: async () => [{ name: "Apple", price: 0.5 }], each: (fruit: Fruit) => [fruit] },
      ids: "name",
      labels: "name",
      expanded: false,
      columns: [
        {
          id: "name",
          kind: "text",
          meta: { title: "Name" },
          ...formula({ name: data(fruits("name"), (fruit: Fruit) => fruit.name) }, ({ name }) => name),
        },
        // @ts-expect-error: the meta the app declared has a title
        {
          id: "price",
          kind: "float",
          meta: {},
          ...formula({ price: data(fruits("price"), (fruit: Fruit) => fruit.price) }, ({ price }) => price),
        },
      ],
    },
  ],
  widgets: [
    {
      id: "summary",
      links: true,
      meta: { title: "Summary" },
      entries: [
        {
          id: "total",
          kind: "float",
          meta: { title: "Total" },
          ...formula(
            {
              fruits: rows("fruits", { price: col<number>("price") }),
              tax: widget<{ rate: number }>("summary").get("rate"),
            },
            ({ fruits, tax }) => fruits.reduce((sum, fruit) => sum + fruit.price * tax, 0),
          ),
        },
        { id: "rate", kind: "float", meta: { title: "Tax" }, ...formula({}, () => 1.19) },
      ],
    },
  ],
};

const sheets = async (_id: string) => shop;
const language = { texts: (value: unknown) => ({ en: String(value) }), viewer: () => "en" };

export const work = () => runWorker({ ...WORKER_DEFAULTS, kinds: {}, language, sheets });

export const engine = createEngine({
  ...PAGE_DEFAULTS,
  dev: false,
  kinds: {},
  language,
  sheets,
  templates: { float: { renderers: { default: ({ value }) => value.toFixed(2) } } },
  workers: {
    ...PAGE_DEFAULTS.workers,
    url: "/worker.js",
    timeLimit: { get: () => 10_000, subscribe: () => () => {} },
    setup: null,
  },
});

let settings: SheetSettings = engine.defaultsOf(shop);
const today = localDate(new Date());

export const useShop = () =>
  useSheet(engine, "shop", null, {
    settings: { get: () => settings, subscribe: () => () => {} },
    observations: { get: () => ({ list: [today], current: today, measured: null }), subscribe: () => () => {} },
    onRequest: (request: SettingsRequest) => {
      settings = withRequest(settings, request);
    },
    width: () => ({ start: 120, min: 60 }),
  });

export const useCell = (cell: CellHandle, draw: Template<ReadyCell>) => {
  const state = useHandle(cell);
  return state.status === "ready" ? flexRender(draw, state) : null;
};
`,
  );

  // Each entry loads in plain Node (no bundler), with what the README's app takes of it.
  const USED = {
    index: ["col", "createEngine", "data", "formula", "localDate", "PAGE_DEFAULTS", "rows"],
    worker: ["runWorker", "WORKER_DEFAULTS"],
    react: ["flexRender", "SheetLinks", "useHandle", "useLinkTarget", "useSheet"],
  };
  for (const [entry, specifier] of Object.entries(ENTRIES))
    try {
      const keys = run(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `console.log(Object.keys(await import("${specifier}")).join(","))`,
        ],
        consumer,
      )
        .trim()
        .split(",");
      const missing = USED[entry].filter((used) => !keys.includes(used));
      if (missing.length > 0) fail(`${specifier} doesn't export ${missing.join(", ")}`);
    } catch {
      fail(`${specifier} doesn't load in Node`);
    }

  const tsc = join(root, "node_modules/.bin/tsc");
  for (const [module, resolution] of [
    ["esnext", "bundler"],
    ["nodenext", "nodenext"],
  ])
    try {
      run(
        tsc,
        [
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "false",
          "--target",
          "es2023",
          "--lib",
          "es2023,dom,dom.iterable",
          "--types",
          "react",
          "--module",
          module,
          "--moduleResolution",
          resolution,
          "use.ts",
        ],
        consumer,
      );
    } catch (error) {
      fail(`types don't check under ${resolution} resolution:\n${error.stdout}`);
    }

  if (!process.exitCode) console.log(`check-package: ${name} packs, loads and type-checks`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
