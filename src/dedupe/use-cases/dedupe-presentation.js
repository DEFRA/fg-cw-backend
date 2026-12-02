import { IssueStatus } from "../models/issue.js";

// Fixed presentation for the Clean the list process. Grants configure which
// columns they show; how an issue's status reads is the same for all of them.

export const issueStatusTag = {
  [IssueStatus.NOT_STARTED]: { text: "Not started", colour: "blue" },
  [IssueStatus.IN_PROGRESS]: { text: "In progress", colour: "turquoise" },
  [IssueStatus.CONTACTED]: { text: "Contacted customer", colour: "yellow" },
  [IssueStatus.COMPLETED]: { text: "Completed", colour: "green" },
};

export const issueStatusComponent = (status) => ({
  component: "status",
  ...issueStatusTag[status],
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

const gbp = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});
const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

const formats = {
  currency: (value) => (typeof value === "number" ? gbp.format(value) : value),
  number: (value) =>
    typeof value === "number" ? value.toLocaleString("en-GB") : value,
  date: (value) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : date.format(parsed);
  },
};

export const formatValue = (value, format) => {
  if (value === null || value === undefined || value === "") return "";
  return String(format ? formats[format](value) : value);
};

export const issueTitle = (definition, key) =>
  definition.keys
    .map(({ name, label }) => `${label} ${key.values[name]}`)
    .join(", ");
