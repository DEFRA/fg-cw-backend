// Fixed presentation for Clean the list. Grants configure their statuses'
// wording and colours in the journey; this shapes them for both tables.

// What a configured field sees as an issue's or a case's `status`, so one
// `status` cell reads the same way on both tables.
export const issueStatusView = (journey, status) => journey.status(status);

export const issueStatusComponent = (journey, status) => {
  const { text, colour } = journey.status(status);
  return { component: "status", text, colour };
};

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
