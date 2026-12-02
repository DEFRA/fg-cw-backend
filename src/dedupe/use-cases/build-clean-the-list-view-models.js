import { IssueAction } from "../models/issue.js";
import {
  buildConfiguredRow,
  evaluateSource,
  sortConfiguredRows,
  tableHead,
} from "./build-configured-table.js";
import {
  hrefs,
  issueStatusComponent,
  issueTitle,
} from "./dedupe-presentation.js";
import { isOpen } from "./load-issues.js";

// BFF view models for Clean the list. Everything the frontend shows is
// decided here: copy, links, which actions are offered and table cells.

const collectionsOf = (membership) => ({
  cases: membership.cases,
  openCases: membership.openCases,
  closedCases: membership.closedCases,
});

const issueName = (page, membership) =>
  page.definition.issueName
    ? evaluateSource(page.definition.issueName, {
        collections: collectionsOf(membership),
      })
    : null;

const issueLabel = (page, membership) =>
  [issueTitle(page.definition, membership.key), issueName(page, membership)]
    .filter(Boolean)
    .join(": ");

const assigneeName = (issue) => issue.assignee?.name ?? "Not assigned";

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

export const buildSummaryViewModel = ({
  page,
  entries,
  navigation,
  canWork,
}) => {
  const table = page.definition.summary;
  const rows = entries.map(({ membership, issue }) => {
    const href = hrefs.issue(page, membership.key);
    const row = buildConfiguredRow(
      table,
      {
        issue: {
          key: membership.key.values,
          status: issue.statusFor(membership),
          assignee: { name: assigneeName(issue) },
        },
        collections: collectionsOf(membership),
      },
      { href },
    );
    return {
      ...row,
      key: membership.key,
      select: {
        value: membership.key.token,
        label: `Select ${issueTitle(page.definition, membership.key)}`,
      },
    };
  });
  const done = entries.filter((entry) => !isOpen(entry)).length;

  return {
    pageType: "clean-the-list",
    title: page.title,
    navigation,
    intro: `Where ${keyLabels(page)} have more than one application, they are listed below. Each is an issue: assign it, contact the customer if you need to, then mark it completed.`,
    progress: `${done} of ${entries.length} issues completed.`,
    assign: canWork
      ? {
          action: hrefs.assign(page),
          buttonText: "Reassign issues",
          heading: "Reassign",
        }
      : null,
    head: tableHead(table),
    rows: sortConfiguredRows(rows, table, (row) => row.key.hash).map(
      ({ select, cells }) => ({ ...(canWork && { select }), cells }),
    ),
    emptyText: "There are no issues to check.",
  };
};

const issueActions = (page, membership, issue, canWork) => {
  if (!canWork) return [];
  const base = hrefs.issue(page, membership.key);
  const actions = issue.actionsFor(membership);
  const primary = (index) =>
    index === 0 ? undefined : "govuk-button--secondary";
  return actions.map((action, index) => {
    switch (action) {
      case IssueAction.START:
        return { form: `${base}/start`, text: "Set to In progress" };
      case IssueAction.CONTACT:
        return {
          href: `${base}/contact`,
          text: "Contact customer",
          classes: primary(index),
        };
      case IssueAction.COMPLETE:
        return {
          href: `${base}/complete`,
          text: "Completed",
          classes: primary(index),
        };
      default:
        return {
          form: `${base}/reopen`,
          text: "Re-open checks",
          cancel: backToList(page),
        };
    }
  });
};

export const buildIssueViewModel = ({
  page,
  membership,
  issue,
  navigation,
  canWork,
}) => {
  const table = page.definition.issue;
  const rows = membership.cases.map((kase) => ({
    caseRef: kase.caseRef,
    ...buildConfiguredRow(
      table,
      { case: kase },
      {
        href: hrefs.case(kase.id),
        caseStatus: (code) => page.caseStatus(code),
      },
    ),
  }));
  const status = issue.statusFor(membership);

  return {
    pageType: "issue",
    title: issueTitle(page.definition, membership.key),
    navigation,
    backLink: backToList(page),
    heading: issueTitle(page.definition, membership.key),
    status: issueStatusComponent(status),
    name: issueName(page, membership),
    assignedTo: assigneeName(issue),
    notice:
      status === issue.status
        ? null
        : "A new application has been added since this issue was completed. Check it, then mark the issue completed again.",
    head: tableHead(table),
    rows: sortConfiguredRows(rows, table, (row) => row.caseRef).map(
      ({ cells }) => cells,
    ),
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
    caption: issueLabel(page, membership),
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

export const buildCompleteViewModel = ({ page, membership, issue, error }) => {
  const issueHref = hrefs.issue(page, membership.key);
  return {
    pageType: "issue-complete",
    title: `Are you sure ${issueTitle(page.definition, membership.key)} is completed?`,
    backLink: { href: issueHref, text: "Back" },
    name: issueName(page, membership),
    body: "It will be set to Completed and become read only until you re-open it.",
    form: { action: `${issueHref}/complete`, version: issue.version },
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
      issue: issueLabel(page, membership),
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
      items: [
        { value: "", text: "Select a caseworker" },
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
