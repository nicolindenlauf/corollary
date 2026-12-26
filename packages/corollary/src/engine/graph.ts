/**
 * A sheet's checked dependency graph: what every value reads (see reads.ts), resolved to the
 * values it depends on, cycles refused; which values change over time; and what a
 * formula reads, by reference (see formulaOf), for the app to name.
 *
 * Its nodes are slots: columns (by key, see columnKey) and widgets' entries (by key, see
 * entryKey). A widget is a table of one row, its entries its columns: each is calculated by its
 * own reads, as a column is.
 */
import type {
  AnyRow,
  ColumnDef,
  EntryDef,
  Formula,
  FormulaCode,
  FormulaRef,
  Read,
  Reads,
  Relation,
  SlotDef,
} from "../api.ts";
import { kindOf } from "./kinds.ts";

import { columnKey, entryKey } from "./keys.ts";
import { codeOf } from "./code.ts";
import { inputOf, sameInput, type SeriesRead, slotInput, widgetsRead } from "./reads.ts";
import type { SheetSpec, TableSpec, WidgetSpec } from "./spec.ts";

/** A slot another is calculated from directly (see SheetGraph.slotReadsOf), by its key (see
 * slotKey), and whether over time (somewhere on the way, see shownDepsOf). */
type SlotDep = { from: string; overTime: boolean };

/** A slot's read of one of a family of widgets (see widgetFamily): which it is of the sheet's
 * (`key`, see Chosen), where the value choosing it is (a column of the reader's row, or a
 * widget's entry), and the read. */
export type FamilyRead = {
  key: string;
  by: ValuePlace;
  read: Extract<Read, { from: "family" }>;
};

/** A family read's key (see FamilyRead): its slot's key, which of its formulas (see
 * ColumnDef.nested), and the read's name there. */
const familyKey = (slot: string, nested: boolean, name: string) =>
  `${slot}\n${nested ? "nested" : "own"}\n${name}`;

/** Of reads of one of a family of widgets (by FamilyRead.key), the widgets of it each reads
 * now: those the value choosing it names (a column's, in any of its rows), as the page has it
 * (see handles/chosen.ts). The arrows go to those only (see shownDepsOf); a read not there, to
 * every widget it can name. */
export type Chosen = ReadonlyMap<string, readonly string[]>;

/** A slot as the graph holds it: a column of a table, or an entry of a widget. An entry is
 * `local` where each calculation worker reading it calculates it itself: one of the "function"
 * kind (functions don't cross between the page and its workers, see protocol.ts), or one reading
 * the rows of no table; the others are calculated in their widget's item (see protocol.ts's
 * Target) and given to those reading them. */
type Node =
  | { type: "column"; table: string; spec: ColumnDef }
  | { type: "entry"; widget: string; spec: EntryDef; local: boolean };

/** A read as the graph resolved it (see reads.ts): the values it depends on, and for a
 * column read the column's key. */
export type ResolvedRead = { spec: Read; keys: string[]; column: string | null };

/** Where a value is: a column of a table, or an entry of a widget. */
export type ValuePlace = { table: string; column: string } | { widget: string; entry: string };

/** What of all the sheet loads a value reads (see SheetGraph.loadsOf): the tables whose rows it
 * reads, and the sheet's own data, by name. */
export type Loads = { tables: ReadonlySet<string>; data: ReadonlySet<string> };

/** The entries of a widget (`all` of them) a read picks (see WidgetPick): those it names;
 * naming none, all of them. */
const picked = (read: Read, all: string[]): string[] =>
  read.from !== "widget" && read.from !== "family" ? [] : (read.entries ?? all);

/** Reads of slots one per slot read, over time where any is. */
const merged = (deps: SlotDep[]): SlotDep[] => {
  const bySlot = new Map<string, SlotDep>();
  for (const dep of deps)
    bySlot.set(dep.from, {
      from: dep.from,
      overTime: (bySlot.get(dep.from)?.overTime ?? false) || dep.overTime,
    });
  return [...bySlot.values()];
};

/** A slot's key (see ValuePlace): a column's (see columnKey), an entry's (see entryKey). */
export const slotKey = (place: ValuePlace) =>
  "table" in place ? columnKey(place.table, place.column) : entryKey(place.widget, place.entry);

/** Whether a read reads what it depends on over time (see `history`): a column's, or a widget's
 * entry's. */
const overTime = (read: Read) =>
  (read.from === "column" || read.from === "widget") && read.overTime;

/** The checked dependency graph of a sheet: each value's dependencies and which values are
 * dynamic. Throws on unknown dependencies and cycles, and on values reading what they can't. */
export class SheetGraph {
  readonly spec: SheetSpec;
  private readonly nodes = new Map<string, Node>();
  private readonly deps = new Map<string, string[]>();
  private readonly readersCache = new Map<
    string,
    { reader: string; relation: Relation | null }[]
  >();
  /** Each slot's reads by name (see reads.ts): a column's (by its key), an entry's (by its
   * entry key); a column's on rows with rows nested under them (see ColumnDef.nested). */
  private readonly reads = new Map<string, Map<string, ResolvedRead>>();
  private readonly nestedReads = new Map<string, Map<string, ResolvedRead>>();
  private readonly gathered = new Map<string, ReadonlySet<string>>();
  private readonly gatheredData = new Map<string, ReadonlySet<string>>();
  private readonly choosing = new Map<string, ReadonlySet<string>>();
  private readonly series = new Map<string, boolean>();
  private readonly tableSeries = new Map<string, SeriesRead[]>();
  private readonly observed = new Map<string, boolean>();
  private readonly related = new Map<string, boolean>();
  /** Every slot, by its key (see slotKey). */
  private readonly slots = new Map<string, ValuePlace>();
  private readonly slotDeps = new Map<string, SlotDep[]>();
  private readonly familiesOf = new Map<string, FamilyRead[]>();
  private families: FamilyRead[] | null = null;

  constructor(spec: SheetSpec) {
    this.spec = spec;
    const widgetIds = new Set(spec.widgets.map((widget) => widget.id));
    const entriesOf = (widget: string) => this.widgetSpec(widget).entries.map((entry) => entry.id);
    for (const widget of spec.widgets)
      for (const entry of widget.entries) {
        const key = entryKey(widget.id, entry.id);
        if (entry.nested !== undefined || entry.sortsFlat !== undefined)
          throw new Error(`The entry ${key} is declared as a column (nested, sortsFlat)`);
        const local =
          entry.kind === "function" ||
          !Object.values(entry.reads).some((read) => read.from === "rows");
        this.add(key, { type: "entry", widget: widget.id, spec: entry, local });
        this.slots.set(key, { widget: widget.id, entry: entry.id });
      }
    for (const table of spec.tables) {
      if (!table.columns.some((column) => column.id === table.labels))
        throw new Error(`Table ${table.id} has no column ${table.labels} labelling its rows`);
      if (!table.columns.some((column) => column.id === table.ids))
        throw new Error(`Table ${table.id} has no column ${table.ids} telling its rows apart`);
      if (
        table.sortedBy !== undefined &&
        !table.columns.some((column) => column.id === table.sortedBy)
      )
        throw new Error(`Table ${table.id} has no column ${table.sortedBy} to be sorted by`);
      for (const column of table.columns) {
        this.add(columnKey(table.id, column.id), { type: "column", table: table.id, spec: column });
        this.slots.set(columnKey(table.id, column.id), { table: table.id, column: column.id });
      }
    }
    // A read resolved: the values it depends on (a column of `table`, of the row or of its
    // related rows, a table's rows, or widgets' entries).
    const resolve = (of: string, table: string | null, read: Read): ResolvedRead => {
      const columnOf = (column: string, inTable = table) => {
        const key = inTable === null ? null : columnKey(inTable, column);
        if (key === null || !this.nodes.has(key))
          throw new Error(`${of} reads unknown column ${column}`);
        return key;
      };
      const ofRow = (what: string) => {
        if (table === null) throw new Error(`${of} reads ${what} without a row`);
      };
      switch (read.from) {
        case "column": {
          ofRow(`column ${read.column}`);
          const key = columnOf(read.column);
          // Itself only of other rows: those above it (they end at the top row) or those below
          // (they end at a row without any), never both (see checkSelfReads).
          if (key === of && read.relation === null) throw new Error(`${of} reads itself`);
          // Related rows are those its table nests, among them those its rows column makes
          // (see TableDef).
          const nesting = read.relation === null ? [] : this.nestingOf(table, of);
          return { spec: read, keys: [...(key === of ? [] : [key]), ...nesting], column: key };
        }
        case "rows": {
          if (table !== null) throw new Error(`${of} reads every row of ${read.table} from a row`);
          if (!spec.tables.some((known) => known.id === read.table))
            throw new Error(`${of} reads unknown table ${read.table}`);
          const keys = Object.values(read.columns).map((column) => {
            if (column.from !== "column" || column.relation !== null || column.overTime)
              throw new Error(`${of} reads its rows' values each of its own row (see col)`);
            return columnOf(column.column, read.table);
          });
          // Its rows: among them those its rows column makes (see TableDef).
          const making = this.rowsColumnOf(read.table);
          const made = making === null ? [] : [columnKey(read.table, making.id)];
          return { spec: read, keys: [...new Set([...keys, ...made])], column: null };
        }
        case "data":
        case "series":
          ofRow(`its row's ${read.from}`);
          return { spec: read, keys: [], column: null };
        // A widget's entry's one value, a column's one per row (see ColumnSettings.input).
        case "input":
          return { spec: read, keys: [], column: null };
        case "sheetData":
          if (!Object.hasOwn(spec.data, read.data))
            throw new Error(`${of} reads unknown data ${read.data}`);
          return { spec: read, keys: [], column: null };
        case "observation":
          return { spec: read, keys: [], column: null };
        case "widget":
        case "family": {
          // The entries it picks, of each widget it reads (one of a family: each it can name).
          const keys = widgetsRead(read).flatMap((widget) => {
            if (!widgetIds.has(widget)) throw new Error(`${of} reads unknown widget ${widget}`);
            for (const entry of read.entries ?? [])
              if (!entriesOf(widget).includes(entry))
                throw new Error(`${of} reads unknown entry ${widget}/${entry}`);
            const entries = picked(read, entriesOf(widget)).map((entry) => entryKey(widget, entry));
            // Of its own widget, other entries only (as a row's column reads others of its row).
            if (entries.includes(of)) throw new Error(`${of} reads itself`);
            return entries;
          });
          if (read.from === "widget") return { spec: read, keys, column: null };
          // What chooses it: a column of the row, or a widget's entry (the same for every row).
          if ("column" in read.by) {
            ofRow("one of a family of widgets its row chooses");
            return { spec: read, keys: [columnOf(read.by.column), ...keys], column: null };
          }
          const { widget, entry } = read.by;
          if (!widgetIds.has(widget)) throw new Error(`${of} reads unknown widget ${widget}`);
          if (!entriesOf(widget).includes(entry))
            throw new Error(`${of} reads unknown entry ${widget}/${entry}`);
          const by = entryKey(widget, entry);
          if (by === of) throw new Error(`${of} reads itself`);
          return { spec: read, keys: [...new Set([by, ...keys])], column: null };
        }
      }
    };
    const resolveOf = (reader: string, table: string | null, reads: Reads) =>
      new Map(Object.entries(reads).map(([name, read]) => [name, resolve(reader, table, read)]));
    for (const [key, node] of this.nodes) {
      const table = node.type === "column" ? node.table : null;
      const slot = node.spec;
      const resolved = resolveOf(key, table, slot.reads);
      const nested = slot.nested === undefined ? null : resolveOf(key, table, slot.nested.reads);
      const formulas = [slot.reads, slot.nested?.reads ?? {}];
      for (const reads of formulas)
        if (Object.values(reads).filter((read) => read.from === "input").length > 1)
          throw new Error(`${key} reads more than one input`);
      const [own, below] = formulas.map(inputOf);
      if (own !== null && below !== null && !sameInput(own, below))
        throw new Error(
          `${key} reads another input in its nested formula: what is entered is the slot's`,
        );
      // What its input takes is checked: by its kind, or by the input itself.
      const input = slotInput(slot);
      if (input !== null && input.takes === null && kindOf(slot.kind).takes === undefined)
        throw new Error(`${key} reads an input its kind ${slot.kind} checks nothing of`);
      this.reads.set(key, resolved);
      if (nested !== null) this.nestedReads.set(key, nested);
      // Its place among the values: after every value it reads, of whichever row (itself
      // above or below it aside), and with a formula on rows with rows nested under them,
      // after what nests its table (whether a row has any).
      const nesting = slot.nested === undefined ? [] : this.nestingOf(table, key);
      const all = [...resolved.values(), ...(nested?.values() ?? [])];
      this.deps.set(key, [...new Set([...all.flatMap((read) => read.keys), ...nesting])]);
    }
    this.refuseCycles();
    for (const [key, reads] of this.reads) {
      for (const [name, read] of reads) {
        const over = !overTime(read.spec) ? [] : read.column === null ? read.keys : [read.column];
        if (over.some((of) => !this.isDynamic(of)))
          throw new Error(`${key} reads ${name} over time, but it changes on no observation`);
      }
    }
    for (const table of spec.tables) {
      this.checkPlacing(table);
      this.checkMaking(table);
      for (const column of table.columns) {
        this.checkSelfReads(columnKey(table.id, column.id));
        this.checkOfItsRow(columnKey(table.id, column.id), column);
      }
    }
  }

  /** A column is a value of each of its rows: it reads something of its row (its data, a
   * series, what was entered into it, a column of it or of related rows, a widget its row
   * chooses), or is worked out on rows with rows under them by a formula of its own (see
   * ColumnDef.nested). One reading nothing of its row would be the same in every row: a value of
   * the sheet, a widget's entry. */
  private checkOfItsRow(key: string, column: ColumnDef) {
    const ofRow = (read: Read) =>
      read.from === "data" ||
      read.from === "series" ||
      read.from === "input" ||
      read.from === "column" ||
      (read.from === "family" && "column" in read.by);
    if (column.nested === undefined && !this.slotReads(key).some(({ spec }) => ofRow(spec)))
      throw new Error(
        `${key} reads nothing of its row, so it is the same in every row: a widget's entry`,
      );
  }

  /** A table's path column (see TableDef): its column of the "path" kind; null for a table
   * whose rows aren't nested (but by its rows column). */
  pathColumnOf(table: string): ColumnDef | null {
    return this.tableSpec(table).columns.find((column) => column.kind === "path") ?? null;
  }

  /** What nests a table's rows, as a value `of` reading its related rows depends on: its path
   * column and its rows column (those it has, but `of` itself). */
  private nestingOf(table: string | null, of: string): string[] {
    if (table === null) return [];
    return [this.pathColumnOf(table), this.rowsColumnOf(table)].flatMap((column) => {
      const key = column === null ? null : columnKey(table, column.id);
      return key === null || key === of ? [] : [key];
    });
  }

  /** A table's rows column (see TableDef): its column of the "rows" kind, whose value of a row
   * is rows nested under it; null for a table without one. */
  rowsColumnOf(table: string): ColumnDef | null {
    return this.tableSpec(table).columns.find((column) => column.kind === "rows") ?? null;
  }

  /** A table's rows column (see TableDef) as it can be: one at most, the same at every
   * observation (a table's rows are), of no related rows (the rows it makes are among them). */
  private checkMaking(table: TableSpec<AnyRow>) {
    const made = table.columns.filter((column) => column.kind === "rows");
    if (made.length > 1) throw new Error(`Table ${table.id} has more than one rows column`);
    if (made.length === 0) return;
    const key = columnKey(table.id, made[0].id);
    if (this.isDynamic(key)) throw new Error(`The rows column ${key} changes between observations`);
    if (this.readsRelated(key)) throw new Error(`The rows column ${key} reads related rows`);
  }

  /** What places a table's rows (see TableDef): its id column and its path column (one at
   * most), each of its row's data alone, so the page places a row without calculating
   * anything. */
  private checkPlacing(table: TableSpec<AnyRow>) {
    const paths = table.columns.filter((column) => column.kind === "path");
    if (paths.length > 1) throw new Error(`Table ${table.id} has more than one path column`);
    for (const column of [table.columns.find((known) => known.id === table.ids)!, ...paths]) {
      const reads = Object.values(column.reads);
      if (reads.length === 0 || reads.some((read) => read.from !== "data"))
        throw new Error(`${columnKey(table.id, column.id)} places rows: it reads their data alone`);
      if (column.nested !== undefined)
        throw new Error(`${columnKey(table.id, column.id)} places rows: it has one formula`);
    }
  }

  /** A column reads itself of the rows above it or of those below, in either of its formulas,
   * never both: a row's value could then read itself through the rows it reads. */
  private checkSelfReads(key: string) {
    const sides = new Set(
      [this.reads.get(key), this.nestedReads.get(key)].flatMap((reads) =>
        [...(reads?.values() ?? [])].flatMap(({ spec, column }) =>
          spec.from === "column" && spec.relation !== null && column === key
            ? [spec.relation === "parent" || spec.relation === "ancestors" ? "above" : "below"]
            : [],
        ),
      ),
    );
    if (sides.size > 1)
      throw new Error(`${key} reads itself of the rows above it and of those below`);
  }

  private add(key: string, node: Node) {
    if (this.nodes.has(key)) throw new Error(`Duplicate value ${key}`);
    const { kind, fields, sortField } = node.spec;
    const sorting = fields?.find(({ id }) => id === sortField);
    if (sortField !== undefined && sorting === undefined)
      throw new Error(`${key} has no field ${sortField} to be sorted by`);
    if (kind === "list" && sorting !== undefined && sorting.role !== "summed")
      throw new Error(`${key} is a list: it sorts by a summed field, not ${sortField}`);
    this.nodes.set(key, node);
  }

  /** Throws on a value depending on itself, through any of its dependencies. */
  private refuseCycles() {
    const checked = new Set<string>();
    const visit = (key: string, path: string[]) => {
      if (checked.has(key)) return;
      if (path.includes(key)) throw new Error(`Dependency cycle: ${[...path, key].join(" → ")}`);
      for (const dep of this.depsOf(key)) visit(dep, [...path, key]);
      checked.add(key);
    };
    for (const key of this.deps.keys()) visit(key, []);
  }

  depsOf(key: string) {
    return this.deps.get(key) ?? [];
  }

  /** The columns reading a column's value at the same observation (not over time), and how
   * (null: of their own row; else the relation of the rows read to theirs, see Relation). */
  readersOf(key: string): { reader: string; relation: Relation | null }[] {
    let readers = this.readersCache.get(key);
    if (readers === undefined) {
      readers = [...this.reads, ...this.nestedReads].flatMap(([reader, reads]) =>
        this.nodes.get(reader)?.type !== "column"
          ? []
          : [...reads.values()].flatMap(({ spec, keys }) =>
              spec.from === "column" && !spec.overTime && keys.includes(key)
                ? [{ reader, relation: spec.relation }]
                : [],
            ),
      );
      this.readersCache.set(key, readers);
    }
    return readers;
  }

  /** A value's reads by name (by its column key, or its entry key): a column's on rows
   * with rows nested under them where `nested` (see ColumnDef.nested; none without). */
  readsOf(reader: string, nested = false): Map<string, ResolvedRead> {
    return (nested ? this.nestedReads : this.reads).get(reader) ?? new Map();
  }

  /** Every read of a slot (see slotKey): both of a column's formulas' (see ColumnDef.nested). */
  slotReads(key: string): ResolvedRead[] {
    return [...this.readsOf(key).values(), ...this.readsOf(key, true).values()];
  }

  /** Every slot of the sheet, by key: its widgets' entries, its tables' columns. */
  slotKeys(): string[] {
    return [...this.slots.keys()];
  }

  /** Whether a value reads other rows than its own, itself or through what it reads, or
   * depends on its row's place (a column with a formula on rows with rows nested under them,
   * see ColumnDef.nested); the graph has no cycles: each value is worked out once. */
  readsRelated(key: string): boolean {
    let reads = this.related.get(key);
    if (reads === undefined) {
      const node = this.node(key);
      reads =
        (node.type === "column" && node.spec.nested !== undefined) ||
        this.slotReads(key).some(
          (read) => read.spec.from === "column" && read.spec.relation !== null,
        ) ||
        this.depsOf(key).some((dep) => this.node(dep).type === "column" && this.readsRelated(dep));
      this.related.set(key, reads);
    }
    return reads;
  }

  node(key: string) {
    const node = this.nodes.get(key);
    if (!node) throw new Error(`Unknown value ${key}`);
    return node;
  }

  widgetSpec(id: string): WidgetSpec {
    const widget = this.spec.widgets.find((known) => known.id === id);
    if (!widget) throw new Error(`Unknown widget ${id}`);
    return widget;
  }

  /** Whether an entry (by its key, see entryKey) is calculated by each worker reading it (see
   * Node). */
  isLocal(key: string): boolean {
    const node = this.node(key);
    if (node.type !== "entry") throw new Error(`${key} is not a widget's entry`);
    return node.local;
  }

  tableSpec(id: string) {
    const table = this.spec.tables.find((t) => t.id === id);
    if (!table) throw new Error(`Unknown table ${id}`);
    return table;
  }

  /** A slot's definition, where it is. */
  defOf(place: ValuePlace): SlotDef {
    const node = this.nodes.get(slotKey(place));
    if (node === undefined)
      throw new Error(
        "table" in place
          ? `Table ${place.table} has no column ${place.column}`
          : `Widget ${place.widget} has no entry ${place.entry}`,
      );
    return node.spec;
  }

  /** A value's formula as it is shown (see Formula): its code, and every read by reference; a
   * column's on rows with rows nested under them too (see ColumnDef.nested). A widget's entry
   * reading its rows names their columns (`rows[].name`). */
  formulaOf(place: ValuePlace): Formula {
    const value = this.defOf(place);
    const key = slotKey(place);
    return {
      ...this.formulaCode(place, value.formula, this.readsOf(key)),
      nested:
        value.nested === undefined
          ? null
          : this.formulaCode(place, value.nested.formula, this.readsOf(key, true)),
    };
  }

  /** A formula's code and its reads by reference (see formulaOf). */
  private formulaCode(
    place: ValuePlace,
    formula: SlotDef["formula"],
    resolved: Map<string, ResolvedRead>,
  ): FormulaCode {
    const reads = [...resolved].flatMap(
      ([name, { spec: read }]): { name: string; ref: FormulaRef }[] => {
        const table = "table" in place ? place.table : null;
        switch (read.from) {
          case "column":
            return [
              {
                name,
                ref: {
                  of: "column",
                  table: table!,
                  column: read.column,
                  relation: read.relation,
                  overTime: read.overTime,
                },
              },
            ];
          case "rows":
            return Object.entries(read.columns).map(([column, of]) => ({
              name: `${name}[].${column}`,
              ref: {
                of: "column",
                table: read.table,
                column: (of as { column: string }).column,
                relation: null,
                overTime: false,
              },
            }));
          case "widget":
            return [
              {
                name,
                ref: {
                  of: "widget",
                  widget: read.widget,
                  entries: read.entries,
                  one: read.one,
                  overTime: read.overTime,
                },
              },
            ];
          case "family":
            return [
              {
                name,
                ref: {
                  of: "family",
                  by: "column" in read.by ? { table: table!, column: read.by.column } : read.by,
                  widgets: read.widgets,
                  meta: read.meta,
                  entries: read.entries,
                  one: read.one,
                },
              },
            ];
          case "data":
            return [
              {
                name,
                ref: {
                  of: "data",
                  sources: Array.isArray(read.source) ? read.source : [read.source],
                  take: codeOf(read.take),
                },
              },
            ];
          case "series":
            return [{ name, ref: { of: "series", source: read.source, take: codeOf(read.take) } }];
          case "sheetData":
            return [
              {
                name,
                ref: {
                  of: "sheetData",
                  data: read.data,
                  source: read.source,
                  take: codeOf(read.take),
                },
              },
            ];
          case "input":
            return [{ name, ref: { of: "input" } }];
          case "observation":
            return [{ name, ref: { of: "observation" } }];
        }
      },
    );
    return { code: codeOf(formula), reads };
  }

  /** The tables whose rows a value reads (see `rows` reads: the page gathers them, see
   * protocol.ts's Task), itself or through what it reads. */
  gatheredTablesOf(key: string): ReadonlySet<string> {
    return this.gather(key, this.gathered, (read) => (read.from === "rows" ? [read.table] : []));
  }

  /** The sheet's own data a value reads (see `sheetData` reads), by name, itself or through what
   * it reads. */
  private gatheredDataOf(key: string): ReadonlySet<string> {
    return this.gather(key, this.gatheredData, (read) =>
      read.from === "sheetData" ? [read.data] : [],
    );
  }

  /** What a value's reads name (`own`: what one does), and those of all it reads. */
  private gather(
    key: string,
    cache: Map<string, ReadonlySet<string>>,
    own: (read: Read) => string[],
  ): ReadonlySet<string> {
    let names = cache.get(key);
    if (names === undefined) {
      const found = new Set(this.slotReads(key).flatMap(({ spec }) => own(spec)));
      for (const dep of this.depsOf(key))
        for (const name of this.gather(dep, cache, own)) found.add(name);
      names = found;
      cache.set(key, names);
    }
    return names;
  }

  /** Whether a value can change from one observation to the next (see Observations): it is
   * calculated from a source of them, a series (see fromSeries) or the observation itself (see
   * fromObservation). */
  isDynamic(key: string): boolean {
    return this.fromSeries(key) || this.fromObservation(key);
  }

  /** Whether a value is calculated from a series (see Series): a column reading its row's,
   * or a value reading one, directly or through a formula or widget. */
  fromSeries(key: string): boolean {
    return this.through(key, this.series, (of) => this.readsSeries(of));
  }

  /** Whether a column reads a series of its row's (see reads.ts's series). */
  readsSeries(key: string): boolean {
    return this.seriesReadsOf(key).length > 0;
  }

  /** The series a column reads of its row (see reads.ts's series). */
  seriesReadsOf(key: string): SeriesRead[] {
    return this.slotReads(key).flatMap(({ spec }) => (spec.from === "series" ? [spec] : []));
  }

  /** The series a table's columns read of its rows (see seriesReadsOf). */
  tableSeriesReads(table: string): SeriesRead[] {
    let reads = this.tableSeries.get(table);
    if (reads === undefined) {
      reads = this.tableSpec(table).columns.flatMap((column) =>
        this.seriesReadsOf(columnKey(table, column.id)),
      );
      this.tableSeries.set(table, reads);
    }
    return reads;
  }

  /** Whether a value is calculated from the observation it is evaluated at (see reads.ts's
   * observation), directly or through a formula or widget. */
  fromObservation(key: string): boolean {
    return this.through(key, this.observed, (of) => this.readsObservation(of));
  }

  /** Whether a value is `own` itself or reads such a value, directly or through others. */
  private through(
    key: string,
    cache: Map<string, boolean>,
    own: (key: string) => boolean,
  ): boolean {
    let found = cache.get(key);
    if (found === undefined) {
      found = own(key) || this.depsOf(key).some((dep) => this.through(dep, cache, own));
      cache.set(key, found);
    }
    return found;
  }

  /** Whether a slot's formulas read the observation they are evaluated at themselves (see
   * reads.ts's observation): it changes at every one. */
  readsObservation(key: string): boolean {
    return this.slotReads(key).some((read) => read.spec.from === "observation");
  }

  /** Whether a slot's values (by its key, see slotKey) chart their history: its kind charts
   * one (see kinds.ts; a structured value by what it sorts by, so with a sort field of
   * numbers). A value has one to chart where it changes on more than one observation (see
   * Sheet.showsHistory: one read through a filter used in calculations may, see changeDatesOf). */
  hasHistory(key: string): boolean {
    const { kind, sortField, fields } = this.node(key).spec;
    const chart = kindOf(kind).chart;
    if (chart !== "items" && chart !== "sorted") return chart !== null;
    const field = fields?.find(({ id }) => id === sortField);
    return field !== undefined && kindOf(field.kind).chart === "line";
  }

  /** What of all the sheet loads a value reads (see Loads): itself, or through what it reads, or
   * through the columns whose filters choose the rows it reads (`filtering`: whether one's does, by
   * its key and its table). */
  loadsOf(key: string, filtering: (column: string, table: string) => boolean): Loads {
    const tables = new Set(this.gatheredTablesOf(key));
    const data = new Set(this.gatheredDataOf(key));
    // Those found on the way are gone through too.
    for (const table of tables)
      for (const { id } of this.tableSpec(table).columns) {
        const column = columnKey(table, id);
        if (!filtering(column, table)) continue;
        for (const other of this.gatheredTablesOf(column)) tables.add(other);
        for (const name of this.gatheredDataOf(column)) data.add(name);
      }
    return { tables, data };
  }

  /** The tables whose rows a value reads (see loadsOf), were every filter used in calculations that
   * can be: that of a column reading its own table's rows aside (it can't be, see
   * refusesCalcFilter). */
  private choosingTablesOf(key: string): ReadonlySet<string> {
    let tables = this.choosing.get(key);
    if (tables === undefined) {
      tables = this.loadsOf(
        key,
        (column, table) => !this.gatheredTablesOf(column).has(table),
      ).tables;
      this.choosing.set(key, tables);
    }
    return tables;
  }

  /** Whether a column's filter can't be used in calculations: it would be circular (it leaves
   * rows of its table out of the entries reading that table's rows, so it can't depend on one
   * of them, nor on rows other tables' filters choose by one, see choosingTablesOf), or it would
   * make a table's rows change between observations (a rows column reading its table's rows,
   * through anything, is the same at every observation, see checkMaking: a filter of a value that
   * may change between them, one calculated from a series, the observation, or a table's rows,
   * would change which rows it reads). */
  refusesCalcFilter(table: string, column: string): boolean {
    const key = columnKey(table, column);
    if (this.choosingTablesOf(key).has(table)) return true;
    const changes = this.isDynamic(key) || this.gatheredTablesOf(key).size > 0;
    return (
      changes &&
      this.spec.tables.some((other) => {
        const making = this.rowsColumnOf(other.id);
        return making !== null && this.choosingTablesOf(columnKey(other.id, making.id)).has(table);
      })
    );
  }

  /** Where a slot is, by its key (see slotKey). */
  slotOf(key: string): ValuePlace {
    const place = this.slots.get(key);
    if (place === undefined) throw new Error(`Unknown slot ${key}`);
    return place;
  }

  /** Whether the sheet has a slot (by its key). */
  hasSlot(key: string): boolean {
    return this.slots.has(key);
  }

  /** The slots a slot reads directly (see SlotDep), by both its formulas (see
   * ColumnDef.nested): a column's, of whichever row (what nests its table among them, see
   * nestingOf), and a widget's entries, each as the read picks it (see WidgetPick); of a family
   * of widgets, what chooses one, and the widgets `chosen` says it chooses now (each it can
   * name, as declared, without). */
  slotReadsOf(key: string, chosen?: Chosen): SlotDep[] {
    const choosing =
      chosen !== undefined && this.familyReadsOf(key).some((family) => chosen.has(family.key));
    if (choosing) return this.chosenDepsOf(key, chosen);
    let deps = this.slotDeps.get(key);
    if (deps === undefined) this.slotDeps.set(key, (deps = this.chosenDepsOf(key, new Map())));
    return deps;
  }

  /** The slots a slot reads directly (see slotReadsOf), of the families of widgets it reads
   * those `chosen` says. */
  private chosenDepsOf(key: string, chosen: Chosen): SlotDep[] {
    const families = new Map(this.familyReadsOf(key).map((family) => [family.key, family]));
    return merged(
      [false, true].flatMap((nested) =>
        [...this.readsOf(key, nested)].flatMap(([name, { spec: read, keys, column }]) => {
          const family = families.get(familyKey(key, nested, name));
          const widgets = family === undefined ? undefined : chosen.get(family.key);
          const by = family === undefined ? null : slotKey(family.by);
          return keys.flatMap((dep) => {
            // Of a family: what chooses one, and the widgets it chooses.
            if (widgets !== undefined && dep !== by) {
              const place = this.slotOf(dep);
              if ("widget" in place && !widgets.includes(place.widget)) return [];
            }
            return [{ from: dep, overTime: overTime(read) && (column === null || dep === column) }];
          });
        }),
      ),
    );
  }

  /** Every read of one of a family of widgets (see FamilyRead), of every slot. */
  familyReads(): FamilyRead[] {
    return (this.families ??= [...this.slots.keys()].flatMap((key) => this.familyReadsOf(key)));
  }

  /** A slot's reads of one of a family of widgets (see FamilyRead), by both its formulas (see
   * ColumnDef.nested). */
  private familyReadsOf(key: string): FamilyRead[] {
    let found = this.familiesOf.get(key);
    if (found !== undefined) return found;
    const place = this.slotOf(key);
    found = [false, true].flatMap((nested) =>
      [...this.readsOf(key, nested)].flatMap(([name, { spec }]) =>
        spec.from !== "family"
          ? []
          : [
              {
                key: familyKey(key, nested, name),
                by:
                  "column" in spec.by && "table" in place
                    ? { table: place.table, column: spec.by.column }
                    : (spec.by as { widget: string; entry: string }),
                read: spec,
              },
            ],
      ),
    );
    this.familiesOf.set(key, found);
    return found;
  }

  /** The shown slots a slot is calculated from directly, looking through those left out
   * (`hidden`, by key: auto-hiding's, e.g. an adjusted result through an adjusted value no
   * setting adjusts): over time where a read on the way is, or an averaged slot (`averaged`,
   * by key) is evaluated over several observations of what it reads; of the families of widgets
   * on the way, those `chosen` says (see slotReadsOf). */
  shownDepsOf(
    key: string,
    averaged: ReadonlySet<string> = new Set(),
    hidden: ReadonlySet<string> = new Set(),
    chosen?: Chosen,
  ): SlotDep[] {
    const found: SlotDep[] = [];
    // Those looked through, each way (over time, or not) once: however many ways lead there.
    const seen = new Set<string>();
    const visit = (from: string, overTime: boolean) => {
      const way = `${overTime}|${from}`;
      if (seen.has(way)) return;
      seen.add(way);
      for (const dep of this.slotReadsOf(from, chosen)) {
        const through = { ...dep, overTime: overTime || dep.overTime };
        // A shown slot ends the way there; a left-out one is looked through.
        if (hidden.has(dep.from)) visit(dep.from, through.overTime);
        else found.push(through);
      }
    };
    visit(key, averaged.has(key));
    return merged(found);
  }

  /** The shown slots calculated from a slot directly (see `shownDepsOf`), and whether over
   * time. */
  shownDependantsOf(
    key: string,
    averaged: ReadonlySet<string> = new Set(),
    hidden: ReadonlySet<string> = new Set(),
    chosen?: Chosen,
  ): (Omit<SlotDep, "from"> & { to: string })[] {
    return [...this.slots.keys()].flatMap((other) => {
      if (hidden.has(other)) return [];
      const dep = this.shownDepsOf(other, averaged, hidden, chosen).find((of) => of.from === key);
      return dep ? [{ to: other, overTime: dep.overTime }] : [];
    });
  }
}
