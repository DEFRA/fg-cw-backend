import Boom from "@hapi/boom";
import { AccessControl } from "../../common/access-control.js";
import { findCurrent } from "../../cases/repositories/config-version.repository.js";
import { findByCodeAndVersion } from "../../cases/repositories/workflow.repository.js";
import { buildCaseFilter } from "../../cases/use-cases/build-case-filter.js";
import { resolveAndFetchWorkflowUseCase } from "../../cases/use-cases/resolve-and-fetch-workflow.use-case.js";
import { IdpRoles } from "../../users/models/idp-roles.js";

const readRoles = [IdpRoles.Read, IdpRoles.ReadWrite];

// Configured pages always work on the case type's current workflow: a page
// can span applications created under older versions.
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

// Anyone who can work the case type can see its configured pages.
export const canOpenPage = (user, workflow) =>
  AccessControl.canAccess(user, {
    idpRoles: readRoles,
    appRoles: workflow.requiredRoles,
  });

export const canWork = (user) => user.hasIdpRole(IdpRoles.ReadWrite);

// The page a request names, with its workflow. Same 404/403
// answers as the case list filtered by type. Writing needs ReadWrite as
// well.
export const findPage = async (
  { caseType, pageKey, user },
  { write = false } = {},
) => {
  await buildCaseFilter({ user, caseType });
  const workflow = await loadCurrentWorkflow(caseType);
  if (!Object.hasOwn(workflow.configuredPages, pageKey)) {
    throw Boom.notFound(`Page "${pageKey}" not found`);
  }
  if (!canOpenPage(user, workflow) || (write && !canWork(user))) {
    throw Boom.forbidden(`User ${user.id} cannot use page "${pageKey}"`);
  }
  return { workflow, page: workflow.configuredPages[pageKey] };
};
