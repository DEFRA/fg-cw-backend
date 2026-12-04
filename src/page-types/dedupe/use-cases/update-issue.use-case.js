import Boom from "@hapi/boom";
import { addNoteToCaseUseCase } from "../../../cases/use-cases/add-note-to-case.use-case.js";
import { auditActions } from "../../../common/audit-constants.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { withAudit } from "../../../common/with-audit.js";
import { withTransaction } from "../../../common/with-transaction.js";
import { CustomerContact } from "../models/customer-contact.js";
import { IssueConflictError, IssueRuleError } from "../models/dedupe-errors.js";
import { DedupePage, commandOf, commandPages } from "../models/dedupe-pages.js";
import { IssueCommand, dedupeProcess } from "../models/dedupe-process.js";
import { saveIssue } from "../repositories/issue.repository.js";
import { buildCommandViewModel } from "./build-dedupe-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { hrefs } from "./dedupe-presentation.js";
import { loadIssue } from "./load-issues.js";
import { renderGroupPage } from "./view-issues.use-case.js";

const renderForm = async ({ page, pageType, key }, user, form, error) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user,
    data: buildCommandViewModel({
      page,
      pageType,
      membership,
      issue,
      form,
      error,
    }),
  });
};

// The confirmation and contact pages. An action the group no longer offers
// sends the caseworker back to the group rather than showing a dead form.
export const viewCommandPage = async (located, user) => {
  const { page, pageType, key } = located;
  const { issue } = await loadIssue(page, key);
  const command = commandOf(pageType);
  if (!issue.actions.some((action) => action.command === command)) {
    return { redirect: hrefs.to(page, DedupePage.GROUP, key) };
  }
  return renderForm(located, user);
};

// Where each command lands: resolving goes back to the list, everything
// else (contact and re-open included) to the issue. As in the prototype
// there is no success message.
const landing = (page, key, command) =>
  command === IssueCommand.RESOLVE
    ? hrefs.page(page)
    : hrefs.to(page, DedupePage.GROUP, key);

const actor = (user) => ({
  by: user.id,
  name: user.name ?? null,
  at: new Date().toISOString(),
});

// The case note, as in the prototype. An optional note left blank is left
// out.
const caseNoteText = (contact) =>
  ["Customer contacted", `CRM ID: ${contact.crmId}`, contact.note]
    .filter((line) => line && line.trim() !== "")
    .join("\n");

// The existing add-note use case, once per case, inside this transaction:
// every note and its audit event commit with the issue, or none do.
const recordContactOnCases = async (membership, contact, user, session) => {
  const text = caseNoteText(contact);
  for (const kase of membership.cases) {
    await addNoteToCaseUseCase({ caseId: kase.id, text, user }, session);
  }
};

// A command page runs its own command; the group page runs a command that
// has no page of its own, named in the form.
const commandFor = (pageType, payload) => {
  if (pageType !== DedupePage.GROUP) return commandOf(pageType);
  const command = payload.command;
  if (
    !command ||
    !dedupeProcess.isCommand(command) ||
    Object.hasOwn(commandPages, command)
  ) {
    throw Boom.badRequest(`"${command}" cannot be posted to this page`);
  }
  return command;
};

const apply = async (command, session) => {
  const { page, key } = command.located;
  const { membership, issue } = await loadIssue(page, key, session);
  const version = Number(command.payload.version);
  issue.assertVersion(version);
  const by = actor(command.user);
  const name = command.action;

  // A contact is kept on the issue, CRM ID and note, and written as a note
  // on every application; the status does not change.
  if (name === IssueCommand.CONTACT) {
    const contact = new CustomerContact(command.payload);
    issue.addContact(contact, by, version);
    await recordContactOnCases(membership, contact, command.user, session);
  } else {
    issue.apply(name, by, { caseRefs: membership.caseRefs });
  }

  await saveIssue(issue, page, session);
  return { redirect: landing(page, key, name) };
};

const audited = withAudit(apply, dedupeAudit(auditActions.UPDATE_DEDUPE_ISSUE));

// A form error goes back to the form; anything else (a stale version, a
// command the status no longer allows) shows the issue as it now is.
const refusedPage = (located, command, error) => {
  const { page, key } = located;
  if (error instanceof IssueRuleError && error.field) {
    return renderForm(located, command.user, command.payload, {
      message: error.message,
      field: error.field,
    });
  }
  return renderGroupPage({ page, key }, command.user, {
    errorList: [{ text: error.message, href: "#main-content" }],
  });
};

// A refused or stale change re-renders the page it came from with the
// reason, so the caseworker sees the current state before trying again.
export const runIssueCommand = async (located, command) => {
  command.action = commandFor(located.pageType, command.payload);
  command.located = located;
  try {
    return await withTransaction((session) => audited(command, session));
  } catch (error) {
    const status =
      (error instanceof IssueRuleError && 400) ||
      (error instanceof IssueConflictError && 409);
    if (!status) throw error;
    return { status, page: await refusedPage(located, command, error) };
  }
};
