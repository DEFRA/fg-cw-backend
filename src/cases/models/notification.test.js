import { describe, expect, it } from "vitest";
import { Notification } from "./notification.js";

const request = {
  correlationId: "dc0d147b-c18e-4610-93e7-b4019a63ade8",
  datetime: "2026-12-22T10:00:00.000Z",
  eventData: {
    caseReference: "CASE-REF-001",
    sbi: "900000001",
    crn: "1100000001",
    grantType: "pigs-might-fly",
    recipient: "sbi",
    templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
    templateData: { personName: "" },
  },
};

const comms = { code: "AGREEMENT_OFFERED", name: "Agreement offer email" };

const forStageOutcome = (overrides = {}) =>
  Notification.forStageOutcome({
    request,
    comms,
    actionCode: "AGREEMENT_SENT",
    createdBy: "64c88faac1f56f71e1b89a33",
    ...overrides,
  });

describe("Notification", () => {
  describe("forStageOutcome", () => {
    it("records the email a stage outcome asked for as pending", () => {
      expect(forStageOutcome().toDocument()).toEqual({
        _id: "dc0d147b-c18e-4610-93e7-b4019a63ade8",
        channel: "EMAIL",
        provider: "GRANTS_COMMS",
        status: "PENDING",
        subject: {
          type: "CASE",
          caseRef: "CASE-REF-001",
          workflowCode: "pigs-might-fly",
        },
        trigger: {
          type: "STAGE_OUTCOME",
          actionCode: "AGREEMENT_SENT",
          createdBy: "64c88faac1f56f71e1b89a33",
        },
        template: {
          commsCode: "AGREEMENT_OFFERED",
          name: "Agreement offer email",
          templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
        },
        recipientRef: "sbi",
        createdAt: "2026-12-22T10:00:00.000Z",
      });
    });

    it("holds no CRN, SBI or template data", () => {
      expect(JSON.stringify(forStageOutcome().toDocument())).not.toMatch(
        /1100000001|900000001|personName/,
      );
    });

    it("leaves the name out when a stored workflow gives the comms none", () => {
      const { template } = forStageOutcome({
        comms: { code: "AGREEMENT_OFFERED" },
      }).toDocument();

      expect(template).toEqual({
        commsCode: "AGREEMENT_OFFERED",
        templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
      });
    });
  });

  describe("constructor", () => {
    it("drops fields it does not know", () => {
      const notification = new Notification({
        ...forStageOutcome().toDocument(),
        crn: "1100000001",
      });

      expect(notification).not.toHaveProperty("crn");
    });

    it.each([
      ["no id", { _id: undefined }, '"_id" is required'],
      ["an unknown status", { status: "SENT" }, '"status" must be [PENDING]'],
      ["an unknown channel", { channel: "SMS" }, '"channel" must be [EMAIL]'],
      [
        "no recipient",
        { recipientRef: undefined },
        '"recipientRef" is required',
      ],
    ])("rejects a notification with %s", (_, overrides, reason) => {
      expect(
        () =>
          new Notification({ ...forStageOutcome().toDocument(), ...overrides }),
      ).toThrow(reason);
    });
  });
});
