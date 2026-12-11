/**
 * Declaring a sheet (its types in api.ts: SheetDef, TableDef, WidgetDef, SlotDef): a table
 * typed by its rows, and rows of a table's own; and the sheet as the engine holds it (see
 * SheetSpec): its items' slots out of their groups. A slot is what it reads (see reads.ts) and
 * its formula of them (what else it may name: library.ts); the graph (graph.ts) checks how
 * slots read each other, the calculation workers evaluate them (see compute).
 */
import type {
  AnyRow,
  ColumnDef,
  ColumnGroupDef,
  EntryDef,
  EntryGroupDef,
  GroupState,
  RowsLoader,
  SheetDef,
  SlotDef,
  TableDef,
  WidgetDef,
} from "../api.ts";

/** A table's rows of its own (e.g. reference data), each loaded row one of them. */
export const fixedRows = <Row>(rows: Row[]): RowsLoader<Row, Row> => ({
  load: async () => rows,
  each: (row) => [row],
});

/** Keeps a table typed by its row type while it is collected into a sheet. */
export const defineTable = <Row>(table: TableDef<Row>): TableDef<Row> => table;

/** An item's groups (see ColumnGroupDef): each of its slots' in a group, the outermost first. */
export type ItemGroups = ReadonlyMap<string, GroupState[]>;

/** A table as the engine holds it: its columns in their order, out of their groups, and the
 * groups each is in (see ItemGroups). */
export type TableSpec<Row> = Omit<TableDef<Row>, "columns"> & {
  columns: ColumnDef[];
  groupsOf: ItemGroups;
};

/** A widget as the engine holds it (see TableSpec). */
export type WidgetSpec = Omit<WidgetDef, "entries"> & { entries: EntryDef[]; groupsOf: ItemGroups };

/** A sheet as the engine holds it: its items' slots out of their groups (see TableSpec). */
export type SheetSpec = Omit<SheetDef, "tables" | "widgets"> & {
  tables: TableSpec<AnyRow>[];
  widgets: WidgetSpec[];
};

type SlotOrGroup = SlotDef | ColumnGroupDef | EntryGroupDef;

/** Checks the ids of siblings (`of`: who they are) as names, one by one: each unique among
 * them, but free to name something elsewhere too, as a file's name is in its folder (what names
 * a thing is its path and its id, see SheetDef); none holding "." or "/", which join a path to
 * an id (see columnKey, entryKey). */
const siblings = (of: string) => {
  const ids = new Set<string>();
  return (id: string) => {
    if (ids.has(id)) throw new Error(`${of} use the id ${id} twice`);
    if (/[./]/.test(id)) throw new Error(`${of}: the id ${id} holds "." or "/"`);
    ids.add(id);
  };
};

/** A group's slots and groups as declared; none for a slot. */
const inside = (of: SlotOrGroup): SlotOrGroup[] | null =>
  "columns" in of ? of.columns : "entries" in of ? of.entries : null;

/** An item's slots out of their groups (`declared`, its columns or entries), in their order,
 * and the groups each is in (see ItemGroups). A group holding no slot, or an id its item uses
 * twice (a slot's or a group's), is refused. */
const resolved = (item: string, declared: SlotOrGroup[]) => {
  const slots: SlotDef[] = [];
  const groupsOf = new Map<string, GroupState[]>();
  const known = siblings(`${item}'s slots and groups`);
  const walk = (list: SlotOrGroup[], above: GroupState[]): string[] => {
    let place = 0;
    return list.flatMap((of) => {
      known(of.id);
      const within = inside(of);
      if (within === null) {
        slots.push(of as SlotDef);
        if (above.length > 0) groupsOf.set(of.id, above);
        return [of.id];
      }
      const group: GroupState = { id: of.id, meta: of.meta, place: place++, slots: [] };
      group.slots.push(...walk(within, [...above, group]));
      if (group.slots.length === 0) throw new Error(`${item}'s group ${of.id} holds no slot`);
      return group.slots;
    });
  };
  walk(declared, []);
  return { slots, groupsOf };
};

const slotLists = new WeakMap<TableDef<AnyRow> | WidgetDef, SlotDef[]>();

/** An item's slots, those in its groups among them, in their order (see ColumnGroupDef): a
 * table's columns, or a widget's entries. */
export const slotsOf = (item: TableDef<AnyRow> | WidgetDef): SlotDef[] => {
  let slots = slotLists.get(item);
  if (slots === undefined) {
    slots = resolved(item.id, "labels" in item ? item.columns : item.entries).slots;
    slotLists.set(item, slots);
  }
  return slots;
};

const specs = new WeakMap<SheetDef, SheetSpec>();

/** A sheet as the engine holds it (see SheetSpec): made once of each definition. Its ids are
 * checked as names (see `siblings`): its tables', its widgets', each item's slots' and groups'. */
export const specOf = (sheet: SheetDef): SheetSpec => {
  const known = specs.get(sheet);
  if (known !== undefined) return known;
  const table = siblings("The sheet's tables");
  for (const { id } of sheet.tables) table(id);
  const widget = siblings("The sheet's widgets");
  for (const { id } of sheet.widgets) widget(id);
  const spec: SheetSpec = {
    ...sheet,
    tables: sheet.tables.map((table) => {
      const { slots, groupsOf } = resolved(table.id, table.columns);
      return { ...table, columns: slots, groupsOf };
    }),
    widgets: sheet.widgets.map((widget) => {
      const { slots, groupsOf } = resolved(widget.id, widget.entries);
      return { ...widget, entries: slots, groupsOf };
    }),
  };
  specs.set(sheet, spec);
  return spec;
};
