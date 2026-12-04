import { createPageResponse } from "../../common/create-page-response.js";
import { buildCaseFilter } from "../../cases/use-cases/build-case-filter.js";
import { loadCurrentWorkflow } from "./find-page.js";
import { CASES_TAB, buildPageNavigation } from "./page-navigation.js";

// The tabs for a case type's case list. Sits with the configured pages
// because they are the only thing that adds tabs; the case list itself
// knows nothing of them.
export const viewCaseTypeNavigationUseCase = async ({ caseType, user }) => {
  await buildCaseFilter({ user, caseType });
  const workflow = await loadCurrentWorkflow(caseType);
  return createPageResponse({
    user,
    data: await buildPageNavigation({
      caseType,
      user,
      workflow,
      current: CASES_TAB,
    }),
  });
};
