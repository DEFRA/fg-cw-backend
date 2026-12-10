import { auditActions } from "../../../common/audit-constants.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { withAudit } from "../../../common/with-audit.js";
import { withTransaction } from "../../../common/with-transaction.js";
import { findAssigneesUseCase } from "../../../users/use-cases/find-assignees.use-case.js";
import { IssueConflictError, IssueRuleError } from "../models/dedupe-errors.js";
import { saveIssue } from "../repositories/issue.repository.js";
import { buildAssignViewModel } from "./build-dedupe-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { hrefs } from "./dedupe-presentation.js";
import { issueKeyFor } from "./load-dedupe-page.js";
import { loadIssue } from "./load-issues.js";

// The page's `assign.requiredRoles` decide who can own groups, otherwise
// anyone who can work the case type.
const eligibleUsers = (page) => {
  const roles = page.assignRoles;
  return findAssigneesUseCase({
    allAppRoles: roles.allOf,
    anyAppRoles: roles.anyOf,
  });
};

const unique = (tokens) => [...new Set(tokens)];

const tokensOf = (value) => unique([].concat(value ?? []));

const loadSelected = async (page, tokens, session) => {
  const entries = [];
  for (const token of tokensOf(tokens)) {
    entries.push(await loadIssue(page, issueKeyFor(page, token), session));
  }
  return entries;
};

const render = async ({ page }, command, issues, form, error) =>
  createPageResponse({
    user: command.user,
    data: buildAssignViewModel({
      page,
      entries: await loadSelected(page, issues),
      users: await eligibleUsers(page),
      form,
      error,
    }),
  });

export const viewAssignPage = (located, command) =>
  render(located, command, command.query?.issue);

const assign = async (command, session) => {
  const { page } = command.located;
  const users = await eligibleUsers(page);
  const by = { by: command.user.id, at: new Date().toISOString() };
  const entries = await loadSelected(page, command.issues, session);
  if (!entries.length) throw new IssueRuleError("Select at least one issue");
  for (const { issue } of entries) {
    if (issue.assignTo(command.assigneeId, users, by)) {
      await saveIssue(issue, page, session);
    }
  }
  return {
    redirect: hrefs.page(page),
  };
};

const audited = withAudit(
  assign,
  dedupeAudit(auditActions.UPDATE_DEDUPE_ISSUE),
);

export const assignIssues = async (located, command) => {
  command.located = located;
  command.issues = tokensOf(command.payload.issue);
  command.assigneeId = command.payload.assignee ?? "";
  try {
    return await withTransaction((session) => audited(command, session));
  } catch (error) {
    const status =
      (error instanceof IssueRuleError && 400) ||
      (error instanceof IssueConflictError && 409);
    if (!status) throw error;
    return {
      status,
      page: await render(
        located,
        command,
        command.issues,
        { assignee: command.assigneeId },
        { message: error.message, field: error.field ?? "assignee" },
      ),
    };
  }
};
