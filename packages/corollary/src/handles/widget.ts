/**
 * A widget's handle (see handle.ts): its entries, each a cell (see cell.ts), the columns of its
 * one row, arranged as the viewer's settings arrange them (see item.ts), and whether it is in
 * view, which calculates it first. It follows the sheet calculating now (see item.ts's
 * `attach`).
 */
import type {
  CellHandle,
  EditorState,
  EntryDef,
  EntrySettings,
  EntryState,
  ItemLoads,
  SettingsSource,
  WidgetHandle,
  WidgetState,
} from "../api.ts";
import type { Sheet } from "../compute/sheet.ts";
import type { Sockets } from "../data/sockets.ts";
import type { SheetGraph } from "../engine/graph.ts";
import { entryKey, ONE_ROW } from "../engine/keys.ts";
import { slotOrder } from "../engine/settings.ts";
import { slotInput } from "../engine/reads.ts";
import type { WidgetSpec } from "../engine/spec.ts";

import {
  arrangedGroups,
  arrangedOf,
  Decided,
  groupRuns,
  ItemHandleImpl,
  markedOf,
  NO_GROUPS,
  NONE,
  sameList,
  sameLoads,
} from "./item.ts";
import type { LastValues } from "./last.ts";
import type { ItemTemplatesOf } from "./templates.ts";
import { averageState, editorState, showingOf } from "./value.ts";

/** What a widget starts from where its sheet replaces another (see SheetStart): what auto-hiding
 * decided last of its entries (see Decided). */
export type WidgetStart = { decided: Decided };

export class WidgetHandleImpl
  extends ItemHandleImpl<WidgetState, never, ReturnType<Sockets["widget"]>>
  implements WidgetHandle
{
  private readonly id: string;
  private readonly graph: SheetGraph;
  private readonly spec: WidgetSpec;
  private state: WidgetState;
  /** Its entries auto-hiding left out last (see Decided). */
  private readonly decided: Decided;
  /** Its entries' states, by id: the same objects while their settings stay the same (see
   * `entryState`). */
  private readonly byId = new Map<string, EntryState>();
  private readonly original: string[];
  /** Whether it is in view, as last told (see `showing`). */
  private inView = false;
  private stopValues: (() => void) | null = null;

  constructor(
    id: string,
    graph: SheetGraph,
    source: SettingsSource,
    sockets: ReturnType<Sockets["widget"]>,
    last: LastValues,
    templates: ItemTemplatesOf,
    loads: ItemLoads,
    from: WidgetStart | null,
  ) {
    super(source, sockets, last, (entry) => ({ widget: id, entry }));
    this.id = id;
    this.graph = graph;
    this.decided = from?.decided ?? new Decided();
    const spec = graph.widgetSpec(id);
    this.spec = spec;
    this.original = slotOrder(spec);
    const settings = source.get().widgets[id].entries;
    for (const def of spec.entries)
      this.byId.set(def.id, {
        id: def.id,
        def,
        groups: spec.groupsOf.get(def.id) ?? NO_GROUPS,
        formula: graph.formulaOf({ widget: id, entry: def.id }),
        templates: templates.slots.get(def.id)!,
        average: averageState(graph, entryKey(id, def.id), settings[def.id]),
        editor: this.editorOf(def, settings[def.id]),
      });
    this.state = {
      id,
      def: spec,
      templates: templates.item,
      ...loads,
      links: source.get().widgets[id].links,
      entries: this.original.map((entry) => this.byId.get(entry)!),
      hidden: [],
      leftOut: NONE,
      groups: groupRuns(this.original, spec.groupsOf),
      hiddenGroups: [],
    };
  }

  /** An entry's state of its settings now: the one before where its average and what is
   * entered into it are the same. */
  private entryState(entry: string, of: EntrySettings): EntryState {
    const known = this.byId.get(entry)!;
    const average = averageState(this.graph, entryKey(this.id, entry), of);
    if (
      average?.past === known.average?.past &&
      average?.future === known.average?.future &&
      average?.inCalculations === known.average?.inCalculations &&
      JSON.stringify(of.input) === JSON.stringify(known.editor?.entered)
    )
      return known;
    const made = { ...known, average, editor: this.editorOf(known.def, of) };
    this.byId.set(entry, made);
    return made;
  }

  /** An entry's editor state, of what is entered into it now (see EditorState); none where it
   * reads no input. */
  private editorOf(def: EntryDef, of: EntrySettings): EditorState | null {
    const input = slotInput(def);
    return input === null
      ? null
      : editorState(
          def,
          input,
          of.input,
          (entered) => this.enter(def.id, entered),
          this.cellAt(ONE_ROW, def),
        );
  }

  readonly get = () => this.state;

  /** What the same widget of a sheet replacing its own starts from. */
  handOver(): WidgetStart {
    return { decided: this.decided.of(() => true) };
  }

  readonly enter = (entry: string, entered: unknown) => this.sockets.enter(entry, entered);

  readonly cell = (entry: string): CellHandle => {
    const known = this.byId.get(entry);
    if (known === undefined) throw new Error(`Unknown entry ${this.id}.${entry}`);
    return this.cellAt(ONE_ROW, known.def);
  };

  /** Follows a new sheet: told whether it is in view, its entries' values heard (auto-hiding
   * leaves out those showing nothing). */
  protected follow(sheet: Sheet) {
    this.stopValues?.();
    this.stopValues = null;
    sheet.widgetShowing(this.id, this.inView);
    this.refresh();
  }

  /** Listens to its values while auto-hiding (they decide what it leaves out), else not. */
  private listen(sheet: Sheet, on: boolean) {
    if (on === (this.stopValues !== null)) return;
    this.stopValues?.();
    this.stopValues = on
      ? sheet.subscribeTo(
          this.original.map((entry) => sheet.cellTopic({ widget: this.id, entry }, ONE_ROW)),
          () => this.schedule(),
        )
      : null;
  }

  /** Out of view in the sheet it followed. */
  protected unfollow() {
    this.stopValues?.();
    this.stopValues = null;
    this.sheet?.widgetShowing(this.id, false);
  }

  /** Works its state out again: its entries as the settings arrange them, and those
   * auto-hiding leaves out. */
  protected refresh() {
    const sheet = this.sheet;
    if (sheet === null) return;
    const { autoHide, widgets } = this.source.get();
    this.listen(sheet, autoHide);
    const { links, entries: settings } = widgets[this.id];
    for (const entry of this.original) this.entryState(entry, settings[entry]);
    const arranged = arrangedOf(this.original, null, settings);
    const marked = markedOf(this.spec.entries, autoHide);
    if (!autoHide) this.decided.clear();
    else
      this.decided.decide(
        arranged.shown.map((entry) => {
          const showing = showingOf(
            this.byId.get(entry)!.def,
            sheet.value({ widget: this.id, entry }, ONE_ROW),
          );
          return [entry, showing === "pending" ? null : showing === "nothing"];
        }),
      );
    const empty = arranged.shown.filter((entry) => this.decided.has(entry));
    const entries = arranged.shown.map((entry) => this.byId.get(entry)!);
    const hidden = arranged.hidden.map((entry) => this.byId.get(entry)!);
    const leftOut = arranged.shown.filter(
      (entry) => marked.includes(entry) || empty.includes(entry),
    );
    const loads = sheet.loadsOf({ widget: this.id });
    const previous = this.state;
    if (
      sameLoads(loads, previous) &&
      links === previous.links &&
      sameList(entries, previous.entries) &&
      sameList(hidden, previous.hidden) &&
      sameList(leftOut, previous.leftOut)
    )
      return;
    this.state = {
      ...previous,
      ...loads,
      links,
      entries,
      hidden,
      leftOut: leftOut.length === 0 ? NONE : leftOut,
      ...arrangedGroups(arranged, leftOut, this.spec.groupsOf),
    };
    this.events.emit("slots");
  }

  readonly showing = (inView: boolean) => {
    this.inView = inView;
    this.sheet?.widgetShowing(this.id, inView);
  };
}
