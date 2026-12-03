import { formatFunctions, parseFormatString } from "../../common/format.js";
import { cleanTheListConfigurationSchema } from "../schemas/clean-the-list-page.schema.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";
import { IssueJourney } from "./issue-journey.js";
import { PageTree } from "./page-tree.js";

// The grant's Clean the list configuration, checked once and compiled into
// plain metadata. Nothing executable is produced.
//
// Both tables have the same shape and rules:
// - `fields` builds one row. `@.` is the row's subject: the issue on the
//   summary, one application on the issue page. A field is a path, a
//   `function:` over one of the subject's collections, or a literal.
// - `head` and `rows` are the platform table component. Cells read the built
//   row with `@.field` (and `@.href`) and are resolved by the platform.
// - `sort` names fields and compares their raw values.

const functions = { count: 1, sum: 2, first: 2 };
const segment = /^[a-zA-Z]\w*$/;
const unsafe = new Set(["__proto__", "constructor", "prototype"]);
const reference = /^@\.([a-zA-Z]\w*)(\.[a-zA-Z]\w*)*$/;
// Platform components only. `conditional` may test one field of the row, so
// a line can be left out when its field is empty.
const allowedComponents = new Set([
  "text",
  "hint",
  "url",
  "status",
  "paragraph",
  "container",
  "conditional",
]);
// A page's own words may also use headings, lists and callouts.
const contentComponents = new Set([
  ...allowedComponents,
  "heading",
  "ordered-list",
  "unordered-list",
  "inset-text",
  "warning-text",
  "details",
  "line-break",
]);
// What a page's `title` and `content` read with `@.`, by the page's type.
const issuePageFields = [
  "title",
  "name",
  "label",
  "status",
  "assignee",
  "applications",
];
export const pageContentFields = Object.freeze({
  "issue-list": new Set(["total", "completed"]),
  issue: new Set(issuePageFields),
  command: new Set(issuePageFields),
  assign: new Set(),
});
// Platform features that read beyond the built row are not available here.
const forbiddenProps = [
  "rowsRef",
  "itemsRef",
  "contentRef",
  "templateRef",
  "urlTemplate",
];

const invalid = (location, message) => {
  throw new InvalidDefinitionError(
    `Invalid Clean the list configuration at ${location}: ${message}`,
  );
};

// `@.a.b` -> `a.b`, refusing anything that is not a plain property path.
const splitPath = (value, location) => {
  const parts = value.slice(2).split(".");
  if (!parts.every((part) => segment.test(part) && !unsafe.has(part))) {
    invalid(location, `invalid path ${value}`);
  }
  return parts.join(".");
};

// What a row's subject offers. Any payload path may be read from a case; the
// issue page's case also sees its issue under `issue.`.
const statusPaths = ["status", "status.code", "status.text", "status.colour"];
const casePaths = new Set(["caseRef", "createdAt", ...statusPaths]);
const issueCollections = ["cases"];

const issuePaths = (keys) =>
  new Set([
    ...[...keys].map((key) => `key.${key}`),
    ...statusPaths,
    "assignee.name",
  ]);

const isCaseField = (path) =>
  casePaths.has(path) || /^payload\.[\w.]+$/.test(path);

const issueSubject = (keys) => {
  const paths = issuePaths(keys);
  return {
    isField: (path) => paths.has(path),
    collections: new Set(issueCollections),
  };
};

const caseSubject = (keys) => {
  const paths = issuePaths(keys);
  return {
    isField: (path) =>
      isCaseField(path) ||
      (path.startsWith("issue.") && paths.has(path.slice("issue.".length))),
    collections: new Set(issueCollections.map((name) => `issue.${name}`)),
  };
};

class PayloadPaths {
  #paths = new Set();

  add(path) {
    if (path.startsWith("payload.")) this.#paths.add(path);
  }

  get all() {
    return [...this.#paths];
  }
}

const parseCall = (value, location) => {
  const match =
    /^function:(\w+)\(\s*(@\.[\w.]+)\s*(?:,\s*'(@\.[\w.]+)'\s*)?\)$/.exec(
      value,
    );
  if (!match || !Object.hasOwn(functions, match[1])) {
    invalid(location, "unknown or malformed function");
  }
  const [, name, collection, member] = match;
  if ((member ? 2 : 1) !== functions[name]) {
    invalid(location, `${name} takes ${functions[name]} argument(s)`);
  }
  return { name, collection, member };
};

// function:name(@.collection[, '@.member.path']), where the member path
// reads each application in the collection.
const compileCall = (value, subject, payload, location) => {
  const { name, collection, member } = parseCall(value, location);
  const collectionPath = splitPath(collection, location);
  if (!subject.collections.has(collectionPath)) {
    invalid(location, `unknown collection ${collection}`);
  }
  if (!member) return { kind: "call", name, collection: collectionPath };
  const memberPath = splitPath(member, location);
  if (!isCaseField(memberPath)) {
    invalid(location, `unknown application value ${member}`);
  }
  payload.add(memberPath);
  return { kind: "call", name, collection: collectionPath, member: memberPath };
};

const compileSource = (value, subject, payload, location) => {
  if (typeof value !== "string") return { kind: "literal", value };
  if (value.startsWith("function:")) {
    return compileCall(value, subject, payload, location);
  }
  if (value.startsWith("@.")) {
    const path = splitPath(value, location);
    if (!subject.isField(path)) invalid(location, `unknown value ${value}`);
    payload.add(path);
    return { kind: "path", path };
  }
  if (/\$\.|jsonata:/.test(value)) invalid(location, "unsupported expression");
  return { kind: "literal", value };
};

const assertFormat = (format, location) => {
  let name;
  try {
    ({ name } = parseFormatString(format));
  } catch {
    invalid(location, `invalid format ${format}`);
  }
  if (!Object.hasOwn(formatFunctions, name)) {
    invalid(location, `unknown format ${format}`);
  }
};

const compileField = (value, subject, payload, location) => {
  if (value !== null && typeof value === "object") {
    assertFormat(value.format, `${location}.format`);
    return {
      source: compileSource(value.value, subject, payload, location),
      format: value.format,
    };
  }
  return { source: compileSource(value, subject, payload, location) };
};

// The platform resolves a reference only when it is the whole text or a
// whole space-separated word, so `@.score%` would quietly show nothing.
const checkText = (text, fields, location) => {
  if (/\$\.|jsonata:|function:/.test(text)) {
    invalid(location, "cells can only read the row's fields");
  }
  for (const word of text.split(" ")) {
    if (!word.includes("@.")) continue;
    const match = reference.exec(word);
    if (!match) {
      invalid(location, `${word}: put spaces around a reference`);
    }
    if (!fields.has(match[1])) invalid(location, `unknown field ${word}`);
  }
};

const checkComponent = (node, location, allowed) => {
  if (node.component && !allowed.has(node.component)) {
    invalid(location, `unknown component ${node.component}`);
  }
  const forbidden = forbiddenProps.find((prop) => prop in node);
  if (forbidden) invalid(location, `${forbidden} is not available here`);
  if ("condition" in node && !reference.test(node.condition)) {
    invalid(`${location}.condition`, "a condition must be one @. field");
  }
  if (node.format !== undefined) {
    assertFormat(node.format, `${location}.format`);
  }
};

const checkCell = (node, fields, location, allowed = allowedComponents) => {
  if (typeof node === "string") return checkText(node, fields, location);
  if (Array.isArray(node)) {
    return node.forEach((item, index) =>
      checkCell(item, fields, `${location}[${index}]`, allowed),
    );
  }
  if (node === null || typeof node !== "object") return undefined;
  checkComponent(node, location, allowed);
  for (const [prop, value] of Object.entries(node)) {
    if (prop !== "format") {
      checkCell(value, fields, `${location}.${prop}`, allowed);
    }
  }
  return undefined;
};

const compileTable = (table, subject, payload, location) => {
  const fields = Object.fromEntries(
    Object.entries(table.fields).map(([name, value]) => [
      name,
      compileField(value, subject, payload, `${location}.fields.${name}`),
    ]),
  );
  const names = new Set(["href", ...Object.keys(fields)]);
  if (table.head.length !== table.rows.length) {
    invalid(location, "head and rows need one entry per column");
  }
  checkCell(table.head, names, `${location}.head`);
  checkCell(table.rows, names, `${location}.rows`);
  const sort = table.sort.map((entry, index) => {
    if (!Object.hasOwn(fields, entry.field)) {
      invalid(`${location}.sort[${index}]`, `unknown field ${entry.field}`);
    }
    return {
      field: entry.field,
      direction: entry.order === "ascending" ? 1 : -1,
    };
  });
  // Whether a cell shows the row link, which the page must then define.
  const usesHref = /(^|[\s"])@\.href([\s"]|$)/.test(
    JSON.stringify([table.head, table.rows]),
  );
  return { fields, head: table.head, rows: table.rows, sort, usesHref };
};

// What the customer contact form offers a case note template.
const contactFields = new Set(["crmId", "note"]);

const compileCaseNote = (pages) => {
  const page = pages.commandPage("contact");
  const lines = page?.config.caseNote ?? [];
  lines.forEach((line, index) =>
    checkText(line, contactFields, `pages.${page.id}.caseNote[${index}]`),
  );
  return lines;
};

// A page's words read only what its type offers, and use only components
// the frontend renders. Raw HTML is refused: the frontend escapes text.
const checkPageContent = (pages) => {
  for (const page of pages.all) {
    const fields = pageContentFields[page.type];
    const location = `pages.${page.id}`;
    for (const prop of ["title", "caption"]) {
      if (page.config[prop] !== undefined) {
        checkText(page.config[prop], fields, `${location}.${prop}`);
      }
    }
    if (page.config.content) {
      if (/"html"\s*:/.test(JSON.stringify(page.config.content))) {
        invalid(`${location}.content`, "raw html is not allowed");
      }
      checkCell(
        page.config.content,
        fields,
        `${location}.content`,
        contentComponents,
      );
    }
  }
};

export class CleanTheListDefinition {
  constructor({
    scope,
    keys,
    issueName,
    payloadPaths,
    pages,
    journey,
    caseNote,
  }) {
    this.scope = scope;
    this.keys = keys;
    this.issueName = issueName;
    this.payloadPaths = payloadPaths;
    this.pages = pages;
    this.journey = journey;
    this.caseNote = caseNote;
  }

  static compile(configuration) {
    const { value: config, error } =
      cleanTheListConfigurationSchema.validate(configuration);
    if (error) invalid(error.details[0].path.join("."), error.message);

    const keys = config.groupBy.map((entry) => ({
      name: entry.name,
      label: entry.label,
      path: entry.value.slice(2),
    }));
    const keyNames = new Set(keys.map((key) => key.name));
    const payload = new PayloadPaths();
    const subjects = {
      issue: issueSubject(keyNames),
      application: caseSubject(keyNames),
    };
    const journey = IssueJourney.compile(config.journey);
    const pages = PageTree.compile(
      config.pages,
      journey,
      (table, rows, location) =>
        compileTable(table, subjects[rows], payload, location),
    );
    checkPageContent(pages);

    return new CleanTheListDefinition({
      scope: config.scope,
      keys,
      issueName:
        config.issueName === undefined
          ? null
          : compileField(
              config.issueName,
              subjects.issue,
              payload,
              "issueName",
            ),
      pages,
      journey,
      caseNote: compileCaseNote(pages),
      payloadPaths: payload.all,
    });
  }

  // What makes an issue: each key's name and path. Locked once any issue
  // for the page has stored progress (decision 6).
  get grouping() {
    return this.keys.map(({ name, path }) => ({ name, path }));
  }

  get keyNames() {
    return this.keys.map((key) => key.name);
  }

  // Configuration that names positions the workflow does not have is a
  // publishing error, rather than a page that quietly shows nothing.
  assertFits(workflow) {
    const stage = workflow.phases
      .find((phase) => phase.code === this.scope.phase)
      ?.stages.find((item) => item.code === this.scope.stage);
    if (!stage) invalid("scope", "the phase and stage are not in the workflow");
    const unknown = this.scope.excludeStatuses.filter(
      (code) => !stage.statuses.some((status) => status.code === code),
    );
    if (unknown.length) {
      invalid(
        "scope.excludeStatuses",
        `${unknown.join(", ")} not in the stage`,
      );
    }
  }
}
