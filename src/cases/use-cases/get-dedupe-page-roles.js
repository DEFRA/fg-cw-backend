export const getDedupePageRoles = (workflow, page) =>
  workflow.getApplicableRoles({
    phaseCode: page.configuration.scope.phase,
    stageCode: page.configuration.scope.stage,
  });
