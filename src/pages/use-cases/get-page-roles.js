import { IdpRoles } from "../../users/models/idp-roles.js";

// The access a page needs, from the phase and stage it is scoped to. Used for
// both the page link and the page itself, so a user who sees the link can open
// the page and one who cannot open it does not see the link.
export const getPageRoles = (workflow, page) => {
  const { phase, stage } = page.scope;

  return {
    idpRoles: [IdpRoles.ReadWrite],
    appRoles: workflow.getApplicableRoles({
      phaseCode: phase,
      stageCode: stage,
    }),
  };
};
