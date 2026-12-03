import { segmentsFor } from "../models/dedupe-pages.js";

// Fixed presentation for Clean the list: the URLs between its pages, and
// the words the process uses whatever the grant.

const encode = encodeURIComponent;

// Frontend routes. The BFF owns them so the frontend never builds a URL, and
// a configuration never holds one.
export const hrefs = {
  cases: (caseType) => `/case-types/${encode(caseType)}/cases`,
  // The tab: the list page.
  page: ({ caseType, pageKey }) =>
    `/case-types/${encode(caseType)}/pages/${encode(pageKey)}`,
  // Any page, with the group's key where the page needs one.
  to: (page, pageType, key) =>
    [
      hrefs.page(page),
      ...segmentsFor(pageType, key?.token).map((segment) => encode(segment)),
    ].join("/"),
  case: (caseId) => `/cases/${caseId}`,
};

// "SBI 244666513": each grouping key's label and value.
export const issueTitle = (definition, key) =>
  definition.keys
    .map(({ name, label }) => `${label} ${key.values[name]}`)
    .join(", ");

export const NOT_ASSIGNED = "Not assigned";

export const assigneeName = (issue) => issue.assignee?.name ?? NOT_ASSIGNED;

const themes = new Set([
  "NEUTRAL",
  "INFO",
  "NOTICE",
  "ERROR",
  "WARN",
  "SUCCESS",
]);

// A case's own status, as its workflow names it.
export const caseStatusView = (code, status) => ({
  code,
  name: status?.name ?? code,
  theme: themes.has(status?.theme) ? status.theme : "NEUTRAL",
});
