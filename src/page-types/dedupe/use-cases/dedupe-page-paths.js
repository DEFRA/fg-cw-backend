export const createDedupePagePath = ({ caseType, pageId }) =>
  `/case-types/${encodeURIComponent(caseType)}/${encodeURIComponent(pageId)}`;

// groupKey is encoded again so the route parameter decodes back to it exactly.
export const createGroupHref = ({ caseType, pageId, groupKey }) =>
  `${createDedupePagePath({ caseType, pageId })}/groups/${encodeURIComponent(groupKey)}`;

export const createCompareHref = ({ caseType, pageId, groupKey }) =>
  `${createGroupHref({ caseType, pageId, groupKey })}/compare`;

export const createCompareCsvHref = ({ caseType, pageId, groupKey }) =>
  `${createGroupHref({ caseType, pageId, groupKey })}/compare.csv`;
