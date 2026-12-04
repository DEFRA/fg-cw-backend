import { formatFunctions } from "../../../common/format.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";

// The value language of a dedupe page's `data`, as the FGP-1439 epic writes
// it. A value is one of:
//
// - a literal (a number, or a string with no expression in it)
// - a path: `$case.` reads one application, `$group.` reads the issue's
//   state (stored, and worked out from it on read), and `@.` reads the
//   context the BFF gives the row (the issue's `key` and `cases` on the
//   list, `caseHref` and `isNew` on the group page, one customer contact in
//   the group page's contacts table)
// - a call: `function:name(arg, ...)`, where an argument is another value,
//   a quoted `$case.` path read from each case in a collection, or quoted
//   literal text
//
// Everything is checked and compiled once, when the definition is built,
// into plain nodes. Nothing executable comes from configuration.

export const invalid = (location, message) => {
  throw new InvalidDefinitionError(
    `Invalid dedupe page configuration at ${location}: ${message}`,
  );
};

const segment = /^[a-zA-Z]\w*$/;
const unsafe = new Set(["__proto__", "constructor", "prototype"]);
const roots = ["$case.", "$group.", "@."];
const marker = /(\$case\.|\$group\.|@\.|function:|jsonata:)/;

// `a.b.c`, optionally ending `[*]` (the whole list).
export const parsePath = (text, location) => {
  const all = text.endsWith("[*]");
  const parts = (all ? text.slice(0, -3) : text).split(".");
  if (!parts.every((part) => segment.test(part) && !unsafe.has(part))) {
    invalid(location, `invalid path ${text}`);
  }
  return { parts, all };
};

export const read = (object, parts) =>
  parts.reduce((value, name) => (value == null ? value : value[name]), object);

// What each root offers. Any payload path may be read from a case.
const casePaths = new Set([
  "caseRef",
  "createdAt",
  "currentStatus",
  "currentStatusName",
]);
export const isCasePath = (parts) =>
  casePaths.has(parts.join(".")) ||
  (parts[0] === "payload" && parts.length > 1);

// What `$group.` reads. `status`, `assignee` and `contacts` are stored;
// the rest are worked out on read and never stored: whether the customer
// has been contacted, the latest contact, and the applications that joined
// the issue after it was started.
const groupPaths = new Set([
  "assignee.name",
  "status",
  "contacts",
  "contacted",
  "contactCount",
  "lastContact.at",
  "lastContact.by",
  "lastContact.crmId",
  "lastContact.note",
  "newCasesCount",
  "hasNewCases",
]);

// Where a value is read. The list reads groups; the group page reads cases.
export const Scope = Object.freeze({
  LIST: "list",
  GROUP: "group",
  CONTACT: "contact",
});

const rowPaths = {
  [Scope.LIST]: (parts, keyNames) =>
    parts.length === 2 && parts[0] === "key" && keyNames.has(parts[1]),
  [Scope.GROUP]: (parts) =>
    parts.length === 1 &&
    ["caseHref", "isExcluded", "isNew"].includes(parts[0]),
  [Scope.CONTACT]: (parts) =>
    parts.length === 1 && ["at", "by", "crmId", "note"].includes(parts[0]),
};

// Collections a function can read, by scope.
const collections = {
  [Scope.LIST]: new Set(["cases", "activeCases"]),
  [Scope.GROUP]: new Set(),
  [Scope.CONTACT]: new Set(),
};

const sum = (cases, member) =>
  cases.reduce((total, kase) => {
    const value = Number(read(kase, member));
    return Number.isFinite(value) ? total + value : total;
  }, 0);

const isSet = (value) =>
  Array.isArray(value) ? value.length > 0 : Boolean(value);

// The `function:` helpers: what each argument is, and what it does. Cases
// are listed earliest submitted first, so `first` is the earliest.
const functions = {
  first: {
    args: ["collection", "member"],
    run: ([cases, member]) => (cases.length ? read(cases[0], member) : null),
  },
  count: { args: ["collection"], run: ([cases]) => cases.length },
  sum: {
    args: ["collection", "member"],
    run: ([cases, member]) => sum(cases, member),
  },
  formatCurrency: {
    args: ["value"],
    run: ([value]) => formatFunctions.currency(value),
  },
  // The group's stored status, set by hand through the journey.
  groupStatus: {
    args: ["collection"],
    run: (_args, context) => context.$group.status,
  },
  // The text when the value is set (true, a non-zero number, a non-empty
  // text or list), otherwise nothing: a tag or a tick shown only sometimes.
  when: {
    args: ["value", "text"],
    run: ([value, text]) => (isSet(value) ? text : null),
  },
};

// Reads `function:name(arg, ...)` calls and paths. An argument is another
// value or a quoted path.
class Parser {
  constructor(text, location) {
    this.text = text;
    this.at = 0;
    this.location = location;
  }

  fail(message) {
    invalid(this.location, `${message} in ${this.text}`);
  }

  skipSpace() {
    while (this.text[this.at] === " ") this.at += 1;
  }

  peek(literal) {
    return this.text.startsWith(literal, this.at);
  }

  expect(literal) {
    this.skipSpace();
    if (!this.peek(literal)) this.fail(`expected "${literal}"`);
    this.at += literal.length;
  }

  // A path: up to the next comma or closing bracket.
  path() {
    const start = this.at;
    while (this.at < this.text.length && !",)".includes(this.text[this.at])) {
      this.at += 1;
    }
    return { kind: "path", text: this.text.slice(start, this.at).trim() };
  }

  quoted() {
    const end = this.text.indexOf("'", this.at + 1);
    if (end === -1) this.fail("unclosed quote");
    const text = this.text.slice(this.at + 1, end);
    this.at = end + 1;
    return { kind: "quoted", text };
  }

  call() {
    this.at += "function:".length;
    const start = this.at;
    while (/\w/.test(this.text[this.at] ?? "")) this.at += 1;
    const name = this.text.slice(start, this.at);
    if (!name) this.fail("missing function name");
    this.expect("(");
    const args = [];
    this.skipSpace();
    if (!this.peek(")")) {
      args.push(this.argument());
      this.skipSpace();
      while (this.peek(",")) {
        this.at += 1;
        args.push(this.argument());
        this.skipSpace();
      }
    }
    this.expect(")");
    return { kind: "call", name, args };
  }

  argument() {
    this.skipSpace();
    return this.peek("'") ? this.quoted() : this.value();
  }

  value() {
    this.skipSpace();
    return this.peek("function:") ? this.call() : this.path();
  }

  parse() {
    const node = this.value();
    this.skipSpace();
    if (this.at !== this.text.length) this.fail("unexpected text");
    return node;
  }
}

export class ExpressionCompiler {
  // `scope` is Scope.LIST or Scope.GROUP; `keyNames` the groupBy key names;
  // `payloadPaths` collects every payload path read, for the projection.
  constructor({ scope, keyNames, payloadPaths }) {
    this.scope = scope;
    this.keyNames = keyNames;
    this.payloadPaths = payloadPaths;
  }

  #notePayload(parts) {
    if (parts[0] === "payload") this.payloadPaths.add(parts.join("."));
  }

  #casePath(text, location) {
    if (!text.startsWith("$case.")) {
      invalid(location, `${text} must be a $case. path`);
    }
    const { parts, all } = parsePath(text.slice("$case.".length), location);
    if (!isCasePath(parts)) invalid(location, `unknown case value ${text}`);
    this.#notePayload(parts);
    return { parts, all };
  }

  #path(text, location) {
    const root = roots.find((prefix) => text.startsWith(prefix));
    if (!root) invalid(location, `unknown value ${text}`);
    if (root === "$case.") {
      if (this.scope !== Scope.GROUP) {
        invalid(location, `${text}: $case. is read inside a function here`);
      }
      return { kind: "ref", root: "$case", ...this.#casePath(text, location) };
    }
    const { parts, all } = parsePath(text.slice(root.length), location);
    if (root === "$group.") {
      if (!groupPaths.has(parts.join("."))) {
        invalid(location, `unknown group value ${text}`);
      }
      return { kind: "ref", root: "$group", parts, all };
    }
    if (!rowPaths[this.scope](parts, this.keyNames)) {
      invalid(location, `unknown value ${text}`);
    }
    return { kind: "ref", root: "@", parts, all };
  }

  #text(node, location) {
    if (node.kind !== "quoted") invalid(location, "expected quoted text");
    if (marker.test(node.text)) {
      invalid(location, `${node.text}: quoted text is literal`);
    }
    return { kind: "literal", value: node.text };
  }

  #member(node, location) {
    if (node.kind !== "quoted") invalid(location, "expected a quoted path");
    return {
      kind: "member",
      parts: this.#casePath(node.text, location).parts,
    };
  }

  #collection(node, location) {
    if (node.kind !== "path" || !node.text.startsWith("@.")) {
      invalid(location, "expected a collection such as @.cases");
    }
    const name = node.text.slice(2);
    if (!collections[this.scope].has(name)) {
      invalid(location, `unknown collection ${node.text}`);
    }
    return { kind: "collection", name };
  }

  #argument(kind, node, location) {
    if (kind === "text") return this.#text(node, location);
    if (kind === "member") return this.#member(node, location);
    if (kind === "collection") return this.#collection(node, location);
    if (node.kind === "quoted") invalid(location, "unexpected quoted text");
    return this.#node(node, location);
  }

  #node(node, location) {
    if (node.kind === "path") return this.#path(node.text, location);
    if (!Object.hasOwn(functions, node.name)) {
      invalid(location, `unknown function ${node.name}`);
    }
    const spec = functions[node.name];
    if (node.args.length !== spec.args.length) {
      invalid(
        location,
        `${node.name} takes ${spec.args.length} argument(s), not ${node.args.length}`,
      );
    }
    return {
      kind: "call",
      name: node.name,
      args: node.args.map((arg, index) =>
        this.#argument(spec.args[index], arg, location),
      ),
    };
  }

  // One `data` value.
  compile(value, location) {
    if (typeof value !== "string") return { kind: "literal", value };
    const isExpression =
      value.startsWith("function:") ||
      roots.some((prefix) => value.startsWith(prefix));
    if (!isExpression) {
      if (marker.test(value)) {
        invalid(location, `${value}: a value is one whole expression`);
      }
      return { kind: "literal", value };
    }
    return this.#node(new Parser(value, location).parse(), location);
  }
}

const asList = (value) => {
  if (Array.isArray(value)) return value;
  return value == null ? [] : [value];
};

// `context` holds the roots: `@` (the row context), `$case` and `$group`.
export const evaluate = (node, context) => {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "ref": {
      const value = read(context[node.root], node.parts);
      return node.all ? asList(value) : (value ?? null);
    }
    case "collection":
      return context["@"][node.name] ?? [];
    case "member":
      return node.parts;
    default:
      return functions[node.name].run(
        node.args.map((arg) => evaluate(arg, context)),
        context,
      );
  }
};

// Every data value of every column, for one row.
export const evaluateData = (data, context) =>
  Object.fromEntries(
    Object.entries(data).map(([column, values]) => [
      column,
      Object.fromEntries(
        Object.entries(values).map(([name, node]) => [
          name,
          evaluate(node, context),
        ]),
      ),
    ]),
  );
