import Boom from "@hapi/boom";
import { findCurrent } from "../repositories/config-version.repository.js";
import { resolveCurrentWorkflowUseCase } from "./resolve-current-workflow.use-case.js";

export const loadCaseTypeWorkflow = async (caseType) => {
  const configVersion = await findCurrent(caseType);

  if (!configVersion) {
    throw Boom.notFound(`Case type "${caseType}" not found`);
  }

  const { workflow } = await resolveCurrentWorkflowUseCase(
    caseType,
    configVersion.version,
  );

  if (!workflow) {
    throw Boom.notFound(`Case type "${caseType}" not found`);
  }

  return workflow;
};
