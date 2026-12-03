import { IssueStatus } from "../models/issue.js";

// Fixed presentation for the Clean the list process. Grants configure which
// columns they show; how an issue's status reads is the same for all of them.

export const issueStatusTag = {
  [IssueStatus.NOT_STARTED]: { text: "Not started", colour: "blue" },
  [IssueStatus.IN_PROGRESS]: { text: "In progress", colour: "light-blue" },
  [IssueStatus.CONTACTED_CUSTOMER]: {
    text: "Contacted customer",
    colour: "yellow",
  },
  [IssueStatus.RESOLVED]: { text: "Resolved", colour: "green" },
  [IssueStatus.RECHECK_REQUIRED]: {
    text: "Recheck required",
    colour: "orange",
  },
};

export const issueStatusComponent = (status) => ({
  component: "status",
  ...issueStatusTag[status],
});

// What a configured field sees as an issue's or a case's `status`, so one
// `status` cell reads the same way on both tables.
export const issueStatusView = (status) => ({
  code: status,
  ...issueStatusTag[status],
});

const themeColours = {
  NEUTRAL: "grey",
  INFO: "blue",
  NOTICE: "yellow",
  ERROR: "red",
  WARN: "orange",
  SUCCESS: "green",
};

export const caseStatusView = (code, status) => ({
  code,
  text: status?.name ?? code,
  colour: themeColours[status?.theme] ?? "grey",
});

const encode = encodeURIComponent;

// Frontend routes. The BFF owns them so the frontend never builds a URL.
export const hrefs = {
  cases: (caseType) => `/case-types/${encode(caseType)}/cases`,
  page: ({ caseType, pageKey }) =>
    `/case-types/${encode(caseType)}/pages/${encode(pageKey)}`,
  issue: (page, key) => `${hrefs.page(page)}/issues/${key.token}`,
  assign: (page) => `${hrefs.page(page)}/assign`,
  case: (caseId) => `/cases/${caseId}`,
};

export const issueTitle = (definition, key) =>
  definition.keys
    .map(({ name, label }) => `${label} ${key.values[name]}`)
    .join(", ");
