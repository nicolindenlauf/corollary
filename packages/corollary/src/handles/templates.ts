/**
 * The app's templates (see api.ts's Templates): what draws its values and comments, given once
 * per kind, as TanStack's column templates are. The engine resolves each slot's and item's when
 * its sheet opens (see sheetTemplates), refusing a name its kind has no template of, and hands
 * them back on their states (see SlotState.templates, ItemTemplates), each drawn with its input
 * (a ready cell, a history, a comment); the React entry's flexRender draws one. It draws nothing
 * itself: a value whose kind has no renderer shows as its text (see asText).
 */
import type {
  Comment,
  Declared,
  EditorState,
  FunctionShown,
  ItemDef,
  ItemTemplates,
  Kind,
  KindTemplates,
  ReadyCell,
  RendererOf,
  SlotDef,
  SlotTemplates,
  Template,
  Templates,
} from "../api.ts";
import { kindOf } from "../engine/kinds.ts";
import { isLanguageKind, viewerText } from "../engine/language.ts";

import { inputOf } from "../engine/reads.ts";
import type { SheetSpec } from "../engine/spec.ts";

/** A value as its text, where its kind has no renderer (see textOf). */
const asText: Template<ReadyCell> = ({ def, value }) => textOf(def, value);

/** A value as text: a language-dependent one's in the viewer's language (see LanguageMap), a
 * function's code, a string as it is, anything else as JSON. */
const textOf = (of: Declared, value: unknown) => {
  if (isLanguageKind(of.kind)) return viewerText(of, value);
  const code = of.kind === "function" ? (value as FunctionShown).code : undefined;
  if (typeof code === "string") return code;
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** A comment as its text (see asText), where its kind has no comment template. */
const commentText: Template<Comment> = ({ kind, value }) => textOf({ kind }, value);

/** An item's or slot's templates as an item's (see ItemTemplates). */
const itemTemplates = (def: Pick<ItemDef, "comment">, templates: Templates): ItemTemplates => {
  if (def.comment === undefined) return { comment: null };
  const own = (templates[def.comment.kind] as KindTemplates | undefined)?.comment;
  return { comment: (own as Template<Comment> | undefined) ?? commentText };
};

/** A slot's templates (see SlotTemplates), `where` it is naming it in what is refused. */
const slotTemplates = (def: SlotDef, templates: Templates, where: string): SlotTemplates => {
  // Its kind's, as given for its kind: what the engine calls them with is a value of it.
  const own = (templates[def.kind] ?? {}) as KindTemplates;
  const renderer = (name: RendererOf<Kind>, as: string) => {
    const template = own.renderers?.[name];
    if (template === undefined)
      throw new Error(`${where} names ${as} ${name}: kind ${def.kind} has no renderer ${name}`);
    return template as Template<ReadyCell>;
  };
  const editor = (): Template<EditorState> | null => {
    if (inputOf(def.reads) === null) {
      if (def.editor !== undefined) throw new Error(`${where} names an editor, reading no input`);
      return null;
    }
    const name = def.editor ?? "default";
    const template = own.editors?.[name];
    if (template === undefined)
      throw new Error(`${where} reads an input: kind ${def.kind} has no editor ${name}`);
    return template as Template<EditorState>;
  };
  return {
    ...itemTemplates(def, templates),
    cell:
      def.renderer === undefined
        ? ((own.renderers?.default as Template<ReadyCell> | undefined) ?? asText)
        : renderer(def.renderer, "its renderer"),
    detail: def.detail === undefined ? null : renderer(def.detail, "its detail"),
    editor: editor(),
    filter: kindOf(def.kind).filter === null ? null : (own.filter ?? null),
    history: kindOf(def.kind).chart === null ? null : (own.history ?? null),
  };
};

/** Every item's and slot's templates of a sheet (see ItemTemplates, SlotTemplates), by item,
 * and of its slots by id: all resolved as it opens, so a sheet naming a template its kind has
 * none of is refused then. */
export const sheetTemplates = (sheet: SheetSpec, templates: Templates) => {
  const of = (item: ItemDef, slots: SlotDef[]) =>
    [
      item.id,
      {
        item: itemTemplates(item, templates),
        slots: new Map(
          slots.map((def) => [def.id, slotTemplates(def, templates, `${item.id}.${def.id}`)]),
        ),
      },
    ] as const;
  return {
    tables: new Map(sheet.tables.map((table) => of(table, table.columns))),
    widgets: new Map(sheet.widgets.map((widget) => of(widget, widget.entries))),
  };
};

/** An item's templates and its slots' (see sheetTemplates). */
export type ItemTemplatesOf = { item: ItemTemplates; slots: Map<string, SlotTemplates> };
