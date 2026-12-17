import Boom from "@hapi/boom";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { logger } from "../../../common/logger.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import { createDedupePagePath } from "./dedupe-page-paths.js";
import { loadDedupePageCases } from "./load-dedupe-page-cases.js";
import {
  resolveTableRow,
  sortBy,
  toTableHead,
} from "./resolve-dedupe-table.js";

const HTTP_NOT_FOUND = 404;

const createCaseHref = (kase) => `/cases/${encodeURIComponent(kase._id)}`;

const assertGroupPage = (page, caseType, pageId) => {
  if (!page.group) {
    throw Boom.notFound(
      `Page "${pageId}" of case type "${caseType}" has no group page`,
    );
  }
};

const findGroup = ({ page, cases, groupKey }) => {
  const group = page.findGroup(cases, groupKey);

  if (!group) {
    throw Boom.notFound(
      `Group "${groupKey}" not found for page "${page.pageId}"`,
    );
  }

  return group;
};

// A case whose status the workflow no longer has still gets a row.
// Only a 404 (status removed from the workflow) is degraded; other errors
// propagate so they are not hidden.
const findStatus = (workflow, kase) => {
  try {
    return workflow.getStatus(kase.position);
  } catch (error) {
    if (!Boom.isBoom(error, HTTP_NOT_FOUND)) {
      throw error;
    }

    logger.warn(
      error,
      `Failed to find the status of case ${kase.caseRef}, showing it as unknown`,
    );
    return { name: "Unknown", theme: null };
  }
};

const toCaseContext = (workflow, kase) => {
  const status = findStatus(workflow, kase);

  return {
    ...kase,
    caseHref: createCaseHref(kase),
    statusName: status.name,
    statusTheme: status.theme,
  };
};

const viewDedupeGroup = async ({ user, caseType, pageId, groupKey }) => {
  const { workflow, page, cases } = await loadDedupePageCases({
    user,
    caseType,
    pageId,
  });

  assertGroupPage(page, caseType, pageId);

  const group = findGroup({ page, cases, groupKey });
  const { header, assignedToLabel, sort, data, headings, columns } = page.group;

  const contexts = sortBy(
    group.cases.map((kase) => toCaseContext(workflow, kase)),
    sort,
  );

  const rows = await Promise.all(
    contexts.map((context) => resolveTableRow({ data, columns, context })),
  );

  const headerRoot = {
    group: { key: group.key },
    listHref: createDedupePagePath({ caseType, pageId: page.pageId }),
  };

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      header: await resolveJSONPath({ root: headerRoot, path: header }),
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
