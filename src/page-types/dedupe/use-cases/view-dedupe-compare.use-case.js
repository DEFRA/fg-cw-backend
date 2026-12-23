import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import { buildCompareContext } from "./build-compare-context.js";

const viewDedupeCompare = async ({ user, caseType, pageId, groupKey }) => {
  const { page, root } = await buildCompareContext({
    user,
    caseType,
    pageId,
    groupKey,
  });

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      content: await resolveJSONPath({
        root,
        path: page.compare.content,
      }),
    },
  });
};

export const viewDedupeCompareAuditDataBuilder = ([
  { user, caseType, pageId, groupKey },
]) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.VIEW_DEDUPE_COMPARE,
    },
  ],
  details: {
    security: buildSecurityContext(user),
    caseType,
    pageId,
    groupKey,
  },
  security: buildAuditSecurity(auditActions.VIEW_DEDUPE_COMPARE),
  segregationRef: `view-dedupe-compare-${user.id}`,
});

export const viewDedupeCompareUseCase = withAudit(
  viewDedupeCompare,
  viewDedupeCompareAuditDataBuilder,
);
