/**
 * What a sheet's formulas name besides what they read, told in development (see PageConfig.dev):
 * a formula, its slot's `nested` one and its reads' takes are parsed from their code (as it is
 * shown: see withCode), and each name that is none of their parameters (what they read), their
 * own locals, ECMAScript's built-ins, the formulas' library (library.ts) or what the slot imports
 * on purpose (SlotDef.imports) is calculated out of sight of the arrows. The engine allows it
 * (README.md, "Formulas"), and tells each slot naming any once, in the console. Its parser,
 * acorn, is loaded only then.
 */
import type { AnyNode, Pattern } from "acorn";
import type { SheetDef, SlotDef } from "../api.ts";
import { codeOf } from "./code.ts";
import { columnKey, entryKey } from "./keys.ts";
import * as library from "./library.ts";
import { slotsOf } from "./spec.ts";

/** ECMAScript's globals: the language's, not the browser's (window, fetch, …); `arguments`,
 * which a function has of its own. */
const BUILT_INS = new Set([
  "globalThis",
  "Infinity",
  "NaN",
  "undefined",
  "eval",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "Atomics",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "Error",
  "EvalError",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "Intl",
  "Iterator",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Set",
  "SharedArrayBuffer",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "Uint8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Uint32Array",
  "URIError",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "arguments",
]);

/** What a formula may name besides its reads and its locals: the built-ins and the library's. */
const KNOWN = new Set([...BUILT_INS, ...Object.keys(library)]);

/** The names declared where code is, and where it is in (`up`). */
type Scope = { names: Set<string>; up: Scope | null };

const within = (up: Scope | null, names = new Set<string>()): Scope => ({ names, up });

const isDeclared = (name: string, scope: Scope | null): boolean =>
  scope !== null && (scope.names.has(name) || isDeclared(name, scope.up));

/** Whether something of code is a node of it (each has its type). */
const isNode = (value: unknown): value is AnyNode =>
  typeof value === "object" && value !== null && typeof (value as AnyNode).type === "string";

/** A node's own nodes, in their order. */
const childrenOf = (node: AnyNode): AnyNode[] =>
  Object.values(node).flatMap((value: unknown) =>
    Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
  );

/** The names a pattern binds (a parameter, a declared variable: `{ a, b: [c] }` binds a, c). */
const bind = (pattern: Pattern, into: Set<string>) => {
  switch (pattern.type) {
    case "Identifier":
      into.add(pattern.name);
      break;
    case "ObjectPattern":
      for (const property of pattern.properties)
        bind(property.type === "RestElement" ? property.argument : property.value, into);
      break;
    case "ArrayPattern":
      for (const element of pattern.elements) if (element !== null) bind(element, into);
      break;
    case "RestElement":
      bind(pattern.argument, into);
      break;
    case "AssignmentPattern":
      bind(pattern.left, into);
      break;
    case "MemberExpression":
      break;
  }
};

/** The `var`s a function's body declares, through its blocks (not its inner functions'). */
const varsOf = (node: AnyNode, into: Set<string>) => {
  if (node.type === "VariableDeclaration" && node.kind === "var")
    for (const declarator of node.declarations) bind(declarator.id, into);
  if (/Function/.test(node.type)) return;
  for (const child of childrenOf(node)) varsOf(child, into);
};

/** What statements of a block declare of their own: its `let`s and `const`s, its classes and
 * functions. */
const lexicalOf = (statements: AnyNode[]): Set<string> => {
  const names = new Set<string>();
  for (const statement of statements) {
    if (statement.type === "VariableDeclaration" && statement.kind !== "var")
      for (const declarator of statement.declarations) bind(declarator.id, names);
    if (
      (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") &&
      statement.id
    )
      names.add(statement.id.name);
  }
  return names;
};

/** The names code names that none of its scopes declares, and none of KNOWN or `imported`. */
const unreadOf = (code: AnyNode, imported: ReadonlySet<string>): string[] => {
  const unread = new Set<string>();

  // What a pattern holds that is code: its defaults, its computed keys.
  const inPattern = (pattern: Pattern, scope: Scope) => {
    switch (pattern.type) {
      case "AssignmentPattern":
        visit(pattern.right, scope);
        inPattern(pattern.left, scope);
        break;
      case "ObjectPattern":
        for (const property of pattern.properties) {
          if (property.type === "RestElement") inPattern(property.argument, scope);
          else {
            if (property.computed) visit(property.key, scope);
            inPattern(property.value, scope);
          }
        }
        break;
      case "ArrayPattern":
        for (const element of pattern.elements) if (element !== null) inPattern(element, scope);
        break;
      case "RestElement":
        inPattern(pattern.argument, scope);
        break;
      case "MemberExpression":
        visit(pattern, scope);
        break;
      case "Identifier":
        break;
    }
  };

  const visit = (node: AnyNode, scope: Scope): void => {
    switch (node.type) {
      case "Identifier":
        if (!isDeclared(node.name, scope) && !KNOWN.has(node.name) && !imported.has(node.name))
          unread.add(node.name);
        return;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        const own = within(scope);
        for (const parameter of node.params) bind(parameter, own.names);
        if (node.type === "FunctionExpression" && node.id) own.names.add(node.id.name);
        if (node.body.type === "BlockStatement") varsOf(node.body, own.names);
        for (const parameter of node.params) inPattern(parameter, own);
        visit(node.body, own);
        return;
      }
      case "ClassDeclaration":
      case "ClassExpression": {
        if (node.superClass) visit(node.superClass, scope);
        const own = within(scope, new Set(node.id ? [node.id.name] : []));
        visit(node.body, own);
        return;
      }
      case "MethodDefinition":
      case "PropertyDefinition":
      case "Property":
        if (node.computed) visit(node.key, scope);
        if (node.value) visit(node.value, scope);
        return;
      case "MemberExpression":
        visit(node.object, scope);
        if (node.computed) visit(node.property, scope);
        return;
      case "Program":
      case "BlockStatement":
      case "StaticBlock": {
        const own = within(scope, lexicalOf(node.body));
        for (const statement of node.body) visit(statement, own);
        return;
      }
      case "SwitchStatement": {
        visit(node.discriminant, scope);
        const own = within(scope, lexicalOf(node.cases.flatMap((each) => each.consequent)));
        for (const each of node.cases) visit(each, own);
        return;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const declared = node.type === "ForStatement" ? node.init : node.left;
        const own = within(
          scope,
          declared?.type === "VariableDeclaration" ? lexicalOf([declared]) : new Set(),
        );
        for (const child of childrenOf(node)) visit(child, own);
        return;
      }
      case "VariableDeclaration":
        for (const declarator of node.declarations) {
          inPattern(declarator.id, scope);
          if (declarator.init) visit(declarator.init, scope);
        }
        return;
      case "CatchClause": {
        const own = within(scope);
        if (node.param) {
          bind(node.param, own.names);
          inPattern(node.param, own);
        }
        visit(node.body, own);
        return;
      }
      case "LabeledStatement":
        visit(node.body, scope);
        return;
      case "BreakStatement":
      case "ContinueStatement":
      case "MetaProperty":
        return;
      default:
        for (const child of childrenOf(node)) visit(child, scope);
    }
  };

  visit(code, within(null));
  return [...unread];
};

/** The slots told already: each is told once, however often its sheet opens. */
const told = new WeakSet<SlotDef>();

/** A slot's code, each part named: its formula, its `nested` one, its reads' takes. */
const partsOf = (slot: SlotDef): [string, unknown][] => [
  ["its formula", slot.formula],
  ["its nested formula", slot.nested?.formula],
  // Of both formulas: either may name its reads alike.
  ...[slot.reads, slot.nested?.reads ?? {}].flatMap((reads) =>
    Object.entries(reads).map(([name, read]): [string, unknown] => [
      `its read ${name}'s take`,
      "take" in read && read.take,
    ]),
  ),
];

/** Tells, in the console, each slot of a sheet whose code names what it doesn't read (see the
 * top), once. */
export const warnUnread = async (sheet: SheetDef) => {
  const { parse } = await import("acorn");
  // A function's code: an expression (an arrow, a function), or a method of an object
  // (`formula({ a }) { … }`); none for one whose code isn't there (a native or bound one).
  const parsed = (code: string): AnyNode | null => {
    for (const wrapped of [`(${code})`, `({${code}})`])
      try {
        return parse(wrapped, { ecmaVersion: "latest" });
      } catch {
        // Not of this form.
      }
    return null;
  };
  const slots = [
    ...sheet.tables.flatMap((table) =>
      slotsOf(table).map((slot) => ({ key: columnKey(table.id, slot.id), slot })),
    ),
    ...sheet.widgets.flatMap((widget) =>
      slotsOf(widget).map((slot) => ({ key: entryKey(widget.id, slot.id), slot })),
    ),
  ];
  for (const { key, slot } of slots) {
    if (told.has(slot)) continue;
    told.add(slot);
    const named: string[] = [];
    const imported = new Set(slot.imports);
    for (const [part, code] of partsOf(slot)) {
      if (typeof code !== "function") continue;
      // The code it shows, which a function made of other code says (see withCode).
      const tree = parsed(codeOf(code as () => unknown));
      if (tree === null) console.warn(`${key}: ${part}'s code can't be read to be checked`);
      else {
        const names = unreadOf(tree, imported);
        if (names.length > 0) named.push(`${part} names ${names.join(", ")}`);
      }
    }
    if (named.length > 0)
      console.warn(
        `${key}: ${named.join("; ")}: none of its reads, so the arrows don't show them. Read ` +
          `them (e.g. as entries of a data widget), write them into it, or, where it imports ` +
          `them on purpose, say so (its imports; corollary's README.md, "Formulas").`,
      );
  }
};
