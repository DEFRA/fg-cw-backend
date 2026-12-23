import Boom from "@hapi/boom";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import { writeCsv } from "../../../common/write-csv.js";
import { COMPARISON_TABLE } from "../models/dedupe-page.js";
import { buildCompareContext } from "./build-compare-context.js";

const assertCsvPage = (page, caseType, pageId) => {
  if (!page.csv) {
    throw Boom.notFound(
      `Page "${pageId}" of case type "${caseType}" has no CSV download`,
    );
  }
};

const toCell = (lines, emptyValue) =>
  lines.length ? lines.join("\n") : emptyValue;

const toHeaderRow = ({ fixedColumns, caseColumnHeading }, { columns }) => [
  ...fixedColumns,
  ...columns.map(({ text: caseRef }) =>
    caseColumnHeading.replaceAll("{caseRef}", () => caseRef),
  ),
];

const toQuestionRows = ({ emptyValue }, { sections }) =>
  sections.flatMap(({ title, rows }) =>
    rows.map(({ label, values }) => [
      title,
      label,
      ...values.map((lines) => toCell(lines, emptyValue)),
    ]),
  );

// The Compare page's own table, but headed by each case's reference alone, as
// the file has its own case column heading.
const resolveComparison = ({ page, root }) => {
  const table = page.compare.content.find(
    ({ component }) => component === COMPARISON_TABLE,
  );

  return resolveJSONPath({
    root,
    path: { ...table, columnHeading: "@.caseRef" },
  });
};

const downloadDedupeCompare = async ({ user, caseType, pageId, groupKey }) => {
  const { page, group, root } = await buildCompareContext({
    user,
    caseType,
    pageId,
    groupKey,
  });

  assertCsvPage(page, caseType, pageId);

  const { csv } = page;
  const comparison = await resolveComparison({ page, root });

  return {
    filename: csv.filename.replaceAll("{groupKey}", () => group.groupKey),
    content: writeCsv([
      toHeaderRow(csv, comparison),
      ...toQuestionRows(csv, comparison),
    ]),
  };
};

export const downloadDedupeCompareAuditDataBuilder = ([
  { user, caseType, pageId, groupKey },
]) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.DOWNLOAD_DEDUPE_COMPARE,
    },
  ],
  details: {
    security: buildSecurityContext(user),
    caseType,
    pageId,
    groupKey,
  },
  security: buildAuditSecurity(auditActions.DOWNLOAD_DEDUPE_COMPARE),
  segregationRef: `download-dedupe-compare-${user.id}`,
});

export const downloadDedupeCompareUseCase = withAudit(
  downloadDedupeCompare,
  downloadDedupeCompareAuditDataBuilder,
);
