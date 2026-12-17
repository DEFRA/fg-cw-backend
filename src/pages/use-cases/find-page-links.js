import { AccessControl } from "../../common/access-control.js";
import { logger } from "../../common/logger.js";
import { loadCaseTypeWorkflow } from "../../cases/use-cases/load-case-type-workflow.js";
import { getPageRoles } from "./get-page-roles.js";

// The pages of a case type the user can view. A workflow that cannot be
// resolved leaves the case list without them rather than failing it.
export const findPageLinks = async ({ user, caseType }) => {
  try {
    const workflow = await loadCaseTypeWorkflow(caseType);

    return workflow
      .typedPages()
      .filter((page) =>
        AccessControl.canAccess(user, getPageRoles(workflow, page)),
      )
      .map((page) => ({ id: page.pageId, title: page.title }));
  } catch (error) {
    logger.warn(error, `Failed to find pages for case type ${caseType}`);
    return [];
  }
};
