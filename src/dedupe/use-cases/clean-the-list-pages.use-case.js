import Boom from "@hapi/boom";
import { PageType } from "../models/page-tree.js";
import { assignIssues, viewAssignPage } from "./assign-issues.use-case.js";
import { locatePage } from "./load-clean-the-list.js";
import { runIssueCommand, viewCommandPage } from "./update-issue.use-case.js";
import { viewIssue, viewList } from "./view-clean-the-list.use-case.js";

// Every page below the tab is served from here, by what its configuration
// says it is.
export const viewPageUseCase = async (command) => {
  const located = await locatePage(command);
  command.located = located;
  switch (located.node.type) {
    case PageType.ISSUE_LIST:
      return viewList(command);
    case PageType.ISSUE:
      return viewIssue(command);
    case PageType.COMMAND:
      return viewCommandPage(located, command.user);
    default:
      return viewAssignPage(located, command);
  }
};

// Changes: a command from an issue or command page, or assigning issues.
export const submitPageUseCase = async (command) => {
  const located = await locatePage(command, { write: true });
  switch (located.node.type) {
    case PageType.ISSUE:
    case PageType.COMMAND:
      return runIssueCommand(located, command);
    case PageType.ASSIGN:
      return assignIssues(located, command);
    default:
      throw Boom.methodNotAllowed("Nothing can be posted to this page");
  }
};
