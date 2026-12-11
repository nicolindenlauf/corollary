/**
 * What the playground adds to the engine's declarations, on the page and in its workers alike:
 * its kinds (money, and links for comments), what it attaches to slots, items and groups, its
 * renderers and editors besides each kind's "default", and its language map (English and German
 * names of its choices). No React here: the calculation workers import it.
 */
import {
  AROUND,
  NUMBER,
  type AppKindFacts,
  type Declared,
  type Language,
  type SlotMeta,
} from "@nico.lindenlauf/corollary";

/** A text in each of the playground's languages. */
export type Texts = { en: string; de: string };
export type LanguageId = keyof Texts;

/** A link to a page explaining something (a comment's kind, see the "link" kind). */
export type Link = { href: string; text: string };

declare module "@nico.lindenlauf/corollary" {
  interface Kinds {
    /** Euros: a number with two decimals meaning something. */
    money: number;
    link: Link;
  }
  interface SlotMeta {
    title: string;
    /** A choice's codes (or a breakdown's parts), named in each language. */
    choices?: Record<string, Texts>;
  }
  interface ItemMeta {
    title: string;
  }
  interface GroupMeta {
    title: string;
  }
  interface Renderers {
    /** A choice as a coloured badge. */
    badge: "choice";
    /** A value's detail: the numbers it was worked out of, as a small chart. */
    sparkline: "money";
  }
  interface Editors {
    /** A percentage as a slider. */
    slider: "percent";
  }
}

export const KINDS: AppKindFacts = {
  money: { ...NUMBER, decimals: 2, axis: AROUND, suffix: " €" },
  link: { integer: false, chart: null, filter: null, compare: (link) => link.text },
};

const YES_NO: Record<string, Texts> = {
  true: { en: "yes", de: "ja" },
  false: { en: "no", de: "nein" },
};

/** The viewer's language: the page switches it (and opens its sheet anew); the workers keep
 * English, as nothing they calculate depends on it. */
let viewer: LanguageId = "en";

export const setViewerLanguage = (language: LanguageId) => {
  viewer = language;
};

export const LANGUAGE: Language = {
  texts: (value: unknown, of: Declared) => {
    const code = String(value);
    const named =
      of.kind === "boolean" ? YES_NO[code] : (of.meta as SlotMeta | undefined)?.choices?.[code];
    return named ?? { en: code, de: code };
  },
  viewer: () => viewer,
};
