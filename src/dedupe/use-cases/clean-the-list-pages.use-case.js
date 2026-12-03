import Boom from "@hapi/boom";
import { DedupePage } from "../models/dedupe-pages.js";
import { assignIssues, viewAssignPage } from "./assign-issues.use-case.js";
import { viewCompare, viewCompareCsv } from "./compare-group.use-case.js";
import { locatePage } from "./load-clean-the-list.js";
import { runIssueCommand, viewCommandPage } from "./update-issue.use-case.js";
import { viewGroup, viewList } from "./view-clean-the-list.use-case.js";

// Every page of a dedupe page type is served from here, by which page the
// path names. The pages are code; their words and columns are configured.
export const viewPageUseCase = async (command) => {
  const located = await locatePage(command);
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
export const submitPageUseCase = async (command) => {
  const located = await locatePage(command, { write: true });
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
