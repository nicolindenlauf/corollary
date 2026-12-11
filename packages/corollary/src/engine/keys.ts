/** A column's key on a page: "table.column". It names the column in the dependency graph
 * (where widgets are named by their id) and its settings (filter, average and whether they
 * are used in calculations). */
export const columnKey = (table: string, column: string) => `${table}.${column}`;

/** Where a cell's value is, as a failure names it (see Failed.origin): "table.column/row". */
export const cellOrigin = (table: string, column: string, rowKey: string) =>
  `${columnKey(table, column)}/${rowKey}`;

/** A widget's entry's key: "widget/entry". It names the entry's reads in the dependency graph,
 * what the viewer entered into it (see SessionData.inputs) and its settings (its average and
 * whether it is used in calculations). */
export const entryKey = (widget: string, entry: string) => `${widget}/${entry}`;

/** A widget's one row (a widget is a table of one row, see WidgetDef): the row key of its
 * entries' values where they are kept with a row's (see protocol.ts's valueId). */
export const ONE_ROW = "";
