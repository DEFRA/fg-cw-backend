import { AccessControl } from "../../common/access-control.js";
import { logger } from "../../common/logger.js";
import { loadCaseTypeWorkflow } from "../../cases/use-cases/load-case-type-workflow.js";
import { getPageRoles } from "./get-page-roles.js";

const loadWorkflow = async (caseType) => {
  try {
    return await loadCaseTypeWorkflow(caseType);
  } catch (error) {
    logger.warn(error, `Failed to find pages for case type ${caseType}`);
    return null;
  }
};

// The pages of a case type the user can view. A workflow that cannot be loaded
// leaves the case list without them rather than failing it; any other error,
// such as a page type the roles cannot be read from, is not hidden.
export const findPageLinks = async ({ user, caseType }) => {
  const workflow = await loadWorkflow(caseType);

  if (!workflow) {
    return [];
  }

  return workflow
    .typedPages()
    .filter((page) =>
      AccessControl.canAccess(user, getPageRoles(workflow, page)),
    )
    .map((page) => ({ id: page.pageId, title: page.title }));
};
