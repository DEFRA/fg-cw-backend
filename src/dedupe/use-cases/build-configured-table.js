import { formatValue, issueStatusComponent } from "./dedupe-presentation.js";

// Turns a compiled table definition and the rows' facts into resolved
// components the frontend renders as they are. Nothing here is grant
// specific: the definition decides what is shown, this only evaluates it.

const read = (object, path) =>
  path.split(".").reduce((value, name) => value?.[name], object);

const asScalar = (value) => {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined || value === null) return null;
  if (["string", "number", "boolean"].includes(typeof value)) return value;
  return null;
};

const functions = {
  count: (cases) => cases.length,
  first: (cases, slot) => cases[0]?.source?.[slot] ?? null,
  sum: (cases, slot) =>
    cases.reduce(
      (total, kase) =>
        typeof kase.source?.[slot] === "number"
          ? total + kase.source[slot]
          : total,
      0,
    ),
};

// `facts` holds what a source may read: `issue` for summary rows, `case`
// for issue rows, and `collections` for summary functions.
export const evaluateSource = (source, facts) => {
  switch (source.kind) {
    case "issue":
      return asScalar(read(facts.issue, source.path));
    case "case":
      return asScalar(
        source.slot
          ? facts.case.source?.[source.slot]
          : facts.case[source.field === "status" ? "statusCode" : source.field],
      );
    case "call":
      return asScalar(
        functions[source.name](
          facts.collections[source.collection],
          source.slot,
        ),
      );
    default:
      return source.value;
  }
};

const fill = (parts, values) =>
  parts
    .map((part) => (part.kind === "ref" ? values[part.field] : part.value))
    .join("");

const resolvers = {
  "issue-status": ({ text, classes }) => ({
    ...issueStatusComponent(text),
    ...(classes && { classes }),
  }),
  "case-status": ({ text }, context) => ({
    component: "status",
    ...context.caseStatus(text),
  }),
  "key-value-list": ({ rows, emptyText }) => ({
    component: "key-value-list",
    rows: rows.filter((row) => row.text.trim() !== ""),
    emptyText,
  }),
};

const fillProps = (props, values) =>
  Object.fromEntries(
    Object.entries(props).map(([prop, value]) => {
      if (prop === "rows") {
        return [
          prop,
          value.map((row) => ({
            label: fill(row.label, values),
            text: fill(row.text, values),
          })),
        ];
      }
      return [prop, Array.isArray(value) ? fill(value, values) : value];
    }),
  );

const resolveComponent = ({ component, ...props }, values, context) => {
  const filled = fillProps(props, values);
  return resolvers[component]
    ? resolvers[component](filled, context)
    : { component, ...filled };
};

// One row: raw values per column (for sorting) and resolved cells.
export const buildConfiguredRow = (table, facts, context) => {
  const raw = {};
  const cells = table.columns.map((column) => {
    raw[column.id] = {};
    const display = { href: context.href };
    for (const [field, { source, format }] of Object.entries(column.data)) {
      const value = evaluateSource(source, facts);
      raw[column.id][field] = value;
      display[field] = formatValue(value, format);
    }
    return column.components.map((component) =>
      resolveComponent(component, display, context),
    );
  });
  return { raw, cells };
};

const typeRank = { number: 0, string: 1, boolean: 2 };

// Missing values stay last in either direction; types never coerce.
const compare = (left, right, direction) => {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  const rank = typeRank[typeof left] - typeRank[typeof right];
  return (rank || (left < right ? -1 : 1)) * direction;
};

export const sortConfiguredRows = (rows, table, tieBreak) =>
  [...rows].sort((left, right) => {
    for (const { column, field, direction } of table.sort) {
      const order = compare(
        left.raw[column][field],
        right.raw[column][field],
        direction,
      );
      if (order) return order;
    }
    return tieBreak(left).localeCompare(tieBreak(right));
  });

export const tableHead = (table) =>
  table.columns.map((column) => ({ text: column.heading }));
