import {
  applyFormat,
  formatFunctions,
  parseFormatString,
} from "../../../common/format.js";
import { invalid, read } from "./dedupe-expressions.js";

// A dedupe table's `columns`: one list of platform components per column,
// read against that column's built data with `@.`. A reference can sit
// anywhere in a text ("E:@.easting", "@.value%"), and a text that is only
// one reference keeps the value's type, so `format` and `itemsRef` work.

const reference = /@\.([a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*)/g;
const wholeReference = /^@\.([a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*)$/;
const otherExpression = /(\$\.|\$case\.|\$group\.|jsonata:|function:)/;

// Components a column may use. `repeat` repeats its `items` for each entry
// of `itemsRef`, read with `@.` as the entry.
const columnComponents = new Set([
  "text",
  "hint",
  "url",
  "status",
  "paragraph",
  "repeat",
  "summary-list",
  "line-break",
]);
// Literal display maps: a status code to its label or tag classes.
const literalMaps = new Set(["labelsMap", "classesMap"]);
const forbiddenProps = new Set([
  "html",
  "rowsRef",
  "contentRef",
  "templateRef",
  "urlTemplate",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const assertFormat = (format, location) => {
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

const checkText = (text, fields, location) => {
  if (otherExpression.test(text)) {
    invalid(location, `${text}: a column reads its data with @. only`);
  }
  if (!fields) return;
  for (const [, path] of text.matchAll(reference)) {
    const field = path.split(".")[0];
    if (!fields.has(field)) invalid(location, `unknown field @.${path}`);
  }
};

const checkMap = (map, location) => {
  if (
    !isObject(map) ||
    !Object.values(map).every((value) => typeof value === "string")
  ) {
    invalid(location, "must map each code to a text");
  }
  if (Object.values(map).some((value) => /[@$]\./.test(value))) {
    invalid(location, "must hold literal texts");
  }
};

// `fields` is null inside a repeat, whose entries are not known up front.
// eslint-disable-next-line complexity -- One check per kind of property.
const checkComponent = (node, fields, location) => {
  if (!isObject(node) || typeof node.component !== "string") {
    invalid(location, "must be a component");
  }
  if (!columnComponents.has(node.component)) {
    invalid(location, `unknown component ${node.component}`);
  }
  for (const [prop, value] of Object.entries(node)) {
    const at = `${location}.${prop}`;
    if (forbiddenProps.has(prop)) invalid(at, "is not available here");
    if (prop === "component") continue;
    if (prop === "format") assertFormat(value, at);
    else if (literalMaps.has(prop)) checkMap(value, at);
    else if (node.component === "repeat" && prop === "items") {
      checkComponents(value, null, at);
    } else checkValue(value, fields, at);
  }
  if (node.component === "repeat") {
    if (!wholeReference.test(node.itemsRef ?? "")) {
      invalid(`${location}.itemsRef`, "must be one @. reference");
    }
    if (!Array.isArray(node.items)) invalid(`${location}.items`, "is required");
  }
};

const checkValue = (value, fields, location) => {
  if (typeof value === "string") return checkText(value, fields, location);
  if (Array.isArray(value)) {
    return value.forEach((item, index) =>
      checkValue(item, fields, `${location}[${index}]`),
    );
  }
  if (isObject(value)) {
    if ("component" in value) return checkComponent(value, fields, location);
    for (const [prop, item] of Object.entries(value)) {
      checkValue(item, fields, `${location}.${prop}`);
    }
  }
  return undefined;
};

export const checkComponents = (components, fields, location) => {
  if (!Array.isArray(components)) invalid(location, "must be a list");
  components.forEach((node, index) =>
    checkComponent(node, fields, `${location}[${index}]`),
  );
};

// Every column has data to read and a heading; `extraFields` are the BFF's
// own values each column can also read, such as `groupHref`.
export const checkColumns = ({
  columns,
  data,
  headings,
  extraFields = [],
  location,
}) => {
  for (const [column, components] of Object.entries(columns)) {
    const at = `${location}.columns.${column}`;
    if (!Object.hasOwn(data, column)) {
      invalid(at, `has no matching ${location}.data.${column}`);
    }
    if (!Object.hasOwn(headings, column)) {
      invalid(at, `has no heading (${location}.headings.${column})`);
    }
    checkComponents(
      components,
      new Set([...Object.keys(data[column]), ...extraFields]),
      at,
    );
  }
};

// `@.<column>.<field>`, which must be one of the built values.
export const compileSort = (sort, data, location) =>
  sort.map((entry, index) => {
    const at = `${location}.sort[${index}].value`;
    const match = /^@\.([a-zA-Z]\w*)\.([a-zA-Z]\w*)$/.exec(entry.value);
    if (!match || !data[match[1]] || !Object.hasOwn(data[match[1]], match[2])) {
      invalid(at, `${entry.value} is not one of the ${location}.data values`);
    }
    return {
      column: match[1],
      field: match[2],
      direction: entry.order === "ascending" ? 1 : -1,
    };
  });

const typeRank = { number: 0, string: 1, boolean: 2, object: 3 };

// Missing values stay last in either direction; types never coerce.
const compare = (left, right, direction) => {
  if (left === right) return 0;
  if (left === null || left === undefined) return 1;
  if (right === null || right === undefined) return -1;
  const rank = typeRank[typeof left] - typeRank[typeof right];
  return (rank || (left < right ? -1 : 1)) * direction;
};

// `rows` hold their built `data`; `tieBreak` gives each a stable string.
export const sortRows = (rows, sort, tieBreak) =>
  [...rows].sort((left, right) => {
    for (const { column, field, direction } of sort) {
      const order = compare(
        left.data[column][field],
        right.data[column][field],
        direction,
      );
      if (order) return order;
    }
    return tieBreak(left).localeCompare(tieBreak(right));
  });

const fillReferences = (pattern, whole) => (text, source) => {
  const match = whole.exec(text);
  if (match) return read(source, match[1].split(".")) ?? "";
  return text.replace(pattern, (_, path) => {
    const value = read(source, path.split("."));
    return value === null || value === undefined ? "" : String(value);
  });
};

// A text with its `@.` references filled in from `row`.
export const interpolate = fillReferences(reference, wholeReference);

// A text with its `$.` references filled in from the page's root, so
// "SBI $.group.key.sbi," keeps its comma.
export const interpolateRoot = fillReferences(
  /\$\.([a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*)/g,
  /^\$\.([a-zA-Z]\w*(?:\.[a-zA-Z]\w*)*)$/,
);

const asList = (value) => {
  if (Array.isArray(value)) return value;
  return value === null || value === undefined || value === "" ? [] : [value];
};

const resolveValue = (value, row) => {
  if (typeof value === "string") return interpolate(value, row);
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      isObject(item) && "component" in item
        ? resolveComponent(item, row)
        : [resolveValue(item, row)],
    );
  }
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([prop, item]) => [
        prop,
        resolveValue(item, row),
      ]),
    );
  }
  return value;
};

const asText = (value) =>
  value === null || value === undefined ? "" : String(value);

const formatText = (value, format) =>
  format && value !== "" ? applyFormat(value, format) : asText(value);

// One configured component as the platform components it becomes: a repeat
// becomes its items once per entry, anything else one component.
export const resolveComponent = (node, row) => {
  if (node.component === "repeat") {
    return asList(interpolate(node.itemsRef, row)).flatMap((entry) =>
      node.items.flatMap((item) => resolveComponent(item, entry)),
    );
  }
  const resolved = {};
  for (const [prop, value] of Object.entries(node)) {
    if (prop === "format") continue;
    resolved[prop] = literalMaps.has(prop) ? value : resolveValue(value, row);
  }
  if ("text" in resolved)
    resolved.text = formatText(resolved.text, node.format);
  // A tag with nothing to say is left out rather than shown empty.
  if (node.component === "status" && resolved.text === "") return [];
  return [resolved];
};

// A column's components as one table cell.
export const resolveCell = (components, row) => {
  const items = components.flatMap((node) => resolveComponent(node, row));
  return items.length === 1 ? items[0] : { component: "container", items };
};
