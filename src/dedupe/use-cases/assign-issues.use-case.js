import { auditActions } from "../../common/audit-constants.js";
import { createPageResponse } from "../../common/create-page-response.js";
import { withAudit } from "../../common/with-audit.js";
import { withTransaction } from "../../common/with-transaction.js";
import { findAssigneesUseCase } from "../../users/use-cases/find-assignees.use-case.js";
import { IssueConflictError, IssueRuleError } from "../models/dedupe-errors.js";
import { saveIssue } from "../repositories/issue.repository.js";
import { buildAssignViewModel } from "./build-clean-the-list-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { hrefs, issueTitle } from "./dedupe-presentation.js";
import { issueKeyFor, loadCleanTheList } from "./load-clean-the-list.js";
import { loadIssue } from "./load-issues.js";

// The page's assign.requiredRoles decide who can own its issues, otherwise
// anyone who can work the case type.
const eligibleUsers = (page) => {
  const roles =
    page.definition.assign.requiredRoles ?? page.workflow.requiredRoles;
  return findAssigneesUseCase({
    allAppRoles: roles.allOf,
    anyAppRoles: roles.anyOf,
  });
};

const unique = (tokens) => [...new Set(tokens)];

const assignedNotification = (page, entries) => {
  const { issue, membership } = entries[0];
  const what =
    entries.length === 1
      ? issueTitle(page.definition, membership.key)
      : `${entries.length} issues`;
  return {
    variant: "success",
    title: "Issues assigned",
    text: `${what} assigned to ${issue.assignee.name}`,
  };
};

const loadSelected = async (page, tokens, session) => {
  const entries = [];
  for (const token of unique(tokens)) {
    entries.push(await loadIssue(page, issueKeyFor(page, token), session));
  }
  return entries;
};

const render = async (command, page, form, error) =>
  createPageResponse({
    user: command.user,
    data: buildAssignViewModel({
      page,
      entries: await loadSelected(page, command.issues),
      users: await eligibleUsers(page),
      form,
      error,
    }),
  });

export const viewAssignIssuesUseCase = async (command) => {
  const page = await loadCleanTheList(command, { write: true });
  return render(command, page);
};

const assign = async (command, session) => {
  const page = await loadCleanTheList(command, { write: true });
  const users = await eligibleUsers(page);
  const by = { by: command.user.id, at: new Date().toISOString() };
  const entries = await loadSelected(page, command.issues, session);
  if (!entries.length) throw new IssueRuleError("Select at least one issue");
  for (const { issue } of entries) {
    if (issue.assignTo(command.assigneeId, users, by)) {
      await saveIssue(issue, session);
    }
  }
  return {
    redirect: hrefs.page(page),
    notification: assignedNotification(page, entries),
  };
};

const audited = withAudit(
  assign,
  dedupeAudit(auditActions.UPDATE_DEDUPE_ISSUE),
);

export const assignIssuesUseCase = async (command) => {
  try {
    return await withTransaction((session) => audited(command, session));
  } catch (error) {
    const status =
      (error instanceof IssueRuleError && 400) ||
      (error instanceof IssueConflictError && 409);
    if (!status) throw error;
    const page = await loadCleanTheList(command, { write: true });
    return {
      status,
      page: await render(
        command,
        page,
        { assignee: command.assigneeId },
        { message: error.message, field: error.field ?? "assignee" },
      ),
    };
  }
};
