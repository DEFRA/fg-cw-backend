import { auditActions } from "../../common/audit-constants.js";
import { createPageResponse } from "../../common/create-page-response.js";
import { withAudit } from "../../common/with-audit.js";
import { buildCaseFilter } from "../../cases/use-cases/build-case-filter.js";
import {
  buildIssueViewModel,
  buildSummaryViewModel,
} from "./build-clean-the-list-view-models.js";
import { CASES_TAB, buildNavigation } from "./build-navigation.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { canWork, loadCurrentWorkflow } from "./load-clean-the-list.js";
import { loadIssue, loadIssues } from "./load-issues.js";

const navigationFor = (page, user) =>
  buildNavigation({
    caseType: page.caseType,
    user,
    workflow: page.workflow,
    current: page.pageKey,
  });

// The tabs for a case type's case list. Sits with Clean the list because it
// is the only thing that adds tabs; the case list itself knows nothing of it.
export const viewCaseTypeNavigationUseCase = async ({ caseType, user }) => {
  await buildCaseFilter({ user, caseType });
  const workflow = await loadCurrentWorkflow(caseType);
  return createPageResponse({
    user,
    data: await buildNavigation({
      caseType,
      user,
      workflow,
      current: CASES_TAB,
    }),
  });
};

const viewSummary = async ({ page, node }, user, query = {}) => {
  const entries = await loadIssues(page);
  return createPageResponse({
    user,
    data: await buildSummaryViewModel({
      page,
      node,
      entries,
      navigation: await navigationFor(page, user),
      canWork: canWork(user),
      pageNumber: query.page ?? 1,
    }),
  });
};

export const renderIssuePage = async (
  { page, node, key },
  user,
  extra = {},
) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user,
    data: {
      ...(await buildIssueViewModel({
        page,
        node,
        membership,
        issue,
        navigation: await navigationFor(page, user),
        canWork: canWork(user),
      })),
      ...extra,
    },
  });
};

export const viewList = withAudit(
  (command) => viewSummary(command.located, command.user, command.query),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUES),
);

export const viewIssue = withAudit(
  (command) => renderIssuePage(command.located, command.user),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUE),
);
