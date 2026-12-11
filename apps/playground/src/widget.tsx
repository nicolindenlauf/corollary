/**
 * A widget as the playground draws it: a card of its entries one below the other, under the
 * groups they are in, each by its title (its formula on hover), its value or its editor, and its
 * tools; told whether it is in view, which calculates it first.
 */
import {
  HIDDEN,
  START,
  type EntryState,
  type GroupRun,
  type WidgetHandle,
  type WidgetState,
} from "@nico.lindenlauf/corollary";
import {
  flexRender,
  useHandle,
  useInView,
  useLinkScrollArea,
  useLinkTarget,
} from "@nico.lindenlauf/corollary/react";
import { Fragment } from "react";
import { formulaText, toldClass } from "./shown.ts";
import { AverageControl, HiddenSlots, Value } from "./slots.tsx";

/** The groups starting at each entry, the outermost first (see WidgetState.groups). */
const headingsOf = (levels: GroupRun[][]) => {
  const headings = new Map<string, string[]>();
  for (const level of levels)
    for (const { group, slots } of level)
      if (group !== null)
        headings.set(slots[0], [...(headings.get(slots[0]) ?? []), group.meta.title]);
  return headings;
};

export const WidgetView = ({ widget }: { widget: WidgetHandle }) => {
  const state = useHandle(widget);
  const inView = useInView<HTMLElement>(widget);
  const header = useLinkTarget({ in: "widget", item: state.id });
  const scrolls = useLinkScrollArea();
  const shown = state.entries.filter(({ id }) => !state.leftOut.includes(id));
  const headings = headingsOf(state.groups);
  return (
    <section ref={inView} className="item widget" aria-label={state.def.meta.title}>
      <header {...header.props} className={toldClass(header, header.kept)} onClick={header.keep}>
        <h2>{state.def.meta.title}</h2>
        <label onClick={(event) => event.stopPropagation()}>
          <input
            type="checkbox"
            checked={state.links}
            onChange={(event) => widget.showLinks(event.target.checked)}
          />
          arrows
        </label>
      </header>
      {state.def.comment !== undefined && state.templates.comment !== null && (
        <p className="comment">{flexRender(state.templates.comment, state.def.comment)}</p>
      )}
      <div className="entries" {...scrolls}>
        {shown.map((entry) => (
          <Fragment key={entry.id}>
            {headings.get(entry.id)?.map((title) => (
              <h3 key={title}>{title}</h3>
            ))}
            <Entry widget={widget} state={state} entry={entry} />
          </Fragment>
        ))}
      </div>
      <HiddenSlots
        hidden={state.hidden}
        targetOf={(entry) => ({ in: "widget", item: state.id, entry })}
        show={widget.resetPosition}
      />
    </section>
  );
};

const Entry = ({
  widget,
  state,
  entry,
}: {
  widget: WidgetHandle;
  state: WidgetState;
  entry: EntryState;
}) => {
  const link = useLinkTarget({ in: "widget", item: state.id, entry: entry.id });
  const { def, editor, templates } = entry;
  const place = state.entries.indexOf(entry);
  return (
    <div {...link.props} className={`entry ${toldClass(link, link.kept)}`}>
      <span className="title" title={formulaText(entry.formula)}>
        {def.meta.title}
      </span>
      <span className="content">
        {editor !== null && templates.editor !== null ? (
          flexRender(templates.editor, editor)
        ) : (
          <Value
            cell={widget.cell(entry.id)}
            templates={templates}
            history={{ widget: state.id, entry: entry.id }}
          />
        )}
      </span>
      <span className="tools">
        <AverageControl
          slot={entry}
          average={(window) => widget.average(entry.id, window)}
          use={(on) => widget.useAverageInCalculations(entry.id, on)}
        />
        <button type="button" title="Keep its arrows shown" onClick={link.keep}>
          {link.kept ? "◉" : "○"}
        </button>
        {place > 0 && (
          <button
            type="button"
            title="Move it up"
            onClick={() => widget.move([entry.id], place > 1 ? state.entries[place - 2].id : START)}
          >
            ▲
          </button>
        )}
        <button type="button" title="Hide it" onClick={() => widget.move([entry.id], HIDDEN)}>
          ✕
        </button>
      </span>
    </div>
  );
};
