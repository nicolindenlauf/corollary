/**
 * Values in a language: the engine has none of its own. A value of a kind whose texts depend
 * on the language (see KindFacts.language) is asked of the app (see SharedConfig.language) for
 * its texts in each of the app's languages, given what declares it (its definition, with the
 * app's meta, e.g. naming its codes): sorting compares its text in the viewer's language, a text
 * filter searches every one, so a kept filter finds what any viewer sees, the same on the page
 * and in its workers.
 */
import type { Declared, Kind } from "../api.ts";
import { registeredOf } from "../config.ts";
import { kindOf } from "./kinds.ts";

/** Whether values of `kind` depend on the language (see KindFacts.language). */
export const isLanguageKind = (kind: Kind) => kindOf(kind).language === true;

/** Each declaration's values' texts so far (see textsOf), by value: an object by itself (a
 * value never changes once there, see compute/sheet.ts's ItemData), any other by what it is. */
const known = new WeakMap<
  Declared,
  { objects: WeakMap<object, Record<string, string>>; others: Map<unknown, Record<string, string>> }
>();

/** A language-dependent value's texts in each language (see LanguageMap): worked out once per
 * value and declaration, as filtering and sorting ask for them again whenever a table's rows
 * are worked out again. */
export const textsOf = (of: Declared, value: unknown): Record<string, string> => {
  let byValue = known.get(of);
  if (byValue === undefined)
    known.set(of, (byValue = { objects: new WeakMap(), others: new Map() }));
  const isObject = typeof value === "object" && value !== null;
  let texts = isObject ? byValue.objects.get(value) : byValue.others.get(value);
  if (texts === undefined) {
    texts = registeredOf().language.texts(value, of);
    if (isObject) byValue.objects.set(value, texts);
    else byValue.others.set(value, texts);
  }
  return texts;
};

/** A language-dependent value's text in the viewer's language (see Language.viewer). */
export const viewerText = (of: Declared, value: unknown): string => {
  const viewer = registeredOf().language.viewer();
  const text = textsOf(of, value)[viewer];
  if (text === undefined) throw new Error(`A ${of.kind} value has no text in ${viewer}`);
  return text;
};
