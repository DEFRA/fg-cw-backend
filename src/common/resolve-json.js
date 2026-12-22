import jsonata from "jsonata";
import { JSONPath } from "jsonpath-plus";
import { config } from "./config.js";
import { applyFormat } from "./format.js";
import { logger } from "./logger.js";

export const resolveJSONPath = async ({ root, path, row }) => {
  if (path === null) {
    return path;
  }
  if (typeof path === "string") {
    return resolveJSONString({ path, root, row });
  }
  if (Array.isArray(path)) {
    return resolveJSONArray({ path, root, row });
  }
  if (typeof path === "object") {
    return resolveJSONObject({ path, root, row });
  }
  return path;
};

const findsNothing = (values) =>
  values.length === 0 ||
  values[0] === undefined ||
  values[0] === null ||
  values[0] === "";

// The paths in a value, whether it is one path or text with paths in it.
const refsIn = (path) =>
  path
    .split(" ")
    .filter(containsRef)
    .map((word) => matchAffixedRef(word)?.ref ?? word);

// Resolves one value against the root: a JSONata expression, a path, or text
// that may hold paths. Unlike resolveJSONPath, it gives undefined when any path
// finds nothing or an empty value, alone or inside text, so the caller can tell
// a missing value from one given on purpose. An expression's result is kept as
// it is, "" included. A path that can't be evaluated throws.
export const resolveRootValue = async ({ root, path }) => {
  if (isJSONataExpression(path)) {
    return evaluateJSONata({ root, path });
  }
  if (typeof path !== "string" || isLiteralRef(path)) {
    return resolveJSONPath({ root, path });
  }
  if (refsIn(path).some((ref) => findsNothing(evalPath({ root, path: ref })))) {
    return undefined;
  }
  return resolveJSONPath({ root, path });
};

const resolveJSONString = async ({ path, root, row }) => {
  if (isLiteralRef(path)) {
    return path.slice(1);
  }
  if (isJSONataExpression(path)) {
    return await evaluateJSONata({ path, root, row });
  }
  if (isSingleRef(path)) {
    return jp({ root, path, row });
  }
  if (path.split(" ").some(containsRef)) {
    return resolveMultipleRefs({ path, root, row });
  }
  return path;
};

const shouldSpreadArray = (item, resolved) => {
  if (!Array.isArray(resolved)) {
    return false;
  }

  // Spread if the item itself is a repeat, template, or component-container
  if (isRepeat(item) || isTemplate(item) || isComponentContainer(item)) {
    return true;
  }

  // Spread if item is a conditional that resolved to an array of components
  if (isConditional(item) && resolved.length > 0) {
    return resolved.every(
      (r) => r && typeof r === "object" && "component" in r,
    );
  }

  return false;
};

const resolveJSONArray = async ({ path, root, row }) => {
  const results = [];

  for (const item of path) {
    const resolved = await resolveJSONPath({ root, path: item, row });

    // Skip undefined values to prevent sparse arrays in the output
    if (resolved === undefined) {
      continue;
    }

    if (shouldSpreadArray(item, resolved)) {
      results.push(...resolved);
    } else {
      results.push(resolved);
    }
  }

  return results;
};

const resolveJSONObject = async ({ path, root, row }) => {
  const specialCase = await handleSpecialCases({ path, root, row });
  if (specialCase !== null) {
    return specialCase;
  }

  const resolved = await resolveGenericObject({ path, root, row });
  return applyFormatsRecursively(resolved);
};

const handleSpecialCases = async ({ path, root, row }) => {
  if (isConditional(path)) {
    return resolveConditionalComponent({ path, root, row });
  }
  if (isTable(path)) {
    return resolveTableSection({ path, root, row });
  }
  if (isComparisonTable(path)) {
    return resolveComparisonTable({ path, root, row });
  }
  if (isAccordion(path)) {
    return resolveAccordionSection({ path, root, row });
  }
  if (isRepeat(path)) {
    return resolveRepeatComponent({ path, root, row });
  }
  if (isTemplate(path)) {
    return resolveTemplateComponent({ path, root, row });
  }
  if (isComponentContainer(path)) {
    return resolveComponentContainer({ path, root, row });
  }
  return handleUrlTemplate({ path, root, row });
};

const handleUrlTemplate = ({ path, root, row }) => {
  if ("urlTemplate" in path) {
    return resolveUrlTemplate({ path, root, row });
  }
  return null;
};

const isTable = (path) => path.rowsRef && path.rows;
const isComparisonTable = (path) =>
  path.component === "comparison-table" && path.columnsRef && path.sections;
const isAccordion = (path) =>
  path.component === "accordion" && path.itemsRef && path.items;
const isRepeat = (path) =>
  path.component === "repeat" && path.itemsRef && path.items;
const isTemplate = (path) =>
  path.component === "template" && path.templateRef && path.templateKey;
const isComponentContainer = (path) =>
  path.component === "component-container" && path.contentRef;
const hasConditionalBranch = (path) =>
  Object.prototype.hasOwnProperty.call(path, "whenTrue") ||
  Object.prototype.hasOwnProperty.call(path, "whenFalse");

const isConditional = (path) =>
  path.component === "conditional" &&
  path.condition &&
  hasConditionalBranch(path);

const resolveGenericObject = async ({ path, root, row }) => {
  const resolved = {};
  for (const [key, val] of Object.entries(path)) {
    const resolvedValue = await resolveJSONPath({ root, path: val, row });
    if (resolvedValue !== undefined) {
      resolved[key] = resolvedValue;
    }
  }

  if ("component" in path && !resolved.component) {
    resolved.component = "text";
  }

  return resolved;
};

const applyFormatsRecursively = (obj) => {
  if (Array.isArray(obj)) {
    return obj.map(applyFormatsRecursively);
  }

  if (typeof obj === "object" && obj !== null) {
    return applyFormatsToObject(obj);
  }

  return obj;
};

const applyFormatsToObject = (obj) => {
  const result = { ...obj };

  if (result.format && result.text !== undefined) {
    result.text = applyFormat(result.text, result.format);
    delete result.format;
  }

  Object.keys(result).forEach((key) => {
    result[key] = applyFormatsRecursively(result[key]);
  });

  return result;
};

const resolveUrlTemplate = async ({ path, root, row }) => {
  const template = await resolveJSONPath({ root, path: path.urlTemplate, row });
  const params = await resolveJSONPath({ root, path: path.params || {}, row });
  return populateUrlTemplate(template, params);
};

const resolveTableSection = async ({ path, root, row }) => {
  const { rowsRef, rows, ...resolvable } = path;
  const dataRows = await resolveDataRef({ root, path: rowsRef, row });

  const tableRows = await Promise.all(
    dataRows.map((rowItem) =>
      resolveJSONPath({ root, path: rows, row: rowItem }),
    ),
  );

  const resolvedSection = await resolveJSONPath({
    root,
    path: resolvable,
    row,
  });
  resolvedSection.rows = tableRows;

  return resolvedSection;
};

const isAnswered = (value) =>
  value !== undefined && value !== null && value !== "";

// A value is the list of lines to show, one per item of a list answer. A
// missing answer gives no lines, for the frontend to show the emptyValue.
const toLines = (value, format) =>
  toArray(value)
    .filter(isAnswered)
    .map((line) => (format ? applyFormat(line, format) : line));

const resolveComparisonRow = async ({ path, root, row, items }) => {
  const { label, text, format } = path;

  const values = await Promise.all(
    items.map(async (item) =>
      toLines(await resolveJSONPath({ root, path: text, row: item }), format),
    ),
  );

  return {
    label: await resolveJSONPath({ root, path: label, row }),
    values,
  };
};

const resolveComparisonSection = async ({ path, root, row, items }) => ({
  title: await resolveJSONPath({ root, path: path.title, row }),
  rows: await Promise.all(
    path.rows.map((rowPath) =>
      resolveComparisonRow({ path: rowPath, root, row, items }),
    ),
  ),
});

// One column per item of columnsRef. Each row's text is read against every
// item in turn, so @. is the item.
const resolveComparisonTable = async ({ path, root, row }) => {
  const { columnsRef, columnHeading, sections, ...resolvable } = path;
  const items = await resolveDataRef({ root, path: columnsRef, row });

  const resolvedTable = await resolveJSONPath({
    root,
    path: resolvable,
    row,
  });

  resolvedTable.columns = await Promise.all(
    items.map(async (item) => ({
      text: await resolveJSONPath({ root, path: columnHeading, row: item }),
    })),
  );
  resolvedTable.sections = await Promise.all(
    sections.map((section) =>
      resolveComparisonSection({ path: section, root, row, items }),
    ),
  );

  return resolvedTable;
};

const resolveAccordionSection = async ({ path, root, row }) => {
  const { itemsRef, items, ...resolvable } = path;
  const dataItems = await resolveDataRef({ root, path: itemsRef, row });

  const accordionItems = await Promise.all(
    dataItems.map((itemData) =>
      resolveJSONPath({ root, path: items, row: itemData }),
    ),
  );

  const resolvedSection = await resolveJSONPath({
    root,
    path: resolvable,
    row,
  });
  resolvedSection.items = accordionItems;

  return resolvedSection;
};

const resolveRepeatComponent = async ({ path, root, row }) => {
  const { itemsRef, items, beforeContent, emptyContent } = path;
  const dataItems = await resolveDataRef({ root, path: itemsRef, row });

  if (!dataItems.length) {
    return await resolveOptionalContentArray({
      root,
      path: emptyContent,
      row,
    });
  }

  const repeatedItems = await resolveOptionalContentArray({
    root,
    path: beforeContent,
    row,
  });
  const resolvedItems = await Promise.all(
    dataItems.map((itemData) =>
      resolveJSONPath({ root, path: items, row: itemData }),
    ),
  );
  for (const resolved of resolvedItems) {
    if (Array.isArray(resolved)) {
      repeatedItems.push(...resolved);
    } else {
      repeatedItems.push(resolved);
    }
  }

  return repeatedItems;
};

const resolveOptionalContentArray = async ({ root, path, row }) => {
  if (path === undefined) {
    return [];
  }

  const resolved = await resolveJSONPath({
    root,
    path,
    row,
  });

  return toArray(resolved);
};

const resolveTemplateComponent = async ({ path, root, row }) => {
  const dataRow = await resolveTemplateDataRow({ path, root, row });
  const templateGroup = await resolveJSONPath({
    root,
    path: path.templateRef,
    row,
  });
  const templateKey = await resolveJSONPath({
    root,
    path: path.templateKey,
    row,
  });
  const templateContent = templateGroup?.[templateKey]?.content;

  if (!Array.isArray(templateContent)) {
    return [];
  }

  return resolveJSONPath({
    root,
    path: templateContent,
    row: dataRow,
  });
};

const resolveTemplateDataRow = async ({ path, root, row }) => {
  if (!path.dataRef) {
    return row;
  }

  const [resolvedRow = ""] = await resolveDataRef({
    root,
    path: path.dataRef,
    row,
  });
  return resolvedRow;
};

const resolveComponentContainer = async ({ path, root, row }) => {
  const { contentRef } = path;
  const content = JSONPath({ json: root, path: contentRef });
  const dataItems = content[0] || [];

  return Promise.all(
    dataItems.map((item) => resolveJSONPath({ root, path: item, row })),
  );
};

const evaluateConditionalWithRow = async ({ condition, root, row }) => {
  try {
    const expression = condition
      .replace("jsonata:", "")
      .replace(/@\./g, "$row.");
    const compiledExpression = jsonata(expression);
    compiledExpression.assign("row", row);
    return await compiledExpression.evaluate(root);
  } catch (error) {
    // Log JSONata evaluation errors and return undefined to allow graceful degradation
    logger.warn(error, `JSONata ${condition} resulted in code ${error.code})`);
    return undefined;
  }
};

const evaluateConditionResult = (conditionResult) => {
  if (Array.isArray(conditionResult)) {
    return conditionResult.length > 0 && Boolean(conditionResult[0]);
  }
  return Boolean(conditionResult);
};

const hasRowReference = ({ row, condition }) => {
  return row && isJSONataExpression(condition) && condition.includes("@.");
};

const resolveConditionalComponent = async ({ path, root, row }) => {
  const { condition, whenTrue, whenFalse } = path;

  const conditionResult = hasRowReference({ row, condition })
    ? await evaluateConditionalWithRow({ condition, root, row })
    : await resolveDataRef({ root, path: condition, row });

  const isTrue = evaluateConditionResult(conditionResult);
  const selectedComponent = isTrue ? whenTrue : whenFalse;
  if (selectedComponent === undefined) {
    return undefined;
  }
  return resolveJSONPath({ root, path: selectedComponent, row });
};

// A simple ref with other text stuck to it, e.g. "E:@.easting" or "@.value%".
// The suffix cannot start a JSONPath filter or index, so "$.a[?(@.b)]" stays
// one ref.
const AFFIXED_REF =
  /^([^@$\\]*)([@$]\.[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*)([^\w.[\]@$\\]*)$/;

const matchAffixedRef = (word) => {
  const match = word.match(AFFIXED_REF);

  if (!match) {
    return null;
  }

  const [, prefix, ref, suffix] = match;
  return prefix || suffix ? { prefix, ref, suffix } : null;
};

const containsRef = (word) => isRef(word) || matchAffixedRef(word) !== null;

const isSingleRef = (path) =>
  isRef(path) && !path.includes(" ") && !matchAffixedRef(path);

const resolveWord = ({ word, root, row }) => {
  const affixed = matchAffixedRef(word);

  if (affixed) {
    const value = jp({ root, path: affixed.ref, row });
    return `${affixed.prefix}${value}${affixed.suffix}`;
  }

  return isRef(word) ? jp({ root, path: word, row }) : word;
};

// Refs that resolve to nothing are dropped; literal words, including the empty
// word left by a trailing space, are kept.
const isEmptyRef = (word, value) => isSingleRef(word) && value === "";

const resolveMultipleRefs = ({ path, root, row }) =>
  path
    .split(" ")
    .map((word) => [word, resolveWord({ word, root, row })])
    .filter(([word, value]) => !isEmptyRef(word, value))
    .map(([, value]) => value)
    .join(" ");

const CASE_ROOT = "$case.";

// The last segment of a `$case.` path, e.g. "sbi" for $case.payload.identifiers.sbi.
export const caseRefName = (path) => path.split(".").at(-1);

export const resolveCaseRef = ({ kase, path }) =>
  jp({ root: kase, path: `$.${path.slice(CASE_ROOT.length)}` });

const isRef = (path) => isRootRef(path) || isRowRef(path);
export const isRootRef = (path) =>
  typeof path === "string" && path.startsWith("$.");
export const isRowRef = (path) =>
  typeof path === "string" && path.startsWith("@.");
const isLiteralRef = (path) =>
  typeof path === "string" &&
  (path.startsWith("\\$.") || path.startsWith("\\@."));
export const isJSONataExpression = (path) =>
  typeof path === "string" && path.startsWith("jsonata:");

export const compileJSONataExpression = (path) =>
  jsonata(path.replace("jsonata:", "").replaceAll("@.", "$row."));

const toArray = (value) => {
  if (Array.isArray(value)) {
    return value;
  }
  if (value === undefined || value === null) {
    return [];
  }
  return [value];
};

const resolveDataRef = async ({ root, path, row }) => {
  if (typeof path !== "string") {
    return [];
  }
  if (isJSONataExpression(path)) {
    return toArray(await evaluateJSONata({ path, root, row }));
  }
  return evalPath({ root, path, row });
};

const evaluateJSONata = async ({ path, root, row }) => {
  try {
    const compiledExpression = compileJSONataExpression(path);
    if (row !== undefined && row !== null) {
      compiledExpression.assign("row", row);
    }
    return await compiledExpression.evaluate(root);
  } catch (error) {
    // Log JSONata evaluation errors and return undefined to allow graceful degradation
    logger.warn(error, `JSONata ${path} resulted in code ${error.code})`);
    return undefined;
  }
};

// Return a single value for a JSONPath (first match or empty string).
export const jp = ({ root, path, row }) => {
  const out = evalPath({ root, path, row });
  return out.length ? out[0] : "";
};

const evalPath = ({ root, path, row }) => {
  if (typeof path !== "string") {
    return [];
  }
  if (isLiteralRef(path)) {
    return [];
  }
  if (isRootRef(path)) {
    return JSONPath({ json: root, path });
  }
  if (isRowRef(path)) {
    return resolveRow({ path, row });
  }
  return JSONPath({ json: root, path });
};

const resolveRow = ({ path, row }) => {
  if (row === null) {
    return [];
  }
  const jsonPath = "$." + path.slice(2);
  return JSONPath({ json: row, path: jsonPath });
};

export const populateUrlTemplate = (template, params) => {
  const withEnvironment = template.replace(
    "%ENVIRONMENT%",
    config.get("cdpEnvironment"),
  );
  return withEnvironment.replace(/\{([^}]{0,100})}/g, (_, key) =>
    encodeURIComponent(params[key] ?? ""),
  );
};

export const evaluateTaskCondition = async ({ condition, root }) => {
  if (!condition) {
    return true;
  }
  const conditionResult = await resolveDataRef({ root, path: condition });
  return evaluateConditionResult(conditionResult);
};
