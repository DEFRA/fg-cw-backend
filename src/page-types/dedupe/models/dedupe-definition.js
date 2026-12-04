import {
  dedupeConfigurationSchema,
  dedupePageSchema,
} from "../dedupe-page.schema.js";
import { assertFormat, checkColumns, compileSort } from "./dedupe-columns.js";
import {
  ExpressionCompiler,
  invalid,
  isCasePath,
  parsePath,
  Scope,
} from "./dedupe-expressions.js";
import { dedupeProcess } from "./dedupe-process.js";

// A grant's `dedupe` page configuration (FGP-1439), checked once and
// compiled into plain metadata. Nothing executable is produced.
//
// The list and the group page have the same shape: `data` builds one row
// (a group on the list, an application on the group page), `columns` shows
// it with platform components, `sort` orders the rows on the built values,
// and `headings` names the columns. The process is code (dedupeProcess,
// dedupe-pages); configuration sets only each page's words and columns.

// The BFF's own values a list column can read besides its data.
const listExtraFields = ["groupHref"];

const compileData = (data, compiler, location) =>
  Object.fromEntries(
    Object.entries(data).map(([column, values]) => [
      column,
      Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
          name,
          compiler.compile(value, `${location}.data.${column}.${name}`),
        ]),
      ),
    ]),
  );

const compileTable = (table, compiler, location, extraFields = []) => {
  checkColumns({
    columns: table.columns,
    data: table.data,
    headings: table.headings,
    extraFields,
    location,
  });
  return {
    data: compileData(table.data, compiler, location),
    columns: table.columns,
    sort: compileSort(table.sort, table.data, location),
    headings: table.headings,
  };
};

// The key name is the last part of the groupBy path:
// `$case.payload.identifiers.sbi` gives `@.key.sbi`.
const compileKeys = (groupBy) => {
  const keys = groupBy.map((entry) => {
    const path = entry.value.slice("$case.".length);
    return { name: path.split(".").at(-1), label: entry.label, path };
  });
  const names = keys.map((key) => key.name);
  const clash = names.find((name, index) => names.indexOf(name) !== index);
  if (clash) {
    invalid("groupBy", `two keys end in "${clash}", so @.key.${clash} clashes`);
  }
  return keys;
};

// The list's status column says how each status looks. When it gives a
// label or a class for one status, it must give one for every status the
// process has, and no others.
const findStatusMaps = (columns) => {
  for (const [column, components] of Object.entries(columns)) {
    const index = components.findIndex(
      (node) =>
        node.component === "status" && (node.labelsMap || node.classesMap),
    );
    if (index !== -1) {
      return { node: components[index], at: `columns.${column}[${index}]` };
    }
  }
  return null;
};

const compileStatusMaps = (columns) => {
  const found = findStatusMaps(columns);
  if (!found) return null;
  for (const map of ["labelsMap", "classesMap"]) {
    const codes = Object.keys(found.node[map] ?? {});
    const missing = dedupeProcess.codes.filter((code) => !codes.includes(code));
    const unknown = codes.filter((code) => !dedupeProcess.codes.includes(code));
    if (missing.length || unknown.length) {
      invalid(
        `${found.at}.${map}`,
        [
          missing.length && `missing ${missing.join(", ")}`,
          unknown.length && `${unknown.join(", ")} is not a status`,
        ]
          .filter(Boolean)
          .join("; "),
      );
    }
  }
  return {
    labelsMap: found.node.labelsMap,
    classesMap: found.node.classesMap,
  };
};

const compareComponents = new Set([
  "paragraph",
  "heading",
  "text",
  "inset-text",
  "line-break",
  "comparison-table",
]);

// Compare (FGP-1683): page content with one comparison-table, whose rows
// read each case with `@.`.
const compileCompare = (compare) => {
  if (!compare) return null;
  if (/"html"\s*:/.test(JSON.stringify(compare.content))) {
    invalid("compare.content", "raw html is not allowed");
  }
  const tables = [];
  compare.content.forEach((node, index) => {
    const at = `compare.content[${index}]`;
    if (!compareComponents.has(node.component)) {
      invalid(at, `unknown component ${node.component}`);
    }
    if (node.component === "comparison-table") tables.push([node, at]);
  });
  if (tables.length !== 1) {
    invalid("compare.content", "needs exactly one comparison-table");
  }
  const [[table, at]] = tables;
  if (!/^\$\.[a-zA-Z]\w*\[\*\]$/.test(table.columnsRef)) {
    invalid(`${at}.columnsRef`, "must name a list, such as $.cases[*]");
  }
  table.sections.forEach((section, s) =>
    section.rows.forEach((row, r) => {
      const location = `${at}.sections[${s}].rows[${r}]`;
      if (!row.text.startsWith("@.")) {
        invalid(`${location}.text`, "must read the case with @.");
      }
      const { parts } = parsePath(row.text.slice(2), `${location}.text`);
      if (!isCasePath(parts)) {
        invalid(`${location}.text`, `unknown case value ${row.text}`);
      }
      if (row.format) assertFormat(row.format, `${location}.format`);
    }),
  );
  return { content: compare.content, table };
};

export class DedupeDefinition {
  constructor(props) {
    Object.assign(this, props);
  }

  // A whole `pages.<pageId>` entry: its title and its page type.
  static compilePage(page) {
    const { error } = dedupePageSchema.validate(page);
    if (error) invalid(error.details[0].path.join("."), error.message);
    return DedupeDefinition.compile(page["page-type"].configuration);
  }

  static compile(configuration) {
    const { value: config, error } =
      dedupeConfigurationSchema.validate(configuration);
    if (error) invalid(error.details[0].path.join("."), error.message);
    if (config.csv && !config.compare) {
      invalid("csv", "needs a compare block to take its rows from");
    }

    const keys = compileKeys(config.groupBy);
    const keyNames = new Set(keys.map((key) => key.name));
    const payloadPaths = new Set(keys.map((key) => key.path));
    const compilerFor = (scope) =>
      new ExpressionCompiler({ scope, keyNames, payloadPaths });

    const list = compileTable(
      { ...config, headings: config.content.headings },
      compilerFor(Scope.LIST),
      "configuration",
      listExtraFields,
    );
    const group = compileTable(config.group, compilerFor(Scope.GROUP), "group");
    const contacts = config.group.contacts
      ? {
          heading: config.group.contacts.heading,
          emptyMessage: config.group.contacts.emptyMessage,
          ...compileTable(
            config.group.contacts,
            compilerFor(Scope.CONTACT),
            "group.contacts",
          ),
        }
      : null;

    return new DedupeDefinition({
      content: config.content,
      assignRoles: config.assign?.requiredRoles ?? null,
      scope: config.scope,
      keys,
      list,
      group,
      contacts,
      compare: compileCompare(config.compare),
      csv: config.csv ?? null,
      statusMaps: compileStatusMaps(config.columns),
      payloadPaths: [...payloadPaths].filter((path) =>
        path.startsWith("payload."),
      ),
    });
  }

  // What makes a group: each key's name and path. Locked once any group for
  // the page has stored progress.
  get grouping() {
    return this.keys.map(({ name, path }) => ({ name, path }));
  }

  get keyNames() {
    return this.keys.map((key) => key.name);
  }

  // A group's status as a tag, as the list's status column shows it.
  statusTag(code) {
    if (this.statusMaps) {
      return { component: "status", text: code, ...this.statusMaps };
    }
    const { text, colour } = dedupeProcess.status(code);
    return { component: "status", text, colour };
  }

  statusLabel(code) {
    return (
      this.statusMaps?.labelsMap?.[code] ?? dedupeProcess.status(code).text
    );
  }

  // Configuration that names positions the workflow does not have is a
  // publishing error, rather than a page that quietly shows nothing.
  assertFits(workflow) {
    const phase = workflow.phases.find(
      (item) => item.code === this.scope.phase,
    );
    if (!phase) invalid("scope.phase", `${this.scope.phase} is not a phase`);
    const stage = phase.stages.find((item) => item.code === this.scope.stage);
    if (!stage) {
      invalid(
        "scope.stage",
        `${this.scope.stage} is not a stage of ${phase.code}`,
      );
    }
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
