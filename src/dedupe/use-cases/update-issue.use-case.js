import { auditActions } from "../../common/audit-constants.js";
import { createPageResponse } from "../../common/create-page-response.js";
import { withAudit } from "../../common/with-audit.js";
import { withTransaction } from "../../common/with-transaction.js";
import { addNoteToCaseUseCase } from "../../cases/use-cases/add-note-to-case.use-case.js";
import { resolveJSONPath } from "../../common/resolve-json.js";
import { CustomerContact } from "../models/customer-contact.js";
import { IssueConflictError, IssueRuleError } from "../models/dedupe-errors.js";
import { IssueCommand } from "../models/issue-journey.js";
import { saveIssue } from "../repositories/issue.repository.js";
import {
  buildResolveViewModel,
  buildContactViewModel,
} from "./build-clean-the-list-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { hrefs, issueTitle } from "./dedupe-presentation.js";
import { issueKeyFor, loadCleanTheList } from "./load-clean-the-list.js";
import { loadIssue } from "./load-issues.js";
import { renderIssuePage } from "./view-clean-the-list.use-case.js";

const forms = {
  [IssueCommand.CONTACT]: buildContactViewModel,
  [IssueCommand.RESOLVE]: buildResolveViewModel,
};

const renderForm = async (page, key, command, form, error) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user: command.user,
    data: forms[command.action]({ page, membership, issue, form, error }),
  });
};

// The confirmation and contact pages. An action the issue no longer offers
// sends the caseworker back to the issue rather than showing a dead form.
export const viewIssueFormUseCase = async (command) => {
  const page = await loadCleanTheList(command, { write: true });
  const key = issueKeyFor(page, command.issueKey);
  const { membership, issue } = await loadIssue(page, key);
  const offered = issue
    .actionsFor(membership)
    .some(({ command: offeredCommand }) => offeredCommand === command.action);
  if (!offered) {
    return { redirect: hrefs.issue(page, key) };
  }
  return renderForm(page, key, command);
};

// Where each action lands, as in the prototype: resolving goes back to the
// list, everything else stays on the issue.
const landing = (page, key, action) =>
  action === IssueCommand.RESOLVE ? hrefs.page(page) : hrefs.issue(page, key);

// Success messages, shown once after the redirect (Post/Redirect/Get).
const notifications = {
  [IssueCommand.CONTACT]: (_page, _key, membership) => ({
    variant: "success",
    title: "Customer contact recorded",
    text: `A note has been added to each of the ${membership.cases.length} applications`,
  }),
  [IssueCommand.RESOLVE]: (page, key) => ({
    variant: "success",
    title: "Issue resolved",
    text: `${issueTitle(page.definition, key)} has been resolved`,
  }),
};

const actor = (user) => ({ by: user.id, at: new Date().toISOString() });

// The grant's note template, resolved by the platform against the form.
// Lines that come out empty (an optional note left blank) are left out.
const caseNoteText = async (page, contact) => {
  const lines = await resolveJSONPath({
    root: {},
    row: { crmId: contact.crmId, note: contact.note },
    path: page.definition.caseNote,
  });
  return lines.filter((line) => String(line).trim() !== "").join("\n");
};

// The existing add-note use case, once per case, inside this transaction:
// every note and its audit event commit with the issue, or none do.
const recordContactOnCases = async (
  page,
  membership,
  contact,
  user,
  session,
) => {
  const text = await caseNoteText(page, contact);
  for (const kase of membership.cases) {
    await addNoteToCaseUseCase({ caseId: kase.id, text, user }, session);
  }
};

const apply = async (command, session) => {
  const page = await loadCleanTheList(command, { write: true });
  const key = issueKeyFor(page, command.issueKey);
  const { membership, issue } = await loadIssue(page, key, session);
  issue.assertVersion(Number(command.payload.version));
  const by = actor(command.user);

  if (command.action === IssueCommand.CONTACT) {
    const contact = new CustomerContact(command.payload);
    issue.apply(command.action, membership, by, { crmId: contact.crmId });
    await recordContactOnCases(
      page,
      membership,
      contact,
      command.user,
      session,
    );
  } else {
    issue.apply(command.action, membership, by);
  }

  await saveIssue(issue, session);
  return {
    redirect: landing(page, key, command.action),
    notification: notifications[command.action]?.(page, key, membership),
  };
};

const audited = withAudit(apply, dedupeAudit(auditActions.UPDATE_DEDUPE_ISSUE));

// A refused or stale change re-renders the page it came from with the
// reason, so the caseworker sees the current state before trying again.
export const updateIssueUseCase = async (command) => {
  try {
    return await withTransaction((session) => audited(command, session));
  } catch (error) {
    const status =
      (error instanceof IssueRuleError && 400) ||
      (error instanceof IssueConflictError && 409);
    if (!status) throw error;
    const page = await loadCleanTheList(command, { write: true });
    const key = issueKeyFor(page, command.issueKey);
    const reason = { message: error.message, field: error.field };
    const backToForm =
      status === 400 && command.action === IssueCommand.CONTACT;
    const response = backToForm
      ? await renderForm(page, key, command, command.payload, reason)
      : await renderIssuePage(page, key, command.user, {
          errorList: [{ text: error.message, href: "#main-content" }],
        });
    return { status, page: response };
  }
};
