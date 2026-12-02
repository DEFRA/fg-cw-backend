import {
  casePath,
  cleanTheListConfigurationSchema,
} from "../schemas/clean-the-list-page.schema.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";

// The grant's Clean the list configuration, checked once and compiled into
// plain metadata. Nothing executable is produced: a column is a fixed set of
// value sources (a path, a collection function or a literal) and templates
// that may only refer to the column's own values.

const functions = { count: 1, sum: 2, first: 2 };
const collections = new Set(["cases", "openCases", "closedCases"]);
const issueFields = new Set(["status", "assignee.name"]);
const reference = /@\.([a-zA-Z]\w*)/g;

const invalid = (location, message) => {
  throw new InvalidDefinitionError(
    `Invalid Clean the list configuration at ${location}: ${message}`,
  );
};

class SourcePaths {
  #slots = new Map();

  slotFor(path) {
    if (!this.#slots.has(path)) {
      this.#slots.set(path, `s${this.#slots.size}`);
    }
    return this.#slots.get(path);
  }

  get entries() {
    return [...this.#slots].map(([path, slot]) => ({ path, slot }));
  }
}

const caseField = (value, sources) => {
  const field = value.slice("$case.".length);
  return field.startsWith("payload.")
    ? { kind: "case", slot: sources.slotFor(field) }
    : { kind: "case", field };
};

const compileCall = (value, sources, location) => {
  const match =
    /^function:(\w+)\(\s*@\.(\w+)\s*(?:,\s*'(\$case\.payload(?:\.[a-zA-Z]\w*)+)'\s*)?\)$/.exec(
      value,
    );
  if (!match || !Object.hasOwn(functions, match[1])) {
    invalid(location, "unknown or malformed function");
  }
  const [, name, collection, path] = match;
  if (!collections.has(collection)) {
    invalid(location, `unknown collection @.${collection}`);
  }
  if ((path ? 2 : 1) !== functions[name]) {
    invalid(location, `${name} takes ${functions[name]} argument(s)`);
  }
  return {
    kind: "call",
    name,
    collection,
    ...(path && { slot: sources.slotFor(path.slice("$case.".length)) }),
  };
};

const compileIssueField = (value, keys, location) => {
  const field = value.slice("$issue.".length);
  if (field.startsWith("key.") && keys.has(field.slice(4))) {
    return { kind: "issue", path: field };
  }
  if (!issueFields.has(field)) invalid(location, `unknown value ${value}`);
  return { kind: "issue", path: field };
};

// Summary rows are about an issue; issue rows are about one of its cases.
const compileSource = (value, context, location) => {
  if (typeof value !== "string") return { kind: "literal", value };
  if (value.startsWith("$issue.")) {
    return compileIssueField(value, context.keys, location);
  }
  if (value.startsWith("$case.")) {
    if (context.row !== "case") {
      invalid(location, "case values are only available on the issue page");
    }
    const checked = casePath.validate(value);
    if (checked.error) invalid(location, `invalid case path ${value}`);
    return caseField(value, context.sources);
  }
  if (value.startsWith("function:")) {
    if (context.row !== "issue") {
      invalid(location, "functions are only available on the summary");
    }
    return compileCall(value, context.sources, location);
  }
  return { kind: "literal", value };
};

const compileData = (data, context, location) =>
  Object.fromEntries(
    Object.entries(data).map(([field, value]) => {
      const where = `${location}.data.${field}`;
      return typeof value === "object"
        ? [
            field,
            {
              source: compileSource(value.value, context, where),
              format: value.format,
            },
          ]
        : [field, { source: compileSource(value, context, where) }];
    }),
  );

const compileTemplate = (value, fields, location) => {
  const parts = [];
  let offset = 0;
  for (const match of value.matchAll(reference)) {
    if (!fields.has(match[1])) {
      invalid(location, `unknown reference @.${match[1]}`);
    }
    parts.push({ kind: "literal", value: value.slice(offset, match.index) });
    parts.push({ kind: "ref", field: match[1] });
    offset = match.index + match[0].length;
  }
  parts.push({ kind: "literal", value: value.slice(offset) });
  if (/[@$]\w*\.|function:|jsonata:/.test(value.replace(reference, ""))) {
    invalid(location, "unsupported expression");
  }
  return parts.filter((part) => part.kind === "ref" || part.value !== "");
};

const compileComponent = (component, fields, location) =>
  Object.fromEntries(
    Object.entries(component).map(([prop, value]) => {
      const where = `${location}.${prop}`;
      if (prop === "component" || prop === "classes" || prop === "colour") {
        return [prop, value];
      }
      if (prop === "rows") {
        return [
          prop,
          value.map((row, index) => ({
            label: compileTemplate(row.label, fields, `${where}[${index}]`),
            text: compileTemplate(row.text, fields, `${where}[${index}]`),
          })),
        ];
      }
      return [prop, compileTemplate(value, fields, where)];
    }),
  );

const compileTable = (table, context, location) => {
  const columns = table.columns.map((column, index) => {
    const where = `${location}.columns[${index}]`;
    const fields = new Set(["href", ...Object.keys(column.data)]);
    return {
      id: column.id,
      heading: column.heading,
      data: compileData(column.data, context, where),
      components: column.components.map((component, n) =>
        compileComponent(component, fields, `${where}.components[${n}]`),
      ),
    };
  });
  const sortable = new Set(
    columns.flatMap((column) =>
      Object.keys(column.data).map((field) => `@.${column.id}.${field}`),
    ),
  );
  const sort = table.sort.map((entry, index) => {
    if (!sortable.has(entry.value)) {
      invalid(`${location}.sort[${index}]`, `unknown value ${entry.value}`);
    }
    const [column, field] = entry.value.slice(2).split(".");
    return { column, field, direction: entry.order === "ascending" ? 1 : -1 };
  });
  return { columns, sort };
};

export class CleanTheListDefinition {
  constructor({ scope, keys, issueName, sources, summary, issue }) {
    this.scope = scope;
    this.keys = keys;
    this.issueName = issueName;
    this.sources = sources;
    this.summary = summary;
    this.issue = issue;
  }

  static compile(configuration) {
    const { value: config, error } =
      cleanTheListConfigurationSchema.validate(configuration);
    if (error) invalid(error.details[0].path.join("."), error.message);

    const keys = config.groupBy.map((entry) => ({
      name: entry.name,
      label: entry.label,
      path: entry.value.slice("$case.".length),
    }));
    const sources = new SourcePaths();
    const shared = {
      keys: new Set(keys.map((key) => key.name)),
      sources,
    };

    const issueRow = { ...shared, row: "issue" };
    return new CleanTheListDefinition({
      scope: config.scope,
      keys,
      issueName: config.issueName
        ? compileSource(config.issueName, issueRow, "issueName")
        : null,
      summary: compileTable(config.summary, issueRow, "summary"),
      issue: compileTable(config.issue, { ...shared, row: "case" }, "issue"),
      sources: sources.entries,
    });
  }

  get keyNames() {
    return this.keys.map((key) => key.name);
  }

  isClosed(statusCode) {
    return this.scope.closedStatuses.includes(statusCode);
  }

  // Configuration that names positions the workflow does not have is a
  // publishing error, rather than a page that quietly shows nothing.
  assertFits(workflow) {
    const stage = workflow.phases
      .find((phase) => phase.code === this.scope.phase)
      ?.stages.find((item) => item.code === this.scope.stage);
    if (!stage) invalid("scope", "the phase and stage are not in the workflow");
    const unknown = this.scope.closedStatuses.filter(
      (code) => !stage.statuses.some((status) => status.code === code),
    );
    if (unknown.length) {
      invalid("scope.closedStatuses", `${unknown.join(", ")} not in the stage`);
    }
  }
}
