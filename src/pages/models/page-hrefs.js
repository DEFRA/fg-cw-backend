const encode = encodeURIComponent;

// Frontend routes. The BFF owns them so the frontend never builds a URL, and
// a configuration never holds one.
export const pageHrefs = {
  cases: (caseType) => `/case-types/${encode(caseType)}/cases`,
  // A configured page's tab.
  page: ({ caseType, pageKey }) =>
    `/case-types/${encode(caseType)}/pages/${encode(pageKey)}`,
};
