import { describe, expect, it } from "vitest";
import { WorkflowComms } from "./workflow-comms.js";

const definition = (overrides = {}) => ({
  code: "DRAFT_AGREEMENT_READY",
  notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
  recipient: "$.payload.answers.applicant.business.email",
  crn: "$.payload.identifiers.crn",
  sbi: "$.payload.identifiers.sbi",
  personalisation: {
    caseRef: "$.caseRef",
    scheme: "Pigs Might Fly",
  },
  emailReplyToId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
  ...overrides,
});

describe("WorkflowComms", () => {
  describe("fromDefinition", () => {
    it("builds comms from a published definition", () => {
      expect(WorkflowComms.fromDefinition(definition())).toEqual(
        new WorkflowComms(definition()),
      );
    });

    it("drops fields it does not know", () => {
      const comms = WorkflowComms.fromDefinition(
        definition({ unexpected: "value" }),
      );

      expect(comms).not.toHaveProperty("unexpected");
    });

    it("accepts comms without personalisation or a reply-to id", () => {
      const comms = WorkflowComms.fromDefinition(
        definition({ personalisation: undefined, emailReplyToId: undefined }),
      );

      expect(comms.personalisation).toBeUndefined();
      expect(comms.emailReplyToId).toBeUndefined();
    });

    it("accepts JSONata expressions as paths into the case", () => {
      expect(() =>
        WorkflowComms.fromDefinition(
          definition({
            recipient: "jsonata:$.payload.answers.applicant.business.email",
            crn: "jsonata:$string($.payload.identifiers.crn)",
          }),
        ),
      ).not.toThrow();
    });

    it("rejects a code that is not upper case", () => {
      expect(() =>
        WorkflowComms.fromDefinition(
          definition({ code: "draft-agreement-ready" }),
        ),
      ).toThrow(
        'Invalid WorkflowComms "draft-agreement-ready": "code" with value',
      );
    });

    it.each([
      [
        "no template id",
        { notifyTemplateId: undefined },
        '"notifyTemplateId" is required',
      ],
      [
        "a template id that is not a UUID",
        { notifyTemplateId: "not-a-uuid" },
        '"notifyTemplateId" must be a valid GUID',
      ],
      ["no recipient", { recipient: undefined }, '"recipient" is required'],
      ["no crn", { crn: undefined }, '"crn" is required'],
      ["no sbi", { sbi: undefined }, '"sbi" is required'],
      [
        "a recipient that is not a path into the case",
        { recipient: "payload.answers.applicant.business.email" },
        '"recipient" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "a crn that is not a path into the case",
        { crn: "1234" },
        '"crn" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "personalisation that is not text",
        { personalisation: { caseRef: 1 } },
        '"personalisation.caseRef" must be a string',
      ],
      [
        "a reply-to id that is not a UUID",
        { emailReplyToId: "noreply" },
        '"emailReplyToId" must be a valid GUID',
      ],
    ])("rejects comms with %s", (_, overrides, reason) => {
      expect(() => WorkflowComms.fromDefinition(definition(overrides))).toThrow(
        `Invalid WorkflowComms "DRAFT_AGREEMENT_READY": ${reason}`,
      );
    });

    it("reports every problem at once", () => {
      expect(() =>
        WorkflowComms.fromDefinition(
          definition({ notifyTemplateId: "not-a-uuid", sbi: undefined }),
        ),
      ).toThrow(
        'Invalid WorkflowComms "DRAFT_AGREEMENT_READY": "notifyTemplateId" must be a valid GUID, "sbi" is required',
      );
    });
  });

  describe("constructor", () => {
    it("validates comms loaded from a stored workflow", () => {
      expect(
        () => new WorkflowComms(definition({ notifyTemplateId: undefined })),
      ).toThrow(
        'Invalid WorkflowComms "DRAFT_AGREEMENT_READY": "notifyTemplateId" is required',
      );
    });
  });
});
