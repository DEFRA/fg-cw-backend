import { IssueCommand } from "../models/issue-journey.js";
import {
  buildFieldRow,
  evaluateField,
  resolveTable,
  sortRows,
} from "./build-configured-table.js";
import {
  hrefs,
  issueStatusComponent,
  issueStatusView,
  issueTitle,
} from "./dedupe-presentation.js";
import { isOpen } from "./load-issues.js";

// BFF view models for Clean the list. Everything the frontend shows is
// decided here: copy, links, which actions are offered and table cells.

const assigneeName = (issue) => issue.assignee?.name ?? "Not assigned";

// What the configured fields read. The summary's subject is the issue; the
// issue page's subject is one application, which can also see its issue.
const subjectsFor = (page, membership, issue) => {
  const subject = {
    key: membership.key.values,
    status: issueStatusView(
      page.definition.journey,
      issue.statusFor(membership),
    ),
    assignee: { name: assigneeName(issue) },
  };
  const toCase = (member) => ({
    id: member.id,
    caseRef: member.caseRef,
    createdAt: member.createdAt,
    status: page.caseStatus(member.statusCode),
    payload: member.payload ?? {},
    issue: subject,
  });
  subject.cases = membership.cases.map(toCase);
  return subject;
};

const issueName = (page, membership, issue) =>
  page.definition.issueName
    ? evaluateField(
        page.definition.issueName,
        subjectsFor(page, membership, issue),
      )
    : null;

const issueLabel = (page, membership, issue) =>
  [
    issueTitle(page.definition, membership.key),
    issueName(page, membership, issue),
  ]
    .filter(Boolean)
    .join(": ");

const backToList = (page) => ({
  href: hrefs.page(page),
  text: `Back to ${page.title.toLowerCase()}`,
});

const errorList = (error) =>
  error
    ? [{ text: error.message, href: `#${error.field ?? "main-content"}` }]
    : [];

const keyLabels = (page) =>
  page.definition.keys.map(({ label }) => `${label}s`).join(" and ");

// Bulk reassign is a column the BFF adds for users who can make changes.
const withSelectColumn = (table, rows, page) => ({
  ...table,
  head: [{ text: "Reassign" }, ...table.head],
  rows: table.rows.map((cells, index) => [
    {
      component: "checkbox",
      id: `issue-${index + 1}`,
      name: "issue",
      form: "assign-issues",
      value: rows[index].key.token,
      label: `Select ${issueTitle(page.definition, rows[index].key)}`,
    },
    ...cells,
  ]),
});

export const buildSummaryViewModel = async ({
  page,
  entries,
  navigation,
  canWork,
}) => {
  const definition = page.definition.summary;
  const rows = sortRows(
    entries.map(({ membership, issue }) => ({
      ...buildFieldRow(
        definition,
        subjectsFor(page, membership, issue),
        hrefs.issue(page, membership.key),
      ),
      key: membership.key,
    })),
    definition,
    (row) => row.key.hash,
  );
  const table = await resolveTable(definition, rows, { caption: page.title });
  const done = entries.filter((entry) => !isOpen(entry)).length;

  return {
    pageType: "clean-the-list",
    title: page.title,
    navigation,
    intro: `Where ${keyLabels(page)} have more than one application, they are listed below. Each is an issue: assign it, contact the customer if you need to, then mark it resolved.`,
    progress: `${done} of ${entries.length} issues resolved.`,
    assign: canWork
      ? { action: hrefs.assign(page), buttonText: "Reassign issues" }
      : null,
    table: canWork ? withSelectColumn(table, rows, page) : table,
    emptyText: "There are no issues to check.",
  };
};

// Commands that ask for something first (a CRM ID, a confirmation) open
// their page; the others post straight from the issue.
const commandsWithPage = new Set([IssueCommand.CONTACT, IssueCommand.RESOLVE]);

// The configured actions for the issue's status, in their configured order.
const issueActions = (page, membership, issue, canWork) => {
  if (!canWork) return [];
  const base = hrefs.issue(page, membership.key);
  return issue.actionsFor(membership).map(({ command, text, variant }) => ({
    text,
    ...(commandsWithPage.has(command)
      ? { href: `${base}/${command}` }
      : { form: `${base}/${command}` }),
    ...(variant && { classes: `govuk-button--${variant}` }),
  }));
};

export const buildIssueViewModel = async ({
  page,
  membership,
  issue,
  navigation,
  canWork,
}) => {
  const definition = page.definition.issue;
  const subject = subjectsFor(page, membership, issue);
  const rows = sortRows(
    subject.cases.map((kase) => ({
      ...buildFieldRow(definition, kase, hrefs.case(kase.id)),
      caseRef: kase.caseRef,
    })),
    definition,
    (row) => row.caseRef,
  );
  const title = issueTitle(page.definition, membership.key);
  const status = issue.statusFor(membership);

  return {
    pageType: "issue",
    title,
    navigation,
    backLink: backToList(page),
    heading: title,
    status: issueStatusComponent(page.definition.journey, status),
    name: issueName(page, membership, issue),
    assignedTo: assigneeName(issue),
    notice: issue.needsRecheck(membership)
      ? "A new application has been added since this issue was resolved. Check it, then mark the issue resolved again."
      : null,
    table: await resolveTable(definition, rows, {
      caption: `Applications for ${title}`,
    }),
    version: issue.version,
    actions: issueActions(page, membership, issue, canWork),
  };
};

export const buildContactViewModel = ({
  page,
  membership,
  issue,
  form = {},
  error,
}) => {
  const issueHref = hrefs.issue(page, membership.key);
  const crmError =
    error?.field === "crmId" ? { text: error.message } : undefined;
  const noteError =
    error?.field === "note" ? { text: error.message } : undefined;
  return {
    pageType: "issue-contact",
    title: "Contact customer",
    backLink: { href: issueHref, text: "Back" },
    caption: issueLabel(page, membership, issue),
    steps: [
      "Write to the customer using the CRM and ask them which applications they would like to take forward.",
      "When you have done this, enter the CRM ID here and add any comments needed.",
    ],
    form: { action: `${issueHref}/contact`, version: issue.version },
    crmId: {
      id: "crmId",
      name: "crmId",
      label: { text: "CRM ID", classes: "govuk-label--s" },
      classes: "govuk-input--width-20",
      attributes: { maxlength: "40", autocomplete: "off" },
      value: form.crmId ?? "",
      errorMessage: crmError,
    },
    note: {
      id: "note",
      name: "note",
      label: { text: "Note (optional)", classes: "govuk-label--s" },
      hint: {
        text: `This is saved as a case note on each of the ${membership.cases.length} applications.`,
      },
      rows: 5,
      value: form.note ?? "",
      errorMessage: noteError,
    },
    submitText: "Confirm",
    cancel: { href: issueHref, text: "Cancel and return" },
    errorList: errorList(error),
  };
};

export const buildResolveViewModel = ({ page, membership, issue, error }) => {
  const issueHref = hrefs.issue(page, membership.key);
  return {
    pageType: "issue-resolve",
    title: `Are you sure ${issueTitle(page.definition, membership.key)} is resolved?`,
    backLink: { href: issueHref, text: "Back" },
    name: issueName(page, membership, issue),
    body: "It will be set to Resolved and become read only. If another application arrives for it, it will be set to Recheck required.",
    form: { action: `${issueHref}/resolve`, version: issue.version },
    submitText: "Confirm",
    cancel: { href: issueHref, text: "Cancel and return" },
    errorList: errorList(error),
  };
};

export const buildAssignViewModel = ({
  page,
  entries,
  users,
  form = {},
  error,
}) => {
  const anyAssigned = entries.some(({ issue }) => issue.assignee);
  const verb = anyAssigned ? "Reassign" : "Assign";
  const tokens = entries.map(({ membership }) => membership.key.token);
  const without = (token) =>
    `${hrefs.assign(page)}?${tokens
      .filter((other) => other !== token)
      .map((other) => `issue=${other}`)
      .join("&")}`;

  return {
    pageType: "assign-issues",
    title: `${verb} ${entries.length === 1 ? "issue" : "issues"}`,
    backLink: backToList(page),
    emptyText: entries.length
      ? null
      : "No issues were selected. Return to the list, select one or more issues, then choose Reassign issues.",
    inset: `${verb}ing ${entries.length} selected ${entries.length === 1 ? "issue" : "issues"}.`,
    head: [
      { text: "Issue" },
      { text: "Current assignee" },
      { html: '<span class="govuk-visually-hidden">Actions</span>' },
    ],
    rows: entries.map(({ membership, issue }) => ({
      issue: issueLabel(page, membership, issue),
      assignee: assigneeName(issue),
      remove: {
        href: without(membership.key.token),
        text: "Remove",
        hiddenText: ` ${issueTitle(page.definition, membership.key)} from the list`,
      },
    })),
    form: { action: hrefs.assign(page), issues: tokens },
    assignee: {
      id: "assignee",
      name: "assignee",
      label: { text: "Caseworker", classes: "govuk-label--s" },
      hint: { text: "Start typing a name, or pick from the list." },
      // A select that the frontend turns into an autocomplete; without
      // JavaScript it stays a select.
      autocomplete: true,
      items: [
        { value: "", text: "" },
        ...users.map((user) => ({
          value: user.id,
          text: user.name,
          selected: user.id === form.assignee,
        })),
      ],
      errorMessage: error ? { text: error.message } : undefined,
    },
    submitText: verb,
    cancel: { href: hrefs.page(page), text: "Cancel" },
    errorList: errorList(error),
  };
};
