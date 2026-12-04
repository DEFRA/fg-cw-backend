import {
  auditEntities,
  buildAuditSecurity,
} from "../../../common/audit-constants.js";
import { buildSecurityContext } from "../../../common/audit-security-context.js";

export const dedupeAudit =
  (action) =>
  ([command]) => ({
    entities: [
      {
        entity: auditEntities.DEDUPE_ISSUE,
        action,
        entityid: command.issueKey ?? command.caseType,
      },
    ],
    details: {
      security: buildSecurityContext(command.user),
      caseType: command.caseType,
      pageKey: command.pageKey,
      ...(command.action && { issueAction: command.action }),
      ...(command.issues && { issues: command.issues }),
    },
    security: buildAuditSecurity(action),
    segregationRef: `${action}-${command.user.id}`,
  });
