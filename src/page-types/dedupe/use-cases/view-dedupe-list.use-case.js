import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { withAudit } from "../../../common/with-audit.js";
import { loadDedupePageCases } from "./load-dedupe-page-cases.js";
import {
  resolveTableRow,
  sortBy,
  toTableHead,
} from "./resolve-dedupe-table.js";

// groupKey is encoded again so the route parameter decodes back to it exactly.
export const createGroupHref = ({ caseType, pageId, groupKey }) =>
  `/case-types/${encodeURIComponent(caseType)}/${encodeURIComponent(pageId)}/groups/${encodeURIComponent(groupKey)}`;

const resolveGroupRow = ({ page, group, caseType }) => {
  const { data, columns } = page.configuration;
  const groupHref = createGroupHref({
    caseType,
    pageId: page.pageId,
    groupKey: group.groupKey,
  });

  return resolveTableRow({
    data,
    columns,
    context: { key: group.key, cases: group.cases, groupHref },
    rowDefaults: { groupHref },
  });
};

const viewDedupeList = async ({ user, caseType, pageId }) => {
  const { page, cases } = await loadDedupePageCases({
    user,
    caseType,
    pageId,
  });

  const rows = await Promise.all(
    page
      .toGroups(cases)
      .map((group) => resolveGroupRow({ page, group, caseType })),
  );

  const { content, columns } = page.configuration;

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      content: {
        description: content.description,
        emptyMessage: content.emptyMessage,
        headings: content.headings,
      },
      table: {
        head: toTableHead(columns, content.headings),
        rows: sortBy(rows, page.sort, (row) => row.data).map(
          ({ cells }) => cells,
        ),
      },
    },
  });
};

export const viewDedupeListAuditDataBuilder = ([
  { user, caseType, pageId },
]) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.VIEW_DEDUPE_LIST,
    },
  ],
  details: {
    security: buildSecurityContext(user),
    caseType,
    pageId,
  },
  security: buildAuditSecurity(auditActions.VIEW_DEDUPE_LIST),
  segregationRef: `view-dedupe-list-${user.id}`,
});

export const viewDedupeListUseCase = withAudit(
  viewDedupeList,
  viewDedupeListAuditDataBuilder,
);
