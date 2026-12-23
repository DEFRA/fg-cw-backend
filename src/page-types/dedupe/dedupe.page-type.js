import { COMPARISON_TABLE, DedupePage } from "./models/dedupe-page.js";
import { dedupePageSchema } from "./schemas/dedupe-page.schema.js";

const findStage = (workflow, { phase, stage }) =>
  workflow.phases
    .find((p) => p.code === phase)
    ?.stages.find((s) => s.code === stage);

const checkScope = (workflow, { pageId, scope }) => {
  const { phase, stage, excludeStatuses } = scope;

  if (!workflow.phases.some((p) => p.code === phase)) {
    return `page "${pageId}" scope.phase "${phase}" is not one of its phases`;
  }

  if (!findStage(workflow, scope)) {
    return `page "${pageId}" scope.stage "${stage}" is not one of its positions`;
  }

  const notFound = excludeStatuses.find(
    (statusCode) =>
      !workflow.hasPosition({ phaseCode: phase, stageCode: stage, statusCode }),
  );

  return notFound
    ? `page "${pageId}" scope.excludeStatuses "${notFound}" is not one of its positions`
    : undefined;
};

const checkColumnsHaveData = (pageId, { columns, data }, field = "") => {
  const missing = Object.keys(columns).find((key) => !Object.hasOwn(data, key));

  return missing
    ? `page "${pageId}" ${field}columns.${missing} has no matching ${field}data.${missing}`
    : undefined;
};

const checkBackLinksComplete = ({ pageId, group }) => {
  const index = group.header.findIndex(
    (item) => item.component === "back-link" && !(item.text && item.href),
  );

  return index === -1
    ? undefined
    : `page "${pageId}" group.header[${index}] back-link needs a text and an href`;
};

const checkGroupKeysUnique = ({ pageId, groupKeyNames: names }) => {
  const repeated = names.find((name, i) => names.indexOf(name) !== i);

  return repeated
    ? `page "${pageId}" groupBy has more than one entry ending in "${repeated}", so @.key.${repeated} would clash`
    : undefined;
};

const checkCsv = ({ pageId, csv, compare }) => {
  if (!csv) {
    return undefined;
  }

  if (!compare) {
    return `page "${pageId}" csv requires a compare block`;
  }

  const tables = compare.content.filter(
    ({ component }) => component === COMPARISON_TABLE,
  );

  // The file holds one table, so a second would be left out of it unnoticed.
  return tables.length === 1
    ? undefined
    : `page "${pageId}" csv requires exactly one comparison-table in compare.content`;
};

// The workflow is passed in rather than imported, as the workflow imports the
// page types. Returns the first problem found, for the workflow to report.
const crossCheck = (workflow, pageId, page) => {
  const dedupePage = DedupePage.from(pageId, page);

  return (
    checkScope(workflow, dedupePage) ??
    checkColumnsHaveData(pageId, dedupePage.configuration) ??
    checkColumnsHaveData(pageId, dedupePage.group, "group.") ??
    checkBackLinksComplete(dedupePage) ??
    checkGroupKeysUnique(dedupePage) ??
    checkCsv(dedupePage)
  );
};

export const dedupePageType = {
  schema: dedupePageSchema,
  from: DedupePage.from,
  crossCheck,
};
