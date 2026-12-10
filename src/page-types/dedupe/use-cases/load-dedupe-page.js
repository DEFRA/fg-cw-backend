import Boom from "@hapi/boom";
import { AccessControl } from "../../../common/access-control.js";
import { canWork } from "../../../pages/use-cases/find-page.js";
import { DedupeDefinition } from "../models/dedupe-definition.js";
import { IssueRuleError } from "../models/dedupe-errors.js";
import {
  changesGroups,
  DedupePage,
  resolvePage,
  DEDUPE_PAGE_TYPE,
} from "../models/dedupe-pages.js";
import { IssueKey } from "../models/issue-key.js";
import { caseStatusView } from "./dedupe-presentation.js";

// A dedupe page as one request sees it: its configuration compiled, and the
// workflow it belongs to.
export class ConfiguredDedupePage {
  constructor({ caseType, pageKey, title, definition, workflow, navigation }) {
    this.caseType = caseType;
    this.pageKey = pageKey;
    this.title = title;
    this.definition = definition;
    this.workflow = workflow;
    this.navigation = navigation;
  }

  keyFrom(token) {
    return IssueKey.fromToken(this.caseType, token, this.definition.keyNames);
  }

  // The roles that can assign groups and be assigned them: the page's
  // `assign.requiredRoles`, otherwise the workflow's.
  get assignRoles() {
    return this.definition.assignRoles ?? this.workflow.requiredRoles;
  }

  // Assigning needs ReadWrite and, when set, the page's assign roles.
  canAssign(user) {
    return (
      canWork(user) &&
      (!this.definition.assignRoles ||
        AccessControl.canAccess(user, {
          idpRoles: [],
          appRoles: this.definition.assignRoles,
        }))
    );
  }

  // The case's own status, as its workflow names it.
  caseStatus(statusCode) {
    const stage = this.workflow.phases
      .find((phase) => phase.code === this.definition.scope.phase)
      ?.stages.find((item) => item.code === this.definition.scope.stage);
    return caseStatusView(
      statusCode,
      stage?.statuses.find((item) => item.code === statusCode),
    );
  }
}

// `context` is what the page layer gives a page type: the workflow, and
// navigation() for the tabs with this page current.
export const dedupePageFor = ({ workflow, navigation }, pageKey) => {
  const entry = workflow.pagesOfType(DEDUPE_PAGE_TYPE)[pageKey];
  return new ConfiguredDedupePage({
    caseType: workflow.code,
    pageKey,
    title: entry.title,
    definition: DedupeDefinition.compilePage(entry),
    workflow,
    navigation,
  });
};

export const issueKeyFor = (page, token) => {
  try {
    return page.keyFrom(token);
  } catch (error) {
    if (error instanceof IssueRuleError) throw Boom.notFound(error.message);
    throw error;
  }
};

const segmentsOf = (path) => (path ? path.split("/").filter(Boolean) : []);

// Compare and its CSV exist only when the page configures them.
const isConfigured = (page, pageType) => {
  if (pageType === DedupePage.COMPARE) return Boolean(page.definition.compare);
  if (pageType === DedupePage.CSV) return Boolean(page.definition.csv);
  return true;
};

// The page a URL below the tab names, with the group key it carries. Pages
// that change anything (forms, assign) need ReadWrite even to view, and
// assigning needs the page's assign roles. Writes the resolved key onto the
// command for auditing.
const mayUse = (page, pageType, user) => {
  if (pageType === DedupePage.ASSIGN) return page.canAssign(user);
  return !changesGroups(pageType) || canWork(user);
};

// The page and workflow have been found, and the user may open the page,
// by the generic page layer (src/pages).
export const locatePage = (command, context) => {
  const page = dedupePageFor(context, command.pageKey);
  const found = resolvePage(segmentsOf(command.path));
  if (!found || !isConfigured(page, found.page)) {
    throw Boom.notFound(`Page "${command.path}" not found`);
  }
  if (!mayUse(page, found.page, command.user)) {
    throw Boom.forbidden(`User ${command.user.id} cannot change issues`);
  }
  command.issueKey = found.token;
  return {
    page,
    pageType: found.page,
    key: found.token && issueKeyFor(page, found.token),
  };
};
