/** Values as the viewer reads them, where the templates draw them as text. */
import { kindOf, viewerText, type Kind, type SlotDef } from "@nico.lindenlauf/corollary";

/** A number as its kind shows it: whole, or to its decimals (a percentage to one, others to
 * two at most), with its unit. */
export const formatted = (kind: Kind, value: number) => {
  const facts = kindOf(kind);
  const decimals = kind === "percent" ? 1 : Math.min(facts.decimals ?? 2, 2);
  const text = facts.integer ? String(value) : value.toFixed(decimals);
  return `${text}${facts.suffix ?? ""}`;
};

/** A value of a select filter (see FilterOption.of) as the viewer reads it: a choice by its
 * name in the viewer's language, a path by its ids. */
export const optionText = (def: SlotDef, value: unknown) =>
  kindOf(def.kind).language
    ? viewerText(def, value)
    : Array.isArray(value)
      ? value.join(" / ")
      : String(value);
