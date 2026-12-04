import { IssueCommand } from "./dedupe-process.js";

// The `page-type.type` that names a dedupe page in configuration.
export const DEDUPE_PAGE_TYPE = "dedupe";

// The pages of a dedupe page type, and the links between them. They are
// code, as in the prototype: configuration only sets each page's words,
// data and columns.
//
//   (list)                              the tab
//   assign                              reassign the selected groups
//   issues/{groupKey}                   one group
//   issues/{groupKey}/contact           contact the customer
//   issues/{groupKey}/complete          confirm the group is completed
//   issues/{groupKey}/compare           compare its applications
//   issues/{groupKey}/compare.csv       the comparison as a CSV file
export const DedupePage = Object.freeze({
  LIST: "list",
  ASSIGN: "assign",
  GROUP: "group",
  CONTACT: "contact",
  COMPLETE: "complete",
  COMPARE: "compare",
  CSV: "csv",
});

const GROUPS = "issues";

// The pages below a group, by their URL segment.
const belowGroup = Object.freeze({
  contact: DedupePage.CONTACT,
  complete: DedupePage.COMPLETE,
  compare: DedupePage.COMPARE,
  "compare.csv": DedupePage.CSV,
});

const segmentOf = Object.fromEntries(
  Object.entries(belowGroup).map(([segment, page]) => [page, segment]),
);

// Commands that ask for something first (a form or a confirmation) have a
// page; the others post straight from the group page.
export const commandPages = Object.freeze({
  [IssueCommand.CONTACT]: DedupePage.CONTACT,
  [IssueCommand.COMPLETE]: DedupePage.COMPLETE,
});

export const commandOf = (page) =>
  Object.keys(commandPages).find((command) => commandPages[command] === page) ??
  null;

// Pages that change groups need ReadWrite even to view.
const changing = new Set([
  DedupePage.ASSIGN,
  DedupePage.CONTACT,
  DedupePage.COMPLETE,
]);

export const changesGroups = (page) => changing.has(page);

// The path below the tab, with the group's token where the page needs one.
export const segmentsFor = (page, token) => {
  if (page === DedupePage.LIST) return [];
  if (page === DedupePage.ASSIGN) return ["assign"];
  if (!token) throw new Error(`Page ${page} needs a group key`);
  return page === DedupePage.GROUP
    ? [GROUPS, token]
    : [GROUPS, token, segmentOf[page]];
};

const topPages = Object.freeze({
  "": DedupePage.LIST,
  assign: DedupePage.ASSIGN,
});

// A group's own page, or one of the pages below it.
const groupPage = ([token, below, ...rest]) => {
  if (!token || rest.length) return null;
  if (below === undefined) return { page: DedupePage.GROUP, token };
  return Object.hasOwn(belowGroup, below)
    ? { page: belowGroup[below], token }
    : null;
};

// The page a path below the tab names, and the group token it carries.
// Null when the path is not one of the pages.
export const resolvePage = (segments) => {
  if (segments[0] === GROUPS) return groupPage(segments.slice(1));
  const id = segments.join("/");
  return Object.hasOwn(topPages, id)
    ? { page: topPages[id], token: null }
    : null;
};
