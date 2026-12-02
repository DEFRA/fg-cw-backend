import { describe, expect, it, vi } from "vitest";
import { isAuditTarget } from "./event-audit.js";

// Inlined rather than referencing the constant below: `vi.mock` is hoisted
// above every declaration in this file.
vi.mock("../common/config.js", () => ({
  config: {
    get: (key) =>
      key === "aws.sns.auditTopicArn"
        ? "arn:aws:sns:eu-west-2:000000000000:cw__sns__audit_topic_arn"
        : undefined,
  },
}));

const ARN = "arn:aws:sns:eu-west-2:000000000000:cw__sns__audit_topic_arn";
const OTHER_ARN =
  "arn:aws:sns:eu-west-2:000000000000:cw__sns__case_status_updated_fifo.fifo";

describe("isAuditTarget", () => {
  it("recognises the topic write-audit-event.js addresses", () => {
    expect(isAuditTarget(ARN)).toBe(true);
  });

  it.each([OTHER_ARN, "internal:message-bus", null, undefined, ""])(
    "does not recognise %p",
    (target) => {
      expect(isAuditTarget(target)).toBe(false);
    },
  );
});

describe("with no audit topic configured", () => {
  it("recognises nothing as audit", async () => {
    vi.resetModules();
    vi.doMock("../common/config.js", () => ({
      config: { get: () => undefined },
    }));

    const unconfigured = await import("./event-audit.js");

    expect(unconfigured.isAuditTarget(ARN)).toBe(false);

    vi.doUnmock("../common/config.js");
    vi.resetModules();
  });
});
