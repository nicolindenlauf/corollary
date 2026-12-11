/**
 * A table as the playground draws it: its header (a click keeps its arrows), the groups over its
 * columns, each column's title (a click sorts, shift adding to the sort; its formula on hover),
 * filter, average and tools (move, hide, resize), and its rows near the screen, nested (opened
 * and closed), pinned, those shown for context faded, each value drawn by its template or, where
 * the viewer enters it, by its editor.
 */
import {
  HIDDEN,
  type ColumnState,
  type RowState,
  type TableHandle,
  type TableState,
} from "@nico.lindenlauf/corollary";
import {
  flexRender,
  useHandle,
  useLinkTarget,
  useVirtualRows,
} from "@nico.lindenlauf/corollary/react";
import { formulaText, toldClass } from "./shown.ts";
import { AverageControl, HiddenSlots, Value } from "./slots.tsx";

const VIRTUAL = { estimate: 34, overscan: 10, movedBy: () => null };

export const TableView = ({ table }: { table: TableHandle }) => {
  const state = useHandle(table);
  const { def, templates } = state;
  const header = useLinkTarget({ in: "table", item: state.id });
  const virtual = useVirtualRows(table, VIRTUAL);
  const shown = state.columns.filter(({ id }) => !state.leftOut.includes(id));
  const widths = shown.map(({ width }) => width.size + (width.resizing ?? 0));
  return (
    <section className="item table">
      <header {...header.props} className={toldClass(header, header.kept)} onClick={header.keep}>
        <h2>{def.meta.title}</h2>
        {def.comment !== undefined &&
          templates.comment !== null &&
          flexRender(templates.comment, def.comment)}
        <span className="count">
          {state.count.listed} of {state.count.total} rows
        </span>
        <label onClick={(event) => event.stopPropagation()}>
          <input
            type="checkbox"
            checked={state.links}
            onChange={(event) => table.showLinks(event.target.checked)}
          />
          arrows
        </label>
      </header>
      {state.leftOut.length > 0 && (
        <p className="left-out">
          Auto-hidden:{" "}
          {state.columns
            .filter(({ id }) => state.leftOut.includes(id))
            .map(({ def }) => def.meta.title)
            .join(", ")}
        </p>
      )}
      <HiddenSlots
        hidden={state.hidden}
        targetOf={(column) => ({ in: "table", item: state.id, column })}
        show={table.resetPosition}
      />
      <table style={{ width: widths.reduce((sum, width) => sum + width, 0) }}>
        <colgroup>
          {widths.map((width, index) => (
            <col key={shown[index].id} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          {state.groups.map((level, depth) => (
            <tr key={depth} className="groups">
              {level.map((run, index) => (
                <th key={index} colSpan={run.slots.length}>
                  {run.group?.meta.title}
                </th>
              ))}
            </tr>
          ))}
          <tr>
            {shown.map((column) => (
              <ColumnHead key={column.id} table={table} state={state} column={column} />
            ))}
          </tr>
        </thead>
        <tbody ref={virtual.body}>
          {virtual.before > 0 && <tr style={{ height: virtual.before }} />}
          {virtual.rows.map(({ row, index }) => (
            <tr
              key={row.key}
              ref={virtual.measure}
              data-index={index}
              data-row={row.key}
              className={[row.context && "context", row.pinned && "pinned"]
                .filter(Boolean)
                .join(" ")}
            >
              {shown.map((column, place) => (
                <td key={column.id}>
                  {place === 0 ? (
                    <RowLabel table={table} state={state} row={row} column={column} />
                  ) : (
                    <CellView table={table} row={row} column={column} />
                  )}
                </td>
              ))}
            </tr>
          ))}
          {virtual.after > 0 && <tr style={{ height: virtual.after }} />}
        </tbody>
      </table>
    </section>
  );
};

const ColumnHead = ({
  table,
  state,
  column,
}: {
  table: TableHandle;
  state: TableState;
  column: ColumnState;
}) => {
  const link = useLinkTarget({ in: "table", item: state.id, column: column.id });
  const { def, sort, templates } = column;
  const place = state.columns.indexOf(column);
  const labels = column.id === state.def.labels;
  return (
    <th {...link.props} className={toldClass(link, link.kept)}>
      <div className="title">
        <button
          type="button"
          className="sort"
          title={formulaText(column.formula)}
          onClick={(event) => table.toggleSort(column.id, { add: event.shiftKey })}
        >
          {def.meta.title}
          {sort !== null && (sort.desc ? " ↓" : " ↑")}
          {sort !== null && state.columns.filter((other) => other.sort !== null).length > 1 && (
            <sup>{sort.index + 1}</sup>
          )}
        </button>
        {def.comment !== undefined && templates.comment !== null && (
          <span className="comment">{flexRender(templates.comment, def.comment)}</span>
        )}
      </div>
      <div className="tools">
        <button type="button" title="Keep its arrows shown" onClick={link.keep}>
          {link.kept ? "◉" : "○"}
        </button>
        {!labels && place > 1 && (
          <button
            type="button"
            title="Move it left"
            onClick={() => table.move([column.id], state.columns[place - 2].id)}
          >
            ◀
          </button>
        )}
        {!labels && (
          <button type="button" title="Hide it" onClick={() => table.move([column.id], HIDDEN)}>
            ✕
          </button>
        )}
      </div>
      {templates.filter !== null && flexRender(templates.filter, column.filter)}
      <AverageControl
        slot={column}
        average={(window) => table.average(column.id, window)}
        use={(on) => table.useAverageInCalculations(column.id, on)}
      />
      <span
        className="resizer"
        onMouseDown={(event) => table.startResize(column.id, event.nativeEvent)}
        onDoubleClick={() => table.resetWidth(column.id)}
      />
    </th>
  );
};

/** A row's label: opening and closing the rows under it, pinning it, and the rows drawn as one
 * with it (or above it, listed on its own) named before its own. */
const RowLabel = ({
  table,
  state,
  row,
  column,
}: {
  table: TableHandle;
  state: TableState;
  row: RowState;
  column: ColumnState;
}) => (
  <span className="label" style={{ paddingLeft: row.depth * 16 }}>
    {row.children > 0 ? (
      <button
        type="button"
        aria-label={row.expanded ? "Close" : "Open"}
        onClick={() => table.toggleExpanded(row.key)}
      >
        {row.expanded ? "▾" : "▸"}
      </button>
    ) : (
      <span className="leaf" />
    )}
    <button
      type="button"
      className={row.pinned ? "pin pinned" : "pin"}
      aria-label={row.pinned ? "Unpin" : "Pin"}
      onClick={() => table.pin(row.key, !row.pinned)}
    >
      📌
    </button>
    {row.path.map((above) => (
      <span key={above} className="above">
        <Value
          cell={table.cell(above, column.id)}
          templates={column.templates}
          history={{ table: state.id, row: above, column: column.id }}
        />
        {" / "}
      </span>
    ))}
    <Value
      cell={table.cell(row.key, column.id)}
      templates={column.templates}
      history={{ table: state.id, row: row.key, column: column.id }}
    />
  </span>
);

/** A row's value of a column: its editor where the viewer enters it (a row without rows under
 * it), else its value. */
const CellView = ({
  table,
  row,
  column,
}: {
  table: TableHandle;
  row: RowState;
  column: ColumnState;
}) => {
  const { input, templates } = column;
  if (input !== null && templates.editor !== null && row.children === 0)
    return flexRender(templates.editor, input.editor(row.key));
  return (
    <Value
      cell={table.cell(row.key, column.id)}
      templates={templates}
      history={{ table: table.get().id, row: row.key, column: column.id }}
    />
  );
};
