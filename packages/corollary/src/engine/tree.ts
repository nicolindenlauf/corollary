/**
 * A table's rows in their tree: each row's key, of its place (the ids of the rows above it and
 * its own, see TableDef.ids and the "path" kind), the row it is nested under and those nested
 * under it, in their order. The page and its workers index a table's rows with it alike: those
 * loaded, placed by their data alone (no value calculated), and those its rows column makes,
 * under the row making them (see RowTree.add).
 */
import type { AnyRow, ColumnDef, Relation } from "../api.ts";
import type { TableSpec } from "./spec.ts";
import { ofRowData } from "./reads.ts";

/** A row's key: the ids of the rows above it, the top first, and its own (see TableDef.ids), as
 * JSON. What its values and its settings are kept by (pinned, toggled, entered into its
 * columns). */
export const rowKeyOf = (path: readonly unknown[], id: unknown): string =>
  JSON.stringify([...path, id]);

/** A row's place, of its key (see rowKeyOf): the ids of the rows above it and its own. */
export const placeOfKey = (key: string): unknown[] => JSON.parse(key) as unknown[];

/** The keys of the rows a path names (see the "path" kind), the top first. */
export const pathKeys = (path: readonly unknown[]): string[] =>
  path.map((id, index) => rowKeyOf(path.slice(0, index), id));

/** The key of the row at the top of a row's tree, of its key (see rowKeyOf): of a row made or
 * not yet, without its tree. */
export const topKeyOf = (key: string): string => rowKeyOf([], placeOfKey(key)[0]);

/** Where a row is: the ids of the rows above it (its path), its own id, and the row it is nested
 * under (its key; null at the top). */
type Place = { path: unknown[]; id: unknown; parent: string | null };

const NONE: readonly string[] = [];

/** A table's rows by their keys, in their tree (see the module's comment). */
export class RowTree {
  readonly table: TableSpec<AnyRow>;
  private readonly idColumn: ColumnDef;
  private readonly pathColumn: ColumnDef | null;
  private readonly data: Map<string, unknown>;
  private readonly places: Map<string, Place>;
  /** The rows nested under each row (null: at the top), in their order. */
  private readonly under: Map<string | null, string[]>;

  /** Its rows as loaded (see RowsLoader), each placed by its data. */
  constructor(table: TableSpec<AnyRow>, rows: readonly unknown[], from?: RowTree) {
    this.table = table;
    const idColumn = table.columns.find((column) => column.id === table.ids);
    if (idColumn === undefined) throw new Error(`Table ${table.id} has no id column ${table.ids}`);
    this.idColumn = idColumn;
    this.pathColumn = table.columns.find((column) => column.kind === "path") ?? null;
    this.data = new Map(from?.data);
    this.places = new Map(from?.places);
    this.under = new Map([...(from?.under ?? [])].map(([key, keys]) => [key, [...keys]]));
    this.add(rows, null);
  }

  /** A copy, to add rows to (see `add`) without changing it. */
  copy(): RowTree {
    return new RowTree(this.table, [], this);
  }

  /** A row's id (see TableDef.ids), of its data: one without is refused. */
  private idOf(row: unknown): unknown {
    const id = ofRowData(this.idColumn, row);
    if (id === null || id === undefined)
      throw new Error(`A row of ${this.table.id} has no id (its column ${this.idColumn.id})`);
    return id;
  }

  /** The ids of the rows above a row, as its path column takes them of its data (relative to
   * the row making it, for a made row); none at the top, or in a table without one. */
  private pathOfData(row: unknown): unknown[] {
    if (this.pathColumn === null) return [];
    const path = ofRowData(this.pathColumn, row) ?? [];
    if (!Array.isArray(path))
      throw new Error(
        `A row's path in ${this.table.id} is no list of ids: ${JSON.stringify(path)}`,
      );
    return path;
  }

  /** Adds rows: loaded (`by` null), or made by the row `by` (see TableDef), their paths then
   * relative to it, so they are nested under it. Their keys, in their order; refused all
   * together where one repeats a key, or is under a row the table hasn't. */
  add(rows: readonly unknown[], by: string | null): string[] {
    const maker = by === null ? null : this.placeOf(by);
    const above = maker === null ? [] : [...maker.path, maker.id];
    const added = new Map<string, { row: unknown; place: Place }>();
    for (const row of rows) {
      const path = [...above, ...this.pathOfData(row)];
      const id = this.idOf(row);
      const key = rowKeyOf(path, id);
      if (this.data.has(key) || added.has(key))
        throw new Error(
          `${this.table.id} has the row ${key} twice${by === null ? "" : ` (made by ${by})`}`,
        );
      const parent = path.length === 0 ? null : rowKeyOf(path.slice(0, -1), path.at(-1));
      added.set(key, { row, place: { path, id, parent } });
    }
    for (const [key, { place }] of added)
      if (place.parent !== null && !this.data.has(place.parent) && !added.has(place.parent))
        throw new Error(`The row ${key} of ${this.table.id} is under no row it has`);
    for (const [key, { row, place }] of added) {
      this.data.set(key, row);
      this.places.set(key, place);
      let siblings = this.under.get(place.parent);
      if (siblings === undefined) this.under.set(place.parent, (siblings = []));
      siblings.push(key);
    }
    return [...added.keys()];
  }

  private placeOf(key: string): Place {
    const place = this.places.get(key);
    if (place === undefined) throw new Error(`Unknown row ${this.table.id}/${key}`);
    return place;
  }

  /** Its rows' keys: those loaded, in their order, then those made, as they were. */
  keys() {
    return this.data.keys();
  }

  /** Its rows' data, in the order of their keys (see `keys`). */
  values() {
    return this.data.values();
  }

  has(key: string) {
    return this.data.has(key);
  }

  /** A row's data. */
  get(key: string): unknown {
    return this.data.get(key);
  }

  /** The row a row is nested under; null at the top. */
  parentOf(key: string): string | null {
    return this.placeOf(key).parent;
  }

  /** The rows nested under a row (null: those at the top), in their order. */
  childrenOf(key: string | null): readonly string[] {
    return this.under.get(key) ?? NONE;
  }

  /** The ids of the rows above a row, the top first (see the "path" kind). */
  pathOf(key: string): unknown[] {
    return this.placeOf(key).path;
  }

  /** The rows above a row, the nearest first. */
  ancestorsOf(key: string): string[] {
    const above: string[] = [];
    for (let up = this.parentOf(key); up !== null; up = this.parentOf(up)) above.push(up);
    return above;
  }

  /** Every row under a row, each before those under it. */
  below(key: string): string[] {
    return this.childrenOf(key).flatMap((child) => [child, ...this.below(child)]);
  }

  /** The rows related to a row (see Relation), in their order. */
  related(key: string, relation: Relation): readonly string[] {
    switch (relation) {
      case "parent": {
        const parent = this.parentOf(key);
        return parent === null ? NONE : [parent];
      }
      case "children":
        return this.childrenOf(key);
      case "descendants":
        return this.below(key);
      case "ancestors":
        return this.ancestorsOf(key);
    }
  }
}

const placed = new WeakMap<TableSpec<AnyRow>, WeakMap<readonly unknown[], RowTree>>();

/** A table's rows, from what it loaded (see RowsLoader.each), in their tree: made once of each
 * load. Throws where they can't be placed (e.g. two siblings with the same id). */
export const treeOf = (table: TableSpec<AnyRow>, loaded: readonly unknown[]): RowTree => {
  let ofTable = placed.get(table);
  if (ofTable === undefined) placed.set(table, (ofTable = new WeakMap()));
  let tree = ofTable.get(loaded);
  if (tree === undefined) {
    tree = new RowTree(
      table,
      loaded.flatMap((one) => table.rows.each(one)),
    );
    ofTable.set(loaded, tree);
  }
  return tree;
};

/** Each table's rows, from what it loaded (by table), in their tree (see treeOf): the page and
 * its workers build them alike. */
export const treesOf = (
  tables: readonly TableSpec<AnyRow>[],
  loaded: Record<string, unknown[]>,
): Map<string, RowTree> =>
  new Map(
    tables.map((table) => {
      const of = loaded[table.id];
      if (of === undefined) throw new Error(`No rows loaded for table ${table.id}`);
      return [table.id, treeOf(table, of)];
    }),
  );
