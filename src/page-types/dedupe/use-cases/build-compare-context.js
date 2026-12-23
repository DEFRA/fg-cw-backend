import Boom from "@hapi/boom";
import { findCasesByCaseRefsAndWorkflowCode } from "../../../cases/repositories/case.repository.js";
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

export const buildCompareContext = async ({
  user,
  caseType,
  pageId,
  groupKey,
}) => {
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

  return {
    page,
    group,
    root: { group: { key: group.key }, cases: contexts },
  };
};
