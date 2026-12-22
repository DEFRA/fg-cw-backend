import Boom from "@hapi/boom";
import { findCasesByCaseRefsAndWorkflowCode } from "../../../cases/repositories/case.repository.js";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { resolveJSONPath } from "../../../common/resolve-json.js";
import { withAudit } from "../../../common/with-audit.js";
import { findDedupeGroup } from "./find-dedupe-group.js";
import { loadDedupePageCases } from "./load-dedupe-page-cases.js";
import { sortBy } from "./resolve-dedupe-table.js";
import { toCaseContext } from "./to-case-context.js";

const assertComparePage = (page, caseType, pageId) => {
  if (!page.compare) {
    throw Boom.notFound(
      `Page "${pageId}" of case type "${caseType}" has no compare page`,
    );
  }
};

// The group's cases with all their data, kept in the group's order (earliest
// submitted first) so that cases the sort ranks equal stay in that order.
const findGroupCases = async (workflow, group) => {
  const caseRefs = group.cases.map(({ caseRef }) => caseRef);
  const cases = await findCasesByCaseRefsAndWorkflowCode(
    caseRefs,
    workflow.code,
  );
  const byCaseRef = new Map(cases.map((kase) => [kase.caseRef, kase]));

  return caseRefs.map((caseRef) => byCaseRef.get(caseRef)).filter(Boolean);
};

const viewDedupeCompare = async ({ user, caseType, pageId, groupKey }) => {
  const { workflow, page, cases } = await loadDedupePageCases({
    user,
    caseType,
    pageId,
  });

  assertComparePage(page, caseType, pageId);

  const group = findDedupeGroup({ page, cases, groupKey });
  const groupCases = await findGroupCases(workflow, group);

  const contexts = sortBy(
    groupCases.map((kase) => toCaseContext(workflow, kase)),
    page.group.sort,
  );

  return createPageResponse({
    user,
    data: {
      caseType,
      page: { id: page.pageId, title: page.title },
      content: await resolveJSONPath({
        root: { group: { key: group.key }, cases: contexts },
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
