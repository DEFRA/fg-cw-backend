import Boom from "@hapi/boom";
import { AccessControl } from "../../common/access-control.js";
import { findCurrent } from "../../cases/repositories/config-version.repository.js";
import { findByCodeAndVersion } from "../../cases/repositories/workflow.repository.js";
import { buildCaseFilter } from "../../cases/use-cases/build-case-filter.js";
import { resolveAndFetchWorkflowUseCase } from "../../cases/use-cases/resolve-and-fetch-workflow.use-case.js";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { CleanTheListDefinition } from "../models/clean-the-list-definition.js";
import { IssueRuleError } from "../models/dedupe-errors.js";
import {
  changesGroups,
  DedupePage,
  resolvePage,
} from "../models/dedupe-pages.js";
import { IssueKey } from "../models/issue-key.js";
import { caseStatusView } from "./dedupe-presentation.js";

const readRoles = [IdpRoles.Read, IdpRoles.ReadWrite];

// Clean the list always works on the case type's current workflow: groups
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

// Anyone who can work the case type can see its dedupe page.
export const canOpenPage = (user, workflow) =>
  AccessControl.canAccess(user, {
    idpRoles: readRoles,
    appRoles: workflow.requiredRoles,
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

export const pageFor = (workflow, pageKey) => {
  const entry = workflow.dedupePages[pageKey];
  return new CleanTheListPage({
    caseType: workflow.code,
    pageKey,
    title: entry.title,
    definition: CleanTheListDefinition.compilePage(entry),
    workflow,
  });
};

// Same 404/403 answers as the case list filtered by type. Writing needs
// ReadWrite as well.
export const loadCleanTheList = async (
  { caseType, pageKey, user },
  { write = false } = {},
) => {
  await buildCaseFilter({ user, caseType });
  const workflow = await loadCurrentWorkflow(caseType);
  if (!Object.hasOwn(workflow.dedupePages, pageKey)) {
    throw Boom.notFound(`Page "${pageKey}" not found`);
  }
  if (!canOpenPage(user, workflow) || (write && !canWork(user))) {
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

export const locatePage = async (command, { write = false } = {}) => {
  const page = await loadCleanTheList(command, { write });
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
