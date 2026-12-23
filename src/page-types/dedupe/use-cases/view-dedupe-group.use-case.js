import Boom from "@hapi/boom";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import {
  createCompareCsvHref,
  createCompareHref,
  createDedupePagePath,
} from "./dedupe-page-paths.js";
import { findDedupeGroup } from "./find-dedupe-group.js";
import { loadDedupePageCases } from "./load-dedupe-page-cases.js";
import {
  resolveTableRow,
  sortBy,
  toTableHead,
} from "./resolve-dedupe-table.js";
import { toCaseContext } from "./to-case-context.js";

const assertGroupPage = (page, caseType, pageId) => {
  if (!page.group) {
    throw Boom.notFound(
      `Page "${pageId}" of case type "${caseType}" has no group page`,
    );
  }
};

const createHeaderRoot = ({ caseType, page, group }) => {
  const paths = { caseType, pageId: page.pageId, groupKey: group.groupKey };

  return {
    group: { key: group.key },
    listHref: createDedupePagePath(paths),
    ...(page.compare && { compareHref: createCompareHref(paths) }),
    ...(page.csv && page.compare && { csvHref: createCompareCsvHref(paths) }),
  };
};

const viewDedupeGroup = async ({ user, caseType, pageId, groupKey }) => {
  const { workflow, page, cases } = await loadDedupePageCases({
    user,
    caseType,
    pageId,
  });

  assertGroupPage(page, caseType, pageId);

  const group = findDedupeGroup({ page, cases, groupKey });
  const { header, assignedToLabel, sort, data, headings, columns } = page.group;

  const contexts = sortBy(
    group.cases.map((kase) => toCaseContext(workflow, kase)),
    sort,
  );

  const rows = await Promise.all(
    contexts.map((context) => resolveTableRow({ data, columns, context })),
  );

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      header: await resolveJSONPath({
        root: createHeaderRoot({ caseType, page, group }),
        path: header,
      }),
      assignedToLabel,
      table: {
        head: toTableHead(columns, headings),
        rows: rows.map(({ cells }) => cells),
      },
    },
  });
};

export const viewDedupeGroupAuditDataBuilder = ([
  { user, caseType, pageId, groupKey },
]) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.VIEW_DEDUPE_GROUP,
    },
  ],
  details: {
    security: buildSecurityContext(user),
    caseType,
    pageId,
    groupKey,
  },
  security: buildAuditSecurity(auditActions.VIEW_DEDUPE_GROUP),
  segregationRef: `view-dedupe-group-${user.id}`,
});

export const viewDedupeGroupUseCase = withAudit(
  viewDedupeGroup,
  viewDedupeGroupAuditDataBuilder,
);
