import { findCasesAtStage } from "../../../cases/repositories/case.repository.js";
import { loadCaseTypeWorkflow } from "../../../cases/use-cases/load-case-type-workflow.js";
import { AccessControl } from "../../../common/access-control.js";
import { findPage } from "../../../pages/use-cases/find-page.js";
import { getPageRoles } from "../../../pages/use-cases/get-page-roles.js";
import { DEDUPE_PAGE_TYPE } from "../models/dedupe-page.js";

// The dedupe page and its counting cases: at the page's scope stage and not in
// an excluded status. Refuses users without the roles for that stage.
export const loadDedupePageCases = async ({ user, caseType, pageId }) => {
  const workflow = await loadCaseTypeWorkflow(caseType);
  const page = findPage(workflow, pageId, DEDUPE_PAGE_TYPE);

  AccessControl.authorise(user, getPageRoles(workflow, page));

  const { phase, stage, excludeStatuses } = page.scope;
  const cases = await findCasesAtStage({
    workflowCode: workflow.code,
    phaseCode: phase,
    stageCode: stage,
    excludeStatuses,
  });

  return { workflow, page, cases };
};
