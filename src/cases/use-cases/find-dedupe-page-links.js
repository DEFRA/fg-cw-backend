import { AccessControl } from "../../common/access-control.js";
import { logger } from "../../common/logger.js";
import { createDedupePageAccess } from "./dedupe-page-access.js";
import { loadCaseTypeWorkflow } from "./load-case-type-workflow.js";

const canView = (user, workflow, page) =>
  AccessControl.canAccess(user, createDedupePageAccess(workflow, page));

// The dedupe pages of a case type the user can view. A workflow that cannot be
// resolved leaves the case list without them rather than failing it.
export const findDedupePageLinks = async ({ user, caseType }) => {
  try {
    const workflow = await loadCaseTypeWorkflow(caseType);

    return workflow
      .dedupePages()
      .filter((page) => canView(user, workflow, page))
      .map((page) => ({ id: page.pageId, title: page.title }));
  } catch (error) {
    logger.warn(error, `Failed to find dedupe pages for case type ${caseType}`);
    return [];
  }
};
