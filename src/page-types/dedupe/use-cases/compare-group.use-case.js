import { auditActions } from "../../../common/audit-constants.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { applyFormat } from "../../../common/format.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import { interpolate, interpolateRoot } from "../models/dedupe-columns.js";
import { read } from "../models/dedupe-expressions.js";
import { caseContext } from "./build-dedupe-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { loadIssue } from "./load-issues.js";

// Compare (FGP-1683) and its CSV download (FGP-1684). Both come from the
// page's `compare` block: its content, with one comparison-table whose rows
// are read against each application in the group. The endpoint loads each
// case's whole payload, so a row can show any answer.

const isEmpty = (value) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

// One answer as text: a list shows each item on its own line, and an item
// with a label and a value (such as a project item) shows both.
const asText = (value, format) => {
  if (value !== null && typeof value === "object") {
    return "label" in value && "value" in value
      ? `${value.label}: ${value.value}`
      : null;
  }
  return format ? applyFormat(value, format) : String(value);
};

const answer = (kase, row) => {
  const value = read(kase, row.text.slice(2).split("."));
  if (isEmpty(value)) return null;
  if (Array.isArray(value)) {
    const items = value.map((item) => asText(item, row.format));
    return items.filter((item) => item !== null);
  }
  return asText(value, row.format);
};

// The comparison-table as the frontend renders it: one column per case,
// rows grouped under section headings, `null` for a missing answer.
const resolveComparisonTable = async (table, root) => {
  const cases = root[table.columnsRef.slice(2, -3)] ?? [];
  return {
    component: "comparison-table",
    ...(table.caption && {
      caption: String(interpolateRoot(table.caption, root)),
    }),
    emptyValue: table.emptyValue ?? "",
    columns: cases.map((kase) => ({
      text: String(interpolate(table.columnHeading, kase)),
    })),
    sections: table.sections.map((section) => ({
      title: section.title,
      rows: section.rows.map((row) => ({
        label: row.label,
        values: cases.map((kase) => answer(kase, row)),
      })),
    })),
  };
};

// A content component's texts: `jsonata:` through the platform resolver,
// anything else with its `$.` references filled in.
const resolveContent = async (node, root) => {
  if (typeof node === "string") {
    return node.startsWith("jsonata:")
      ? resolveJSONPath({ root, path: node })
      : interpolateRoot(node, root);
  }
  if (Array.isArray(node)) {
    return Promise.all(node.map((item) => resolveContent(item, root)));
  }
  if (node !== null && typeof node === "object") {
    const entries = await Promise.all(
      Object.entries(node).map(async ([prop, value]) => [
        prop,
        await resolveContent(value, root),
      ]),
    );
    return Object.fromEntries(entries);
  }
  return node;
};

const compareRoot = (page, membership) => ({
  group: { key: membership.key.values },
  cases: membership.cases.map((member) => caseContext(page, member)),
});

const loadCompare = async ({ page, key }) => {
  const { membership } = await loadIssue(page, key, undefined, {
    fullPayload: true,
  });
  const root = compareRoot(page, membership);
  const { content, table } = page.definition.compare;
  const components = [];
  for (const node of content) {
    components.push(
      node === table
        ? await resolveComparisonTable(node, root)
        : await resolveContent(node, root),
    );
  }
  return {
    membership,
    components,
    table: components[content.indexOf(table)],
  };
};

const titleOf = (components, fallback) =>
  components.find((node) => node.component === "heading")?.text ?? fallback;

const viewComparePage = async ({ page, key }, user) => {
  const { components } = await loadCompare({ page, key });
  return createPageResponse({
    user,
    data: {
      title: titleOf(components, page.title),
      // Opens in its own tab, full width, as in the prototype.
      fullWidth: true,
      errorList: [],
      components,
    },
  });
};

// Lets spreadsheet programs read the file as UTF-8, so "£" survives.
const BOM = "\uFEFF";

// Spreadsheet programs run a cell that starts with one of these.
const formulaStart = /^[=+\-@\t\r]/;

const csvCell = (value) => {
  const textValue = String(value ?? "");
  const safe = formulaStart.test(textValue) ? `'${textValue}` : textValue;
  return `"${safe.replaceAll('"', '""')}"`;
};

const fill = (pattern, values) =>
  pattern.replace(/\{(\w+)\}/g, (_, name) =>
    values[name] === undefined ? "" : String(values[name]),
  );

const csvFor = ({ page, membership, table }) => {
  const { csv } = page.definition;
  const empty = csv.emptyValue ?? "";
  const lines = [
    [
      ...csv.fixedColumns,
      ...membership.cases.map((member) =>
        fill(csv.caseColumnHeading, { caseRef: member.caseRef }),
      ),
    ],
    ...table.sections.flatMap((section) =>
      section.rows.map((row) => [
        section.title,
        row.label,
        ...row.values.map((value) => {
          if (value === null) return empty;
          return Array.isArray(value) ? value.join("\n") : value;
        }),
      ]),
    ),
  ];
  // The key values in groupBy order, joined with "_".
  const groupKey = page.definition.keys
    .map(({ name }) => membership.key.values[name])
    .join("_");
  return {
    filename: fill(csv.filename, { groupKey }).replace(/[^\w.-]/g, "-"),
    contentType: "text/csv; charset=utf-8",
    content: `${BOM}${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`,
  };
};

const downloadCsv = async ({ page, key }) => {
  const { membership, table } = await loadCompare({ page, key });
  return { download: csvFor({ page, membership, table }) };
};

export const viewCompare = withAudit(
  (command) => viewComparePage(command.located, command.user),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUE),
);

export const viewCompareCsv = withAudit(
  (command) => downloadCsv(command.located),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUE),
);
