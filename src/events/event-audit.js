import { config } from "../common/config.js";

// What makes a row an audit record, said once, for the stamp backfill.
//
// Identified POSITIVELY, by where the row was addressed: `write-audit-event.js`
// is the only thing in this service that targets `aws.sns.auditTopicArn`. The
// absence of a CloudEvent type is a consequence, not the definition - other
// type-less rows exist.

// Read through a getter rather than captured at import time: suites mock
// `config` per test. Optional chaining because a partially mocked config is a
// normal thing in this repo.
const AUDIT_TOPIC_KEY = "aws.sns.auditTopicArn";

const auditTopicArn = () => config?.get?.(AUDIT_TOPIC_KEY) ?? null;

// Compare topic NAMES (the segment after the last colon), never whole ARNs:
// the account id differs between environments and a database outlives the
// account that wrote into it, so a whole-ARN comparison mislabels every row
// written under any other account. The name is the identity - this service
// only ever reads its own database.
const topicName = (arn) =>
  typeof arn === "string" ? arn.slice(arn.lastIndexOf(":") + 1) : null;

export const isAuditTarget = (target) => {
  const name = topicName(auditTopicArn());

  return Boolean(name) && topicName(target) === name;
};
