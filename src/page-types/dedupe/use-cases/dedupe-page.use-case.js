import Boom from "@hapi/boom";
import { DedupePage } from "../models/dedupe-pages.js";
import { assignIssues, viewAssignPage } from "./assign-issues.use-case.js";
import { viewCompare, viewCompareCsv } from "./compare-group.use-case.js";
import { dedupePageFor, locatePage } from "./load-dedupe-page.js";
import { isOpen, loadIssues } from "./load-issues.js";
import { runIssueCommand, viewCommandPage } from "./update-issue.use-case.js";
import { viewGroup, viewList } from "./view-issues.use-case.js";

// Every page of a dedupe page is served from here, by which page the path
// names. The pages are code; their words and columns are configured. The
// page layer (src/pages) has found the page, checked the user may open it,
// and given its workflow and navigation as `context`.
export const viewDedupePage = async (command, context) => {
  const located = locatePage(command, context);
  command.located = located;
  switch (located.pageType) {
    case DedupePage.LIST:
      return viewList(command);
    case DedupePage.GROUP:
      return viewGroup(command);
    case DedupePage.CONTACT:
    case DedupePage.COMPLETE:
      return viewCommandPage(located, command.user);
    case DedupePage.COMPARE:
      return viewCompare(command);
    case DedupePage.CSV:
      return viewCompareCsv(command);
    default:
      return viewAssignPage(located, command);
  }
};

// Changes: a command from a group or command page, or assigning groups.
export const submitDedupePage = async (command, context) => {
  const located = locatePage(command, context);
  switch (located.pageType) {
    case DedupePage.GROUP:
    case DedupePage.CONTACT:
    case DedupePage.COMPLETE:
      return runIssueCommand(located, command);
    case DedupePage.ASSIGN:
      return assignIssues(located, command);
    default:
      throw Boom.methodNotAllowed("Nothing can be posted to this page");
  }
};

// The tab's badge: the configured label counting the groups not yet
// completed, when the page shows one and any are open.
export const dedupeBadge = async ({ workflow, pageKey }) => {
  const page = dedupePageFor({ workflow }, pageKey);
  const { content } = page.definition;
  const open = content.showBadge
    ? (await loadIssues(page)).filter(isOpen).length
    : 0;
  return open
    ? {
        text: String(open),
        label: `${content.badgeLabel ?? "Issues not completed"}:`,
      }
    : null;
};
