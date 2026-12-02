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
import {
  canWork,
  issueKeyFor,
  loadCleanTheList,
  loadCurrentWorkflow,
} from "./load-clean-the-list.js";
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

const viewSummary = async (command) => {
  const page = await loadCleanTheList(command);
  const entries = await loadIssues(page);
  return createPageResponse({
    user: command.user,
    data: await buildSummaryViewModel({
      page,
      entries,
      navigation: await navigationFor(page, command.user),
      canWork: canWork(command.user),
    }),
  });
};

export const viewCleanTheListUseCase = withAudit(
  viewSummary,
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUES),
);

export const renderIssuePage = async (page, key, user, extra = {}) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user,
    data: {
      ...(await buildIssueViewModel({
        page,
        membership,
        issue,
        navigation: await navigationFor(page, user),
        canWork: canWork(user),
      })),
      ...extra,
    },
  });
};

const viewIssue = async (command) => {
  const page = await loadCleanTheList(command);
  return renderIssuePage(
    page,
    issueKeyFor(page, command.issueKey),
    command.user,
  );
};

export const viewIssueUseCase = withAudit(
  viewIssue,
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUE),
);
