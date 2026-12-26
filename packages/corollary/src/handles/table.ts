/**
 * A table's handle (see handle.ts): its columns and rows as the viewer's settings arrange,
 * sort, filter, nest and pin them, and what the viewer does to them. Which rows are drawn it
 * works out itself, of its rows' tree (see RowTree): each row by its own values against the
 * filters (a pinned one passing), with the rows above and under one passing them for context
 * (see drawnRows), those showing nothing left out while auto-hiding (a folder row with
 * one row under it drawn as one with it). TanStack Table works out the rest, inside: the order,
 * visibility, pinning and widths of its columns, the sorting (by several columns, shift held)
 * and expanding of the rows drawn, each as the settings hold them (see TableSettings), each
 * change asked of the sockets (see sockets.ts). Of siblings, those holding a row pinned are
 * listed first.
 *
 * It follows the sheet calculating now (see item.ts's `attach`): its rows are worked out again
 * as the values they are worked out from arrive, not as any value does (see columnTopic); until
 * then, of what these were last (see `standing`).
 */
import type {
  AnyRow,
  CellHandle,
  ColumnDef,
  ColumnInput,
  ColumnState,
  EditorState,
  FilterState,
  FilterValue,
  Formula,
  ItemLoads,
  RowState,
  SettingsSource,
  SlotTemplates,
  SortKey,
  TableHandle,
  TableSettings,
  TableState,
  ValueWidth,
} from "../api.ts";
import {
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  constructTable,
  createExpandedRowModel,
  createSortedRowModel,
  type ExpandedState,
  functionalUpdate,
  type Row,
  rowExpandingFeature,
  rowSortingFeature,
  type SortingState,
  type Table,
  tableFeatures,
  type Updater,
} from "@tanstack/table-core";
import { table_setOptions } from "@tanstack/table-core/static-functions";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";
import { compareKeys, isActive, resetPart } from "../engine/filters.ts";
import type { SheetGraph } from "../engine/graph.ts";
import { columnKey } from "../engine/keys.ts";
import { pathKeys } from "../engine/tree.ts";
import type { LastValues } from "./last.ts";
import type { ItemTemplatesOf } from "./templates.ts";
import { averageState, editorState, inputTakes } from "./value.ts";
import { slotInput } from "../engine/reads.ts";
import { kindOf } from "../engine/kinds.ts";
import { slotOrder } from "../engine/settings.ts";

import { columnTopic, type Sheet, type Topic } from "../compute/sheet.ts";
import type { Sockets } from "../data/sockets.ts";
import { sameJson } from "./handle.ts";
import {
  arrangedGroups,
  arrangedOf,
  Decided,
  ItemHandleImpl,
  markedOf,
  NO_GROUPS,
  NONE,
  sameList,
  sameLoads,
} from "./item.ts";
import {
  anyFacetValues,
  emptyColumns,
  emptyRows,
  facetValues,
  fieldChoices,
  optionsOf,
  optionValue,
  rowMatches,
  rowSortKey,
  type Standing,
} from "./rows.ts";
import type { TableSpec } from "../engine/spec.ts";

/** What a column's filter offers (see FilterState). */
type Offered = Pick<FilterState, "options" | "range" | "fields" | "optionValue">;

/** A row drawn, as TanStack Table holds it: its key, the rows drawn under it, whether it keeps
 * its place among its siblings when sorted (see TableDef.keepChildOrder), the rows its label
 * names before its own (see RowState.path), the row it is sorted as (its own; of rows drawn as
 * one, the top one's), and whether it holds a row pinned (it, or one drawn under it: listed
 * before its siblings, see TableSettings.pinned). */
type TableRow = {
  key: string;
  rows: TableRow[];
  keepsPlace: boolean;
  path: string[];
  sortedAs: string;
  holdsPin: boolean;
};

/** A column's filter, as set: the column, and what it lets through. */
type ActiveFilter = { column: ColumnDef; filter: FilterValue };

/** The rows a table draws (see TableHandleImpl.drawnRows): those handed to TanStack Table (in
 * their tree, or each on its own), those with rows drawn under them, every row drawn open or
 * closed (what auto-hiding judges columns on), those shown for context only (by where they
 * are, see RowState.context), and the count (see TableState.count). */
type Drawn = {
  rows: TableRow[];
  parents: string[];
  all: string[];
  context: ReadonlyMap<string, "above" | "below">;
  count: { listed: number; total: number };
};

/** What a sheet table does with its columns and rows. */
const features = tableFeatures({
  coreReactivityFeature: storeReactivityBindings(),
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  rowExpandingFeature,
  expandedRowModel: createExpandedRowModel(),
});

type Features = typeof features;
type TanStackRow = Row<Features, TableRow>;

const NO_COLUMNS: ColumnDef[] = [];

/** What a table's values are listened to for, each worked out again when one of theirs
 * arrives: its rows (its rows column's, and those of the columns sorted and filtered by), the
 * rows showing nothing (see emptyRows), and the columns showing nothing (see emptyColumns). */
type Listened = "rows" | "emptyRows" | "emptyColumns";

/** What a table's state is made of (see TableHandleImpl.publish). */
type Published = {
  arranged: { shown: string[]; hidden: string[] };
  leftOut: string[];
  rows: TanStackRow[];
  pinned: readonly string[];
  drawn: Drawn;
  loads: ItemLoads;
};

/** What a table starts from where its sheet replaces another (see SheetStart): what auto-hiding
 * decided last of its columns and its rows (see Decided), and the rows closed while filtering
 * (see TableHandleImpl.closed). */
export type TableStart = {
  columns: Decided;
  rows: Decided;
  closed: { filters: string; rows: string[] };
};

/** What of a column's state changes while its sheet is open (see SlotState): its filter's
 * column is its own, the same. */
const changing = ({
  width,
  sort,
  filter: { def: _def, ...filter },
  average,
  input,
}: ColumnState) => [width, sort, filter, average, input?.entered];

export class TableHandleImpl
  extends ItemHandleImpl<TableState, "rows", ReturnType<Sockets["table"]>>
  implements TableHandle
{
  private readonly def: TableSpec<AnyRow>;
  private readonly original: string[];
  private readonly byId: Map<string, ColumnDef>;
  /** Each column's formula as its header shows it, and its templates, by id (see SlotState). */
  private readonly formulas: Map<string, Formula>;
  private readonly templates: Map<string, SlotTemplates>;
  private readonly tanstack: Table<Features, TableRow>;
  /** Its columns as TanStack's. */
  private readonly columnDefs: unknown[];
  private state: TableState;

  // What it listens to and has heard (see Listened).
  private readonly listened = new Map<Listened, { key: string; stop: () => void }>();
  /** How many times its rows' values were heard (see Listened): its rows are worked out again
   * each time. */
  private rowsVersion = 0;
  private stopResizing: (() => void) | null = null;

  // What it worked out last, kept while what it is worked out from stays the same.
  /** The columns a row showing nothing shows nothing in (see emptyRows): all but its name, its
   * id and its path. */
  private readonly rowColumns: ColumnDef[];
  /** The rows auto-hiding left out last (see Decided), how often that changed, and how far the
   * rows whose values arrived have been told of (see Sheet.arrivedRows). */
  private readonly rowsDecided: Decided;
  private rowsDecidedVersion = 0;
  private rowsDecidedFrom = 0;
  /** Whether each row passes the filters (see `matches`), of the sheet followed and these
   * filters (by their key), and how far the rows whose values arrived have been told of: a
   * row's worked out again once its values arrive (see Sheet.arrivedRows). */
  private matched: { filters: string; from: number; rows: Map<string, boolean> } | null = null;
  private data: { key: string; drawn: Drawn } | null = null;
  private listed: { from: unknown[]; rows: TanStackRow[] } | null = null;
  private rowStates = new Map<string, RowState>();
  /** The rows on screen, as last told (see `showing`). */
  private shown: { first: number; last: number } | null = null;
  /** What its state was last made of (see `publish`). */
  private published: Published | null = null;
  /** The columns showing nothing in any row listed (see emptyColumns), as last told, and as
   * auto-hiding decided them last (see Decided). */
  private empty: string[] = NONE;
  private readonly columnsDecided: Decided;
  /** The rows closed while filtering (closed for these filters only: a change of filters opens
   * every row again). */
  private closed: TableStart["closed"];
  /** The rows expanded now, and the rows that have rows drawn under them (while nested). */
  private expanded: Record<string, boolean> = {};
  private parents: string[] = NONE;
  private filtering = false;
  private startOpen = false;

  private readonly id: string;
  private readonly graph: SheetGraph;
  private readonly width: ValueWidth;

  constructor(
    id: string,
    graph: SheetGraph,
    source: SettingsSource,
    sockets: ReturnType<Sockets["table"]>,
    last: LastValues,
    width: ValueWidth,
    templates: ItemTemplatesOf,
    loads: ItemLoads,
    from: TableStart | null,
  ) {
    super(source, sockets, last, (column) => ({ table: id, column }));
    this.id = id;
    this.templates = templates.slots;
    this.graph = graph;
    this.width = width;
    this.def = graph.tableSpec(id);
    this.original = slotOrder(this.def);
    this.byId = new Map(this.def.columns.map((column) => [column.id, column]));
    this.columnsDecided = from?.columns ?? new Decided();
    this.rowsDecided = from?.rows ?? new Decided();
    this.closed = from?.closed ?? { filters: "[]", rows: NONE };
    const path = graph.pathColumnOf(id);
    this.rowColumns = this.def.columns.filter(
      (column) => column.id !== this.def.labels && column.id !== this.def.ids && column !== path,
    );
    this.formulas = new Map(
      this.def.columns.map((column) => [
        column.id,
        graph.formulaOf({ table: id, column: column.id }),
      ]),
    );
    this.columnDefs = this.def.columns.map((column) => ({
      id: column.id,
      // What it sorts by (see rowSortKey): of rows drawn as one, the top one's.
      accessorFn: (row: TableRow): SortKey | undefined =>
        rowSortKey(this.standing, row.sortedAs, column) ?? undefined,
      // Rows keeping their place (see TableRow) keep their order among each other.
      sortFn: (a: TanStackRow, b: TanStackRow, id: string) =>
        a.original.keepsPlace && b.original.keepsPlace
          ? 0
          : compareKeys(a.getValue<SortKey>(id), b.getValue<SortKey>(id), false),
      // Rows without a value last, whichever way it is sorted.
      sortUndefined: "last" as const,
      size: this.width(column).start,
      minSize: this.width(column).min,
    }));
    this.tanstack = constructTable({
      features,
      data: [],
      columns: [],
      getRowId: (row: TableRow) => row.key,
      getSubRows: (row: TableRow) => row.rows,
      onSortingChange: (updater: Updater<SortingState>) =>
        this.sockets.sort(functionalUpdate(updater, this.sortingOf(this.settings().sort))),
      onExpandedChange: (updater: Updater<ExpandedState>) => this.setExpanded(updater),
      // Each column whose width changed (one, resized or reset), asked for.
      onColumnSizingChange: (updater) => {
        const sizes = this.sizes();
        const next = functionalUpdate(updater, sizes);
        for (const id of this.original)
          if ((next[id] ?? null) !== (sizes[id] ?? null)) this.sockets.resize(id, next[id] ?? null);
      },
      // A column is resized once let go (rows aren't drawn anew while it is dragged).
      columnResizeMode: "onEnd",
      // Sorted by a column: ascending, descending, then not; by more with shift held, each
      // after the ones before.
      enableMultiSort: true,
      sortDescFirst: false,
      autoResetExpanded: false,
    });
    this.state = {
      id,
      def: this.def,
      templates: templates.item,
      ...loads,
      links: source.get().tables[id].links,
      columns: [],
      hidden: [],
      leftOut: NONE,
      groups: [],
      hiddenGroups: [],
      count: { listed: 0, total: 0 },
      rows: [],
    };
  }

  readonly get = () => this.state;

  /** What the same table of a sheet replacing its own starts from. */
  handOver(): TableStart {
    return {
      columns: this.columnsDecided.of(() => true),
      rows: this.rowsDecided.of((row) => this.has(row)),
      closed: this.closed,
    };
  }

  /** Whether it may have a row: any, as long as not all of its rows are known. */
  has(row: string): boolean {
    const { sheet, id } = this;
    return sheet === null || !sheet.rowsKnown(id) || sheet.tree(id).has(row);
  }

  readonly cell = (row: string, column: string): CellHandle => {
    const def = this.byId.get(column);
    if (def === undefined) throw new Error(`Unknown column ${this.id}.${column}`);
    return this.cellAt(row, def);
  };

  // ---------------------------------------------------------------------- following a sheet

  /** Follows a new sheet: its rows and columns worked out anew of it, and told what is on
   * screen. */
  protected follow() {
    this.data = null;
    this.rowsDecidedFrom = 0;
    this.matched = null;
    for (const { stop } of this.listened.values()) stop();
    this.listened.clear();
    if (this.stopResizing === null) {
      // Only its widths change while a column is dragged.
      const subscription = this.tanstack.atoms.columnResizing.subscribe(() => {
        if (this.published !== null) this.publish(this.published);
      });
      this.stopResizing = () => subscription.unsubscribe();
    }
    this.refresh();
    // A new sheet is told what is on screen too.
    this.tellShowing();
  }

  protected unfollow() {
    for (const { stop } of this.listened.values()) stop();
    this.listened.clear();
    this.stopResizing?.();
    this.stopResizing = null;
  }

  /** Listens to the values of `columns` for `what` (see Listened): heard, it is worked out
   * again. */
  private listen(what: Listened, columns: string[]) {
    const sheet = this.sheet;
    if (sheet === null) return;
    const ids = [...new Set(columns)];
    const key = JSON.stringify(ids);
    const known = this.listened.get(what);
    if (known?.key === key) return;
    known?.stop();
    const topics: Topic[] = ids.map((id) => columnTopic(this.id, id));
    const stop = sheet.subscribeTo(topics, () => {
      if (what === "rows") this.rowsVersion += 1;
      this.schedule();
    });
    this.listened.set(what, { key, stop });
  }

  private settings() {
    return this.source.get().tables[this.id];
  }

  /** Its columns' filters (hidden ones' too) filtering anything, as set now. */
  private activeFilters(): ActiveFilter[] {
    const { columns } = this.settings();
    return this.def.columns.flatMap((column) => {
      const filter = columns[column.id].filter ?? undefined;
      return isActive(filter) ? [{ column, filter: filter as FilterValue }] : [];
    });
  }

  /** The widths the viewer resized columns to, by id. */
  private sizes(): Record<string, number> {
    const { columns } = this.settings();
    return Object.fromEntries(
      this.original.flatMap((id) => {
        const width = columns[id].width;
        return width === null ? [] : [[id, width]];
      }),
    );
  }

  // ---------------------------------------------------------------------- working it out

  /** The sort its rows are sorted by: the settings', else its own column, ascending (see
   * TableDef.sortedBy): never none. */
  private sortingOf(sort: TableSettings["sort"]): SortingState {
    return sort.length > 0 ? sort : [{ id: this.def.sortedBy ?? this.def.labels, desc: false }];
  }

  /** Works its state out again; tells what changed. */
  protected refresh() {
    const sheet = this.sheet;
    if (sheet === null) return;
    const all = this.source.get();
    const { autoHide } = all;
    const settings = all.tables[this.id];
    const { labels } = this.def;
    const arranged = arrangedOf(this.original, this.def.labels, settings.columns);
    // What auto-hiding leaves out (see SheetSettings.autoHide): the columns the page marks, and
    // those showing nothing in every row listed (`empty`, worked out of the rows below: they
    // don't depend on which columns show). Hidden and left-out columns still filter.
    const marked = markedOf(this.def.columns, autoHide);
    const sorting = this.sortingOf(settings.sort);
    const pinnedRows = settings.pinned;

    // The filters, as their inputs show them (the sheet follows them in the background): the
    // columns' (hidden ones' too) filtering anything.
    const active = this.activeFilters();
    this.filtering = active.length > 0;

    // The columns auto-hiding may leave out as showing nothing in every row listed: the name,
    // and a column filtered or sorted by, always stay. (Telling takes each column's value of
    // every row listed, which the sheet calculates anyway.)
    const hideable = autoHide
      ? arranged.shown.flatMap((id) => {
          const column = this.byId.get(id);
          return column &&
            id !== labels &&
            !marked.includes(id) &&
            !sorting.some((sort) => sort.id === id) &&
            !active.some((filter) => filter.column === column)
            ? [column]
            : [];
        })
      : NO_COLUMNS;
    // What its rows are worked out from (see Listened): the rows its rows column makes, and
    // the columns sorted and filtered by.
    const making = this.graph.rowsColumnOf(this.id);
    this.listen("rows", [
      ...(making === null ? [] : [making.id]),
      ...sorting.map((sort) => sort.id),
      ...active.map(({ column }) => column.id),
    ]);

    // The rows auto-hiding leaves out (see emptyRows, Decided): those showing nothing in any
    // column but their name, their id and their path; not one pinned, nor one with a row under
    // it that is shown (see drawnRows). Told again of the rows whose values arrived.
    const rowColumns = autoHide ? this.rowColumns : NO_COLUMNS;
    this.listen(
      "emptyRows",
      rowColumns.map((column) => column.id),
    );
    if (!autoHide) {
      if (this.rowsDecided.clear()) this.rowsDecidedVersion += 1;
      this.rowsDecidedFrom = 0;
    } else {
      const arrived = sheet.arrivedRows(this.id, this.rowsDecidedFrom);
      this.rowsDecidedFrom = arrived.next;
      if (this.rowsDecided.decide(emptyRows(sheet, this.id, rowColumns, arrived.rows)))
        this.rowsDecidedVersion += 1;
    }

    // Its rows nested, each sorted among its siblings; sorted by a column listing them on their
    // own (see ColumnDef.sortsFlat), every row on its own, all sorted together.
    const flat = sorting.some((sort) => this.byId.get(sort.id)?.sortsFlat === true);
    const filterKey = JSON.stringify(active.map(({ column, filter }) => [column.id, filter]));
    if (this.matched?.filters !== filterKey)
      this.matched = {
        filters: filterKey,
        from: sheet.arrivedRows(this.id, 0).next,
        rows: new Map(),
      };
    else {
      const arrived = sheet.arrivedRows(this.id, this.matched.from);
      this.matched.from = arrived.next;
      for (const row of arrived.rows) this.matched.rows.delete(row);
    }
    const dataKey = JSON.stringify([
      this.rowsVersion,
      flat,
      this.rowsDecidedVersion,
      pinnedRows,
      filterKey,
    ]);
    if (this.data?.key !== dataKey)
      this.data = { key: dataKey, drawn: this.drawnRows(sheet, active, flat, pinnedRows) };
    const { drawn } = this.data;
    this.parents = drawn.parents;

    // Rows toggled away from how they start (see TableDef.expanded). While filtering every row
    // starts open, and those closed since are closed for these filters only.
    if (this.closed.filters !== filterKey) this.closed = { filters: filterKey, rows: NONE };
    this.startOpen = this.filtering || this.def.expanded;
    const flipped = this.filtering ? this.closed.rows : settings.toggled;
    this.expanded = Object.fromEntries(
      this.parents
        .filter((key) => this.startOpen !== flipped.includes(key))
        .map((key) => [key, true]),
    );

    const setOptions = (empty: string[]) =>
      table_setOptions(this.tanstack, (prev) => ({
        ...prev,
        data: drawn.rows,
        columns: this.columnDefs as typeof prev.columns,
        state: {
          columnOrder: arranged.shown,
          columnPinning: { start: [labels], end: NONE },
          columnVisibility: Object.fromEntries(
            [...arranged.hidden, ...marked, ...empty].map((id) => [id, false]),
          ),
          columnSizing: this.sizes(),
          sorting,
          expanded: this.expanded,
        },
      }));
    setOptions(this.empty);

    // The rows listed, as they are open and sorted: of siblings, those holding a row pinned
    // first (see TableRow), each group in its order. (TanStack's own pinning moves rows one by
    // one, out of their place.)
    const listed = this.tanstack.getRowModel().rows;
    const sorted = this.tanstack.getSortedRowModel();
    const from = [listed, sorted, pinnedRows.join("\n")];
    if (this.listed === null || this.listed.from.some((part, i) => part !== from[i])) {
      let rows = listed;
      if (pinnedRows.length > 0) {
        const pinsFirst = (siblings: TanStackRow[]) => [
          ...siblings.filter((row) => row.original.holdsPin),
          ...siblings.filter((row) => !row.original.holdsPin),
        ];
        const under = (row: TanStackRow): TanStackRow[] => [
          row,
          ...(row.getIsExpanded() ? pinsFirst(row.subRows).flatMap(under) : []),
        ];
        rows = pinsFirst(sorted.rows).flatMap(under);
      }
      this.listed = { from, rows };
    }
    const rows = this.listed.rows;

    // While auto-hiding is on, the columns it may leave out showing nothing but "—" in every
    // row drawn (those shown for context too, open or closed) are left out: told again as their
    // values arrive. With it off, their values aren't even looked at.
    this.listen(
      "emptyColumns",
      hideable.map((column) => column.id),
    );
    if (!autoHide) this.columnsDecided.clear();
    else this.columnsDecided.decide(emptyColumns(sheet, this.id, hideable, drawn.all));
    const empty = hideable.flatMap((column) =>
      this.columnsDecided.has(column.id) ? [column.id] : [],
    );
    if (!sameList(empty, this.empty)) {
      this.empty = empty.length === 0 ? NONE : empty;
      // Which columns show doesn't change the rows.
      setOptions(this.empty);
    }

    this.publish({
      arranged,
      leftOut: [...marked, ...this.empty].filter((id) => arranged.shown.includes(id)),
      rows,
      pinned: pinnedRows,
      drawn,
      loads: sheet.loadsOf({ table: this.id }),
    });
  }

  /** The rows it draws (see Drawn), of its rows' tree (see Sheet.tree): a row shows where it
   * passes every filter by its own values (a pinned one always), and, for context only, where a
   * row above it does (`below` it), or else a row under it does (`above` it, see
   * RowState.context). While auto-hiding, one showing nothing (see emptyRows) is left out, but
   * where it is pinned, or (in the tree) has rows drawn under it: one of those with a single one
   * is drawn as one with it (see RowState.path). In the tree, each row's rows are under it;
   * `flat`, every row is on its own, labelled with the rows above it. */
  private drawnRows(
    sheet: Sheet,
    active: ActiveFilter[],
    flat: boolean,
    pinned: readonly string[],
  ): Drawn {
    const tree = sheet.tree(this.id);
    const pins = new Set(pinned);
    const keys = sheet.rowKeys(this.id);
    const passing = new Set(
      active.length === 0 ? keys : keys.filter((key) => pins.has(key) || this.matches(key, active)),
    );
    const context = new Map<string, "above" | "below">();
    if (active.length > 0) {
      // The rows under one passing.
      const under = (key: string, below: boolean) => {
        if (below && !passing.has(key)) context.set(key, "below");
        for (const child of tree.childrenOf(key)) under(child, below || passing.has(key));
      };
      for (const top of tree.childrenOf(null)) under(top, false);
      // The rows above one passing, but under none (those of one shown already are too).
      for (const key of passing)
        for (const above of tree.ancestorsOf(key)) {
          if (passing.has(above) || context.has(above)) break;
          context.set(above, "above");
        }
    }
    const shown = (key: string) => passing.has(key) || context.has(key);
    const leftOut = (key: string) => this.rowsDecided.has(key) && !pins.has(key);
    const parents: string[] = [];
    let rows: TableRow[];
    if (flat)
      rows = keys
        .filter((key) => shown(key) && !leftOut(key))
        .map((key) => ({
          key,
          rows: [],
          keepsPlace: false,
          path: tree.ancestorsOf(key).reverse(),
          sortedAs: key,
          holdsPin: pins.has(key),
        }));
    else {
      const { keepChildOrder } = this.def;
      const drawn = (key: string, keepsPlace: boolean): TableRow[] => {
        if (!shown(key)) return [];
        const keep = keepChildOrder?.(tree.get(key)) ?? false;
        const under = tree.childrenOf(key).flatMap((child) => drawn(child, keep));
        if (leftOut(key) && under.length === 0) return [];
        // Showing nothing but its label, with one row drawn under it: drawn as one with it,
        // where it is sorted, toggled as that one.
        if (leftOut(key) && under.length === 1) {
          const [only] = under;
          return [{ ...only, keepsPlace, path: [key, ...only.path], sortedAs: key }];
        }
        if (under.length > 0) parents.push(key);
        return [
          {
            key,
            rows: under,
            keepsPlace,
            path: [],
            sortedAs: key,
            holdsPin: pins.has(key) || under.some((row) => row.holdsPin),
          },
        ];
      };
      rows = tree.childrenOf(null).flatMap((key) => drawn(key, false));
    }
    const all: string[] = [];
    const add = (row: TableRow) => {
      all.push(row.key);
      row.rows.forEach(add);
    };
    rows.forEach(add);
    const counted = keys.filter((key) => !leftOut(key));
    return {
      rows,
      parents,
      all,
      context,
      count: {
        listed: counted.filter((key) => passing.has(key)).length,
        total: counted.length,
      },
    };
  }

  /** A column's input, of what is entered into it now (see ColumnInput); none where it reads
   * none. A row's value is entered over what is entered now (see ColumnSettings.input). */
  private columnInput(def: ColumnDef, entered: Record<string, unknown>): ColumnInput | null {
    const input = slotInput(def);
    if (input === null) return null;
    const takes = (value: unknown) => inputTakes(def.kind, input, value);
    const editors = new Map<string, EditorState>();
    return {
      entered,
      takes: (value): value is Record<string, unknown> =>
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        Object.values(value).every(takes),
      enter: (byRow) => this.enter(def.id, byRow),
      editor: (row) => {
        let editor = editors.get(row);
        if (editor === undefined)
          editors.set(
            row,
            (editor = editorState(
              def,
              input,
              row in entered ? entered[row] : input.initial,
              (value) =>
                this.enter(def.id, { ...this.settings().columns[def.id].input, [row]: value }),
              this.cell(row, def.id),
            )),
          );
        return editor;
      },
    };
  }

  /** Makes its state of what was worked out, telling what changed: the same objects where
   * nothing did. */
  private publish(of: Published) {
    this.published = of;
    const previous = this.state;
    const settings = this.settings();
    const resizing = this.tanstack.atoms.columnResizing.get();
    const sorting = this.sortingOf(settings.sort);
    const sortIndex = new Map(sorting.map((sort, index) => [sort.id, index]));
    const columnState = (id: string): ColumnState => {
      const def = this.byId.get(id)!;
      const of = settings.columns[id];
      const index = sortIndex.get(id);
      const made: ColumnState = {
        id,
        def,
        groups: this.def.groupsOf.get(id) ?? NO_GROUPS,
        formula: this.formulas.get(id)!,
        templates: this.templates.get(id)!,
        width: {
          size: this.tanstack.getColumn(id)?.getSize() ?? this.width(def).start,
          min: this.width(def).min,
          resizing: resizing.isResizingColumn === id ? (resizing.deltaOffset ?? 0) : null,
        },
        sort: index === undefined ? null : { desc: sorting[index].desc, index },
        filter: {
          def,
          variant: kindOf(def.kind).filter,
          value: of.filter,
          inCalculations: of.filterInCalculations,
          canUseInCalculations: !this.graph.refusesCalcFilter(this.id, id),
          ...this.offered(def),
          set: (value) => this.filter(id, value !== null && isActive(value) ? value : null),
          useInCalculations: (on) => this.useFilterInCalculations(id, on),
          resetPart: (part) => this.filter(id, resetPart(of.filter ?? undefined, part) ?? null),
        },
        average: averageState(this.graph, columnKey(this.id, id), of),
        input: this.columnInput(def, of.input ?? {}),
      };
      // Its definition and formula stay the same objects; what its filter offers is the same
      // functions (see `offered`): both left out of the comparison.
      const known = [...previous.columns, ...previous.hidden].find((column) => column.id === id);
      return known !== undefined && sameJson(changing(known), changing(made)) ? known : made;
    };
    const columns = of.arranged.shown.map(columnState);
    const hidden = of.arranged.hidden.map(columnState);
    const slotsChanged =
      !sameLoads(of.loads, previous) ||
      settings.links !== previous.links ||
      !sameList(columns, previous.columns) ||
      !sameList(hidden, previous.hidden) ||
      !sameList(of.leftOut, previous.leftOut);

    const pinned = new Set(of.pinned);
    const rowStates = new Map<string, RowState>();
    const rows = of.rows.map((row) => {
      const made: RowState = {
        key: row.id,
        depth: row.depth,
        children: row.subRows.length,
        expanded: row.getIsExpanded(),
        pinned: pinned.has(row.id),
        context: of.drawn.context.get(row.id) ?? null,
        path: row.original.path,
      };
      const known = this.rowStates.get(row.id);
      const state = known !== undefined && sameJson(known, made) ? known : made;
      rowStates.set(row.id, state);
      return state;
    });
    this.rowStates = rowStates;
    const { count } = of.drawn;
    const rowsChanged = !sameList(rows, previous.rows) || !sameJson(count, previous.count);
    if (!slotsChanged && !rowsChanged) return;
    this.state = {
      ...previous,
      ...(slotsChanged
        ? {
            ...of.loads,
            links: settings.links,
            columns,
            hidden,
            leftOut: of.leftOut,
            ...arrangedGroups(of.arranged, of.leftOut, this.def.groupsOf),
          }
        : {}),
      ...(rowsChanged ? { rows, count } : {}),
    };
    if (rowsChanged) this.tellShowing();
    if (slotsChanged) this.events.emit("slots");
    if (rowsChanged) this.events.emit("rows");
  }

  /** What each column's filter offers (see FilterState), by id: worked out when asked, of the
   * sheet and rows as they are then. */
  private readonly offers = new Map<string, Offered>();

  /** See Standing. */
  private readonly standing: Standing = (key, column) =>
    this.owner.last.standing(this.sheet, { table: this.id, column: column.id }, key);

  /** Whether a row passes the filters by its own values (see `matched`): one never calculated yet
   * passes them until it is (see rowMatches). */
  private matches(key: string, filters: ActiveFilter[]) {
    const known = this.matched!.rows;
    let found = known.get(key);
    if (found === undefined) {
      found = this.passes(key, filters);
      known.set(key, found);
    }
    return found;
  }

  private passes(key: string, filters: ActiveFilter[]) {
    return filters.every(({ column, filter }) => rowMatches(this.standing, key, column, filter));
  }

  private offered(column: ColumnDef): Offered {
    const known = this.offers.get(column.id);
    if (known !== undefined) return known;
    const id = column.id;
    // Of the rows passing the other filters (see `passes`).
    const values = () => {
      const sheet = this.sheet;
      if (sheet === null) return [];
      const others = this.activeFilters().filter((other) => other.column.id !== id);
      const pins = new Set(this.settings().pinned);
      return sheet
        .rowKeys(this.id)
        .filter((key) => pins.has(key) || this.passes(key, others))
        .flatMap((key) => facetValues(this.standing, key, column));
    };
    const made: Offered = {
      // Every row's (see anyFacetValues), those the other filters leave none of disabled: the
      // list shows how far they narrow it.
      options: () => {
        const sheet = this.sheet;
        if (sheet === null) return [];
        const left = new Set(
          values().flatMap((facet) => (typeof facet === "object" ? [facet.value] : [])),
        );
        const all = sheet
          .rowKeys(this.id)
          .flatMap((key) => anyFacetValues(this.standing, key, sheet.row(this.id, key), column));
        // A path's by the labels of the rows it names (see TableDef.labels), as its cell reads.
        const labels = this.byId.get(this.def.labels)!;
        const pathOrder = (path: unknown) =>
          pathKeys(path as unknown[])
            .map((key) => String(rowSortKey(this.standing, key, labels) ?? ""))
            .join(" / ");
        return optionsOf(column, all, column.kind === "path" ? pathOrder : undefined).map(
          (option) => (left.has(option.value) ? option : { ...option, disabled: true }),
        );
      },
      range: () => {
        const numbers = values().filter((value): value is number => typeof value === "number");
        // Of a long table, too many to spread.
        return numbers.length === 0
          ? undefined
          : numbers.reduce<[number, number]>(
              ([min, max], number) => [Math.min(min, number), Math.max(max, number)],
              [Infinity, -Infinity],
            );
      },
      fields: () =>
        this.sheet === null ? [] : fieldChoices(this.sheet, this.id, this.standing, column),
      optionValue: (field, code) =>
        this.sheet === null
          ? undefined
          : optionValue(this.standing, this.sheet.rowKeys(this.id), column, field, code),
    };
    this.offers.set(id, made);
    return made;
  }

  private setExpanded(updater: Updater<ExpandedState>) {
    const next = functionalUpdate(updater, this.expanded);
    const flips = this.parents.filter(
      (key) => (next === true || next[key] === true) !== this.startOpen,
    );
    if (this.filtering) {
      this.closed = { ...this.closed, rows: flips };
      this.refresh();
    } else this.sockets.toggle(flips);
  }

  // ---------------------------------------------------------------------- sockets

  readonly toggleSort = (column: string, options: { add: boolean }) => {
    const of = this.tanstack.getColumn(column);
    if (of === undefined) throw new Error(`Unknown column ${this.id}.${column}`);
    of.toggleSorting(undefined, options.add);
  };

  readonly clearSort = (column: string) => this.sockets.clearSort(column);

  readonly filter = (column: string, value: FilterValue | null) =>
    this.sockets.filter(column, value);

  readonly useFilterInCalculations = (column: string, on: boolean) =>
    this.sockets.useFilterInCalculations(column, on);

  readonly enter = (column: string, entered: Record<string, unknown>) =>
    this.sockets.enter(column, entered);

  readonly toggleExpanded = (row: string) =>
    this.setExpanded((expanded) => ({
      ...(expanded === true ? {} : expanded),
      [row]: !(expanded === true || expanded[row] === true),
    }));

  readonly pin = (row: string, pinned: boolean) => this.sockets.pin(row, pinned);

  readonly startResize = (column: string, event: MouseEvent | TouchEvent) => {
    const header = this.tanstack.getFlatHeaders().find((of) => of.column.id === column);
    if (header === undefined) throw new Error(`No column ${this.id}.${column} shown to resize`);
    header.getResizeHandler()(event);
  };

  /** See Sheet.showing. */
  readonly showing = (first: number, last: number) => {
    this.shown = { first, last };
    this.tellShowing();
  };

  private tellShowing() {
    if (this.sheet === null || this.shown === null) return;
    this.sheet.showing(
      this.id,
      this.state.rows.map((row) => row.key),
      this.shown.first,
      this.shown.last,
    );
  }

  readonly resetWidth = (column: string) => this.sockets.resize(column, null);
}
