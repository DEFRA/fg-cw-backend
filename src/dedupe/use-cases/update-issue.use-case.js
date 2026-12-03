import Boom from "@hapi/boom";
import { addNoteToCaseUseCase } from "../../cases/use-cases/add-note-to-case.use-case.js";
import { auditActions } from "../../common/audit-constants.js";
import { createPageResponse } from "../../common/create-page-response.js";
import { resolveJSONPath } from "../../common/resolve-json.js";
import { withAudit } from "../../common/with-audit.js";
import { withTransaction } from "../../common/with-transaction.js";
import { CustomerContact } from "../models/customer-contact.js";
import { IssueConflictError, IssueRuleError } from "../models/dedupe-errors.js";
import { IssueCommand } from "../models/issue-journey.js";
import { PageType } from "../models/page-tree.js";
import { saveIssue } from "../repositories/issue.repository.js";
import {
  buildContactViewModel,
  buildResolveViewModel,
} from "./build-clean-the-list-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { hrefs, issueTitle } from "./dedupe-presentation.js";
import { loadIssue } from "./load-issues.js";
import { renderIssuePage } from "./view-clean-the-list.use-case.js";

// What each command's page shows. The page itself (id, parent, URL) is
// configured; the form a command needs is code.
const forms = {
  [IssueCommand.CONTACT]: buildContactViewModel,
  [IssueCommand.RESOLVE]: buildResolveViewModel,
};

const renderForm = async ({ page, node, key }, user, form, error) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user,
    data: forms[node.command]({ page, node, membership, issue, form, error }),
  });
};

// The page an issue belongs to: the command page's parent, or the issue
// page itself when a command posts straight from it.
const issuePageOf = (page, node) =>
  node.type === PageType.COMMAND ? page.definition.pages.parentOf(node) : node;

// The confirmation and contact pages. An action the issue no longer offers
// sends the caseworker back to the issue rather than showing a dead form.
export const viewCommandPage = async (located, user) => {
  const { page, node, key } = located;
  const { membership, issue } = await loadIssue(page, key);
  const offered = issue
    .actionsFor(membership)
    .some(({ command }) => command === node.command);
  if (!offered) {
    return { redirect: hrefs.to(page, issuePageOf(page, node), key) };
  }
  return renderForm(located, user);
};

// Where each command lands, as in the prototype: resolving goes back to the
// list, everything else to the issue.
const landing = (page, node, key, command) =>
  command === IssueCommand.RESOLVE
    ? hrefs.page(page)
    : hrefs.to(page, issuePageOf(page, node), key);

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

// A command page runs its own command; an issue page runs a command that
// has no page of its own, named in the form.
const commandFor = (page, node, payload) => {
  if (node.type === PageType.COMMAND) return node.command;
  const command = payload.command;
  if (!command || page.definition.pages.commandPage(command)) {
    throw Boom.badRequest(`"${command}" cannot be posted to this page`);
  }
  return command;
};

const apply = async (command, session) => {
  const { page, node, key } = command.located;
  const { membership, issue } = await loadIssue(page, key, session);
  issue.assertVersion(Number(command.payload.version));
  const by = actor(command.user);
  const name = command.action;

  if (name === IssueCommand.CONTACT) {
    const contact = new CustomerContact(command.payload);
    issue.apply(name, membership, by, { crmId: contact.crmId });
    await recordContactOnCases(
      page,
      membership,
      contact,
      command.user,
      session,
    );
  } else {
    issue.apply(name, membership, by);
  }

  await saveIssue(issue, page, session);
  return {
    redirect: landing(page, node, key, name),
    notification: notifications[name]?.(page, key, membership),
  };
};

const audited = withAudit(apply, dedupeAudit(auditActions.UPDATE_DEDUPE_ISSUE));

// A form error goes back to the form; anything else (a stale version, a
// command the status no longer allows) shows the issue as it now is.
const refusedPage = (located, command, error) => {
  const { page, node, key } = located;
  if (error instanceof IssueRuleError && error.field) {
    return renderForm(located, command.user, command.payload, {
      message: error.message,
      field: error.field,
    });
  }
  return renderIssuePage(
    { page, node: issuePageOf(page, node), key },
    command.user,
    { errorList: [{ text: error.message, href: "#main-content" }] },
  );
};

// A refused or stale change re-renders the page it came from with the
// reason, so the caseworker sees the current state before trying again.
export const runIssueCommand = async (located, command) => {
  const { page, node } = located;
  command.action = commandFor(page, node, command.payload);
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
