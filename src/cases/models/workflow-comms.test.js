import { describe, expect, it } from "vitest";
import { WorkflowComms } from "./workflow-comms.js";

const definition = (overrides = {}) => ({
  code: "DRAFT_AGREEMENT_READY",
  name: "Draft Agreement Ready",
  notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
  recipient: "both",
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

    it("accepts an empty personalisation value for the orchestrator to fill", () => {
      const comms = WorkflowComms.fromDefinition(
        definition({ personalisation: { personName: "" } }),
      );

      expect(comms.personalisation).toEqual({ personName: "" });
    });

    it("accepts fixed text and paths as personalisation", () => {
      expect(() =>
        WorkflowComms.fromDefinition(
          definition({
            personalisation: {
              scheme: "Pigs Might Fly",
              price: "$5 per pig",
              caseRef: "$.caseRef",
              business: "jsonata:$uppercase($.payload.businessName)",
            },
          }),
        ),
      ).not.toThrow();
    });

    it("accepts JSONata expressions as paths into the case", () => {
      expect(() =>
        WorkflowComms.fromDefinition(
          definition({
            crn: "jsonata:$string($.payload.identifiers.crn)",
            sbi: "jsonata:$.payload.identifiers.sbi",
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
      ["no name", { name: undefined }, '"name" is required'],
      ["an empty name", { name: "" }, '"name" is not allowed to be empty'],
      [
        "no template id",
        { notifyTemplateId: undefined },
        '"notifyTemplateId" is required',
      ],
      [
        "a template id that is not a UUID",
        { notifyTemplateId: "not-a-uuid" },
        '"notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      ],
      [
        "a template id separated by colons",
        { notifyTemplateId: "5f2b8c4e:9d1a:4c3b:8e7f:1a2b3c4d5e6f" },
        '"notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      ],
      [
        "a template id with no separators",
        { notifyTemplateId: "5f2b8c4e9d1a4c3b8e7f1a2b3c4d5e6f" },
        '"notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      ],
      [
        "a template id in braces",
        { notifyTemplateId: "{5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f}" },
        '"notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      ],
      ["no recipient", { recipient: undefined }, '"recipient" is required'],
      ["no crn", { crn: undefined }, '"crn" is required'],
      ["no sbi", { sbi: undefined }, '"sbi" is required'],
      [
        "a recipient that is not sbi, crn or both",
        { recipient: "$.payload.answers.applicant.business.email" },
        '"recipient" must be one of [sbi, crn, both]',
      ],
      [
        "a recipient in upper case",
        { recipient: "BOTH" },
        '"recipient" must be one of [sbi, crn, both]',
      ],
      [
        "an sbi that is not a path into the case",
        { sbi: "payload.identifiers.sbi" },
        '"sbi" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "a crn that is not a path into the case",
        { crn: "1234" },
        '"crn" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "an sbi that is an empty path",
        { sbi: "$." },
        '"sbi" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "a crn that is not a valid JSONata expression",
        { crn: "jsonata:(" },
        '"crn" must be a valid JSONata expression: Expected ")" before end of expression',
      ],
      [
        "an empty JSONata expression",
        { sbi: "jsonata:" },
        '"sbi" must be a valid JSONata expression',
      ],
      [
        "a crn that refers to a row",
        { crn: "@.crn" },
        '"crn" cannot refer to a row ("@."): comms are resolved against the case',
      ],
      [
        "a JSONata expression that refers to a row",
        { sbi: "jsonata:@.sbi" },
        '"sbi" cannot refer to a row ("@."): comms are resolved against the case',
      ],
      [
        "personalisation that refers to a row",
        { personalisation: { name: "@.applicantName" } },
        '"personalisation.name" cannot refer to a row ("@."): comms are resolved against the case',
      ],
      [
        "personalisation with a JSONata expression that refers to a row",
        { personalisation: { name: "jsonata:$uppercase(@.applicantName)" } },
        '"personalisation.name" cannot refer to a row ("@."): comms are resolved against the case',
      ],
      [
        "personalisation that is an empty path",
        { personalisation: { caseRef: "$." } },
        '"personalisation.caseRef" must be a path into the case ("$." or "jsonata:")',
      ],
      [
        "personalisation that is not a valid JSONata expression",
        { personalisation: { caseRef: "jsonata:(" } },
        '"personalisation.caseRef" must be a valid JSONata expression',
      ],
      [
        "personalisation that is not text",
        { personalisation: { caseRef: 1 } },
        '"personalisation.caseRef" must be a string',
      ],
      [
        "a reply-to id that is not a UUID",
        { emailReplyToId: "noreply" },
        '"emailReplyToId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      ],
      [
        "a reply-to id separated by colons",
        { emailReplyToId: "9a8b7c6d:5e4f:4a3b:9c2d:1e0f9a8b7c6d" },
        '"emailReplyToId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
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
        'Invalid WorkflowComms "DRAFT_AGREEMENT_READY": "notifyTemplateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx, "sbi" is required',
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

    it.each([
      [
        "a template id separated by colons",
        { notifyTemplateId: "5f2b8c4e:9d1a:4c3b:8e7f:1a2b3c4d5e6f" },
      ],
      ["a JSONata expression that does not compile", { crn: "jsonata:(" }],
      ["a recipient that is a path", { recipient: "$.payload.email" }],
      ["an empty path", { crn: "$." }],
      ["a lower case code", { code: "draft-agreement-ready" }],
      ["no name", { name: undefined }],
      [
        "an empty personalisation value",
        { personalisation: { personName: "" } },
      ],
    ])(
      "loads stored comms with %s, which publishing would now reject",
      (_, overrides) => {
        expect(new WorkflowComms(definition(overrides))).toMatchObject(
          overrides,
        );
      },
    );
  });

  describe("displayName", () => {
    it("is the comms name", () => {
      expect(WorkflowComms.createMock().displayName).toBe(
        "Agreement offer email",
      );
    });

    it("is the code when a stored workflow gives the comms no name", () => {
      expect(WorkflowComms.createMock({ name: undefined }).displayName).toBe(
        "AGREEMENT_OFFERED",
      );
    });
  });

  describe("resolvePersonalisation", () => {
    const kase = {
      caseRef: "CASE-REF-001",
      workflowCode: "pigs-might-fly",
      payload: { answers: { blank: "", empty: null } },
    };

    const resolve = (personalisation) =>
      WorkflowComms.createMock({ personalisation }).resolvePersonalisation(
        kase,
      );

    it("reads paths and expressions from the case and keeps text and placeholders as they are", async () => {
      expect(
        await resolve({
          personName: "",
          caseReference: "$.caseRef",
          greeting: "Case $.caseRef received",
          grantType: "Pigs Might Fly",
          schemeCode: "jsonata:$uppercase(workflowCode)",
          optional: 'jsonata:payload.answers.name ? payload.answers.name : ""',
        }),
      ).toEqual({
        templateData: {
          personName: "",
          caseReference: "CASE-REF-001",
          greeting: "Case CASE-REF-001 received",
          grantType: "Pigs Might Fly",
          schemeCode: "PIGS-MIGHT-FLY",
          optional: "",
        },
        unresolved: [],
      });
    });

    it("lists each value the case doesn't have, with its path", async () => {
      expect(
        await resolve({
          caseReference: "$.caseRef",
          businessName: "$.payload.answers.name",
          blank: "$.payload.answers.blank",
          empty: "$.payload.answers.empty",
          scheme: "jsonata:payload.answers.scheme",
          greeting: "Dear $.payload.answers.name",
        }),
      ).toEqual({
        templateData: { caseReference: "CASE-REF-001" },
        unresolved: [
          { key: "businessName", path: "$.payload.answers.name" },
          { key: "blank", path: "$.payload.answers.blank" },
          { key: "empty", path: "$.payload.answers.empty" },
          { key: "scheme", path: "jsonata:payload.answers.scheme" },
          { key: "greeting", path: "Dear $.payload.answers.name" },
        ],
      });
    });

    it.each([
      ["a row path", "@.name"],
      ["a malformed filter", "$.payload[?(@.x==)]"],
    ])("lists %s that can't be read, with its error", async (_, path) => {
      const { templateData, unresolved } = await resolve({
        caseReference: "$.caseRef",
        broken: path,
      });

      expect(templateData).toEqual({ caseReference: "CASE-REF-001" });
      expect(unresolved).toEqual([
        { key: "broken", path, error: expect.any(Error) },
      ]);
    });

    it("gives no template data when there is no personalisation", async () => {
      expect(await resolve(undefined)).toEqual({
        templateData: {},
        unresolved: [],
      });
    });
  });
});
