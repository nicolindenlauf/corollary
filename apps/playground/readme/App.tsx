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
