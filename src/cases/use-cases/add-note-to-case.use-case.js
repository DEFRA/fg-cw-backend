import Boom from "@hapi/boom";
import { AccessControl } from "../../common/access-control.js";
import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../common/audit-constants.js";
import { buildSecurityContext } from "../../common/audit-security-context.js";
import { logger } from "../../common/logger.js";
import { withAudit } from "../../common/with-audit.js";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { RequiredAppRoles } from "../models/required-app-roles.js";
import { update } from "../repositories/case.repository.js";
import { loadCase } from "./load-case.js";
import {
  persistResolvedVersion,
  resolveWorkflowForCase,
} from "./resolve-current-workflow.use-case.js";

// `session` is optional: a caller adding the same note to several cases
// (Clean the list's customer contact) passes its transaction so every note
// and its audit event commit together.
const addNoteToCase = async (command, session) => {
  const { caseId, text, user } = command;

  logger.info(`Adding a note to case "${caseId}"`);

  const kase = await loadCase(command, session);

  const { workflow, resolvedVersion } = await resolveWorkflowForCase(kase);
  if (session) {
    // Written by the update below, inside the caller's transaction: a write
    // outside it to the same case would conflict with the transaction.
    kase.currentConfigVersion = resolvedVersion ?? kase.currentConfigVersion;
  } else {
    await persistResolvedVersion(kase, resolvedVersion);
  }

  if (!workflow) {
    throw Boom.notFound(`Workflow not found: ${kase.workflowCode}`);
  }

  AccessControl.authorise(user, {
    idpRoles: [IdpRoles.ReadWrite],
    appRoles: workflow.requiredRoles ?? RequiredAppRoles.None,
  });

  const note = kase.addNote({
    text,
    createdBy: user.id,
  });

  await update(kase, session);

  logger.info(`Note with nodeRef "${note.ref}" created by User "${user.id}"`);

  logger.info(`Finished: Adding a note to case "${caseId}"`);

  return note;
};

export const addNoteToCaseAuditDataBuilder = ([command], result) => ({
  entities: [
    {
      entity: auditEntities.CASE,
      action: auditActions.ADD_NOTE_TO_CASE,
      entityid: command.caseRef ?? command.caseId,
    },
  ],
  details: {
    security: buildSecurityContext(command.user),
    note: { ref: result?.ref },
  },
  security: buildAuditSecurity(auditActions.ADD_NOTE_TO_CASE),
  segregationRef: `add-note-to-case-${command.caseId}`,
});

export const addNoteToCaseUseCase = withAudit(
  addNoteToCase,
  addNoteToCaseAuditDataBuilder,
);
