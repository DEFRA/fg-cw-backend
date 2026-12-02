import { applyFormat } from "../../common/format.js";
import { resolveJSONPath } from "../../common/resolve-json.js";

// Builds a configured table the same way for both Clean the list pages:
// evaluate `fields` against each row's subject (an issue or an application),
// sort on the raw values, then let the platform resolve the `table`
// component's cells against the built rows. Nothing here is grant specific.

const read = (object, path) =>
  path.split(".").reduce((value, name) => value?.[name], object);

// Rows hold plain values; a status stays an object so cells can read its
// text and colour.
const asValue = (value) => {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined || value === null) return null;
  if (["string", "number", "boolean"].includes(typeof value)) return value;
  if (typeof value === "object" && "code" in value) return value;
  return null;
};

const memberValues = (members, path) =>
  members.map((member) => asValue(read(member, path)));

const functions = {
  count: (members) => members.length,
  first: (members, path) => memberValues(members, path)[0] ?? null,
  sum: (members, path) =>
    memberValues(members, path).reduce(
      (total, value) => (typeof value === "number" ? total + value : total),
      0,
    ),
};

const evaluate = (source, subject) => {
  switch (source.kind) {
    case "path":
      return asValue(read(subject, source.path));
    case "call":
      return asValue(
        functions[source.name](
          read(subject, source.collection) ?? [],
          source.member,
        ),
      );
    default:
      return source.value;
  }
};

export const evaluateField = ({ source, format }, subject) => {
  const value = evaluate(source, subject);
  return format && value !== null ? applyFormat(value, format) : value;
};

// One row: raw values for sorting, and display values for the cells.
export const buildFieldRow = (table, subject, href) => {
  const raw = {};
  const values = { href };
  for (const [name, field] of Object.entries(table.fields)) {
    raw[name] = evaluate(field.source, subject);
    values[name] =
      field.format && raw[name] !== null
        ? applyFormat(raw[name], field.format)
        : (raw[name] ?? "");
  }
  return { raw, values };
};

const typeRank = { number: 0, string: 1, boolean: 2, object: 3 };
const sortable = (value) =>
  value !== null && typeof value === "object" ? value.code : value;

// Missing values stay last in either direction; types never coerce.
const compare = (left, right, direction) => {
  if (left === right) return 0;
  if (left === null || left === undefined) return 1;
  if (right === null || right === undefined) return -1;
  const rank = typeRank[typeof left] - typeRank[typeof right];
  return (rank || (left < right ? -1 : 1)) * direction;
};

export const sortRows = (rows, table, tieBreak) =>
  [...rows].sort((left, right) => {
    for (const { field, direction } of table.sort) {
      const order = compare(
        sortable(left.raw[field]),
        sortable(right.raw[field]),
        direction,
      );
      if (order) return order;
    }
    return tieBreak(left).localeCompare(tieBreak(right));
  });

// The one component the platform does not have: a key-value list drops the
// rows with nothing to show.
const tidy = (cell) => {
  if (Array.isArray(cell)) return cell.map(tidy);
  if (cell?.component === "key-value-list") {
    return {
      ...cell,
      rows: cell.rows.filter((row) => String(row.text ?? "").trim() !== ""),
    };
  }
  if (cell?.component === "container") {
    return { ...cell, items: tidy(cell.items) };
  }
  return cell;
};

// The platform table component, filled from the already sorted rows.
export const resolveTable = async (table, rows, { caption } = {}) => {
  const resolved = await resolveJSONPath({
    root: { rows: rows.map((row) => row.values) },
    path: {
      component: "table",
      head: table.head,
      rowsRef: "$.rows[*]",
      rows: table.rows,
    },
  });
  return {
    ...resolved,
    ...(caption && { caption, captionClasses: "govuk-visually-hidden" }),
    rows: resolved.rows.map(tidy),
  };
};
