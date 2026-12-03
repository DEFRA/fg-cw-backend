import Boom from "@hapi/boom";
import { AccessControl } from "../../common/access-control.js";
import { findCurrent } from "../../cases/repositories/config-version.repository.js";
import { findByCodeAndVersion } from "../../cases/repositories/workflow.repository.js";
import { buildCaseFilter } from "../../cases/use-cases/build-case-filter.js";
import { resolveAndFetchWorkflowUseCase } from "../../cases/use-cases/resolve-and-fetch-workflow.use-case.js";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { CleanTheListDefinition } from "../models/clean-the-list-definition.js";
import { IssueRuleError } from "../models/dedupe-errors.js";
import { IssueKey } from "../models/issue-key.js";
import { PageType } from "../models/page-tree.js";
import { caseStatusView } from "./dedupe-presentation.js";

const readRoles = [IdpRoles.Read, IdpRoles.ReadWrite];

// Clean the list always works on the case type's current workflow: issues
// span applications that may have been created under older versions.
export const loadCurrentWorkflow = async (caseType) => {
  const current = await findCurrent(caseType);
  if (!current) {
    throw Boom.notFound(`Case type "${caseType}" has no current workflow`);
  }
  return (
    (await findByCodeAndVersion(caseType, current.version)) ??
    (await resolveAndFetchWorkflowUseCase(caseType, current.version)).workflow
  );
};

const pageRoles = (workflow, tab) =>
  tab.requiredRoles ?? workflow.requiredRoles;

export const canOpenPage = (user, workflow, tab) =>
  AccessControl.canAccess(user, {
    idpRoles: readRoles,
    appRoles: workflow.requiredRoles,
  }) &&
  AccessControl.canAccess(user, {
    idpRoles: readRoles,
    appRoles: pageRoles(workflow, tab),
  });

export const canWork = (user) => user.hasIdpRole(IdpRoles.ReadWrite);

export class CleanTheListPage {
  constructor({ caseType, pageKey, title, definition, workflow }) {
    this.caseType = caseType;
    this.pageKey = pageKey;
    this.title = title;
    this.definition = definition;
    this.workflow = workflow;
  }

  keyFrom(token) {
    return IssueKey.fromToken(this.caseType, token, this.definition.keyNames);
  }

  // The case's own status, as its workflow names it, for the configured fields.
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

export const pageFor = (workflow, pageKey) => {
  const tab = workflow.caseListPages[pageKey];
  return new CleanTheListPage({
    caseType: workflow.code,
    pageKey,
    title: tab.title,
    definition: CleanTheListDefinition.compile(tab["page-type"].configuration),
    workflow,
  });
};

// Same 404/403 answers as the case list filtered by type, then the page's
// own roles. Writing needs ReadWrite as well.
export const loadCleanTheList = async (
  { caseType, pageKey, user },
  { write = false } = {},
) => {
  await buildCaseFilter({ user, caseType });
  const workflow = await loadCurrentWorkflow(caseType);
  const tab = workflow.caseListPages[pageKey];
  if (!tab) throw Boom.notFound(`Page "${pageKey}" not found`);
  if (!canOpenPage(user, workflow, tab) || (write && !canWork(user))) {
    throw Boom.forbidden(`User ${user.id} cannot use page "${pageKey}"`);
  }
  return pageFor(workflow, pageKey);
};

export const issueKeyFor = (page, token) => {
  try {
    return page.keyFrom(token);
  } catch (error) {
    if (error instanceof IssueRuleError) throw Boom.notFound(error.message);
    throw error;
  }
};

const changesIssues = (node) =>
  node.type === PageType.ASSIGN || node.type === PageType.COMMAND;

const segmentsOf = (path) => (path ? path.split("/").filter(Boolean) : []);

// The configured page a URL below the tab names, with the issue key it
// carries. Pages that change anything (forms, assign) need ReadWrite even to
// view. Writes the resolved key and command onto the command for auditing.
export const locatePage = async (command, { write = false } = {}) => {
  const page = await loadCleanTheList(command, { write });
  const found = page.definition.pages.resolve(segmentsOf(command.path));
  if (!found) throw Boom.notFound(`Page "${command.path}" not found`);
  const { page: node, token } = found;
  if (changesIssues(node) && !canWork(command.user)) {
    throw Boom.forbidden(`User ${command.user.id} cannot change issues`);
  }
  command.issueKey = token;
  return { page, node, key: token && issueKeyFor(page, token) };
};
