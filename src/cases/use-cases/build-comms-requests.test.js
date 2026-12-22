import { describe, expect, it } from "vitest";
import { CommsRequestEvent } from "../events/comms-request.event.js";
import { Case } from "../models/case.js";
import { WorkflowComms } from "../models/workflow-comms.js";
import { Workflow } from "../models/workflow.js";
import { buildCommsRequests } from "./build-comms-requests.js";

const comms = (code, overrides = {}) =>
  new WorkflowComms({
    code,
    name: `${code} email`,
    notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
    recipient: "both",
    crn: "$.payload.identifiers.crn",
    sbi: "$.payload.identifiers.sbi",
    ...overrides,
  });

const workflowWith = (...entries) => {
  const workflow = Workflow.createMock();
  workflow.comms = entries;
  return workflow;
};

const caseWith = (identifiers) =>
  Case.createMock({
    caseRef: "CASE-REF-001",
    workflowCode: "pigs-might-fly",
    payload: { identifiers },
  });

const identifiers = { crn: "1100000001", sbi: "900000001" };

describe("buildCommsRequests", () => {
  it("builds nothing when the transition sends no comms", async () => {
    const requests = await buildCommsRequests({
      workflow: workflowWith(comms("AGREEMENT_OFFERED")),
      kase: caseWith(identifiers),
      sendComms: undefined,
    });

    expect(requests).toEqual([]);
  });

  it("builds a request from the comms and the case's CRN and SBI", async () => {
    const workflow = workflowWith(comms("AGREEMENT_OFFERED"));

    const [built] = await buildCommsRequests({
      workflow,
      kase: caseWith(identifiers),
      sendComms: ["AGREEMENT_OFFERED"],
    });
    const { request } = built;

    expect(built.comms).toBe(workflow.findComms("AGREEMENT_OFFERED"));
    expect(request).toBeInstanceOf(CommsRequestEvent);
    expect(request.eventData).toMatchObject({
      caseReference: "CASE-REF-001",
      grantType: "pigs-might-fly",
      crn: "1100000001",
      sbi: "900000001",
      recipient: "both",
      templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
    });
  });

  it("builds one request for each comms, in order", async () => {
    const requests = await buildCommsRequests({
      workflow: workflowWith(
        comms("AGREEMENT_OFFERED"),
        comms("CASEWORKER_NOTIFIED", {
          notifyTemplateId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
        }),
      ),
      kase: caseWith(identifiers),
      sendComms: ["CASEWORKER_NOTIFIED", "AGREEMENT_OFFERED"],
    });

    expect(requests.map(({ request }) => request.eventData.templateId)).toEqual(
      [
        "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
        "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
      ],
    );
    expect(
      new Set(requests.map(({ request }) => request.correlationId)).size,
    ).toBe(2);
  });

  it("sends no template data when the comms has no personalisation", async () => {
    const [{ request }] = await buildCommsRequests({
      workflow: workflowWith(comms("AGREEMENT_OFFERED")),
      kase: caseWith(identifiers),
      sendComms: ["AGREEMENT_OFFERED"],
    });

    expect(request.eventData.templateData).toEqual({});
  });

  it("sends the personalisation as template data, reading paths from the case", async () => {
    const [{ request }] = await buildCommsRequests({
      workflow: workflowWith(
        comms("AGREEMENT_OFFERED", {
          personalisation: {
            personName: "",
            caseReference: "$.caseRef",
            grantType: "Pigs Might Fly",
            schemeCode: "jsonata:$uppercase($.workflowCode)",
          },
        }),
      ),
      kase: caseWith(identifiers),
      sendComms: ["AGREEMENT_OFFERED"],
    });

    expect(request.eventData.templateData).toEqual({
      personName: "",
      caseReference: "CASE-REF-001",
      grantType: "Pigs Might Fly",
      schemeCode: "PIGS-MIGHT-FLY",
    });
  });

  it("reads the CRN and SBI with a JSONata expression", async () => {
    const [{ request }] = await buildCommsRequests({
      workflow: workflowWith(
        comms("AGREEMENT_OFFERED", {
          crn: "jsonata:$.payload.identifiers.crn",
          sbi: "jsonata:$.payload.identifiers.sbi",
        }),
      ),
      kase: caseWith(identifiers),
      sendComms: ["AGREEMENT_OFFERED"],
    });

    expect(request.eventData).toMatchObject({
      crn: "1100000001",
      sbi: "900000001",
    });
  });

  it.each([
    ["CRN", { sbi: "900000001" }, '"eventData.crn" is not allowed to be empty'],
    [
      "SBI",
      { crn: "1100000001" },
      '"eventData.sbi" is not allowed to be empty',
    ],
  ])(
    "rejects a case with no %s as a 422 naming the comms",
    async (_, caseIdentifiers, reason) => {
      await expect(
        buildCommsRequests({
          workflow: workflowWith(comms("AGREEMENT_OFFERED")),
          kase: caseWith(caseIdentifiers),
          sendComms: ["AGREEMENT_OFFERED"],
        }),
      ).rejects.toMatchObject({
        message: `Cannot send "AGREEMENT_OFFERED email": ${reason}`,
        output: { statusCode: 422 },
      });
    },
  );

  it("rejects personalisation the case doesn't have as a 422 naming each value", async () => {
    await expect(
      buildCommsRequests({
        workflow: workflowWith(
          comms("AGREEMENT_OFFERED", {
            personalisation: {
              caseReference: "$.caseRef",
              businessName: "$.payload.answers.business.name",
              scheme: "jsonata:payload.answers.scheme",
            },
          }),
        ),
        kase: caseWith(identifiers),
        sendComms: ["AGREEMENT_OFFERED"],
      }),
    ).rejects.toMatchObject({
      message:
        'Cannot send "AGREEMENT_OFFERED email": "templateData.businessName" could not be found on the case, "templateData.scheme" could not be found on the case',
      output: { statusCode: 422 },
    });
  });

  it("reports missing personalisation alongside a missing CRN", async () => {
    await expect(
      buildCommsRequests({
        workflow: workflowWith(
          comms("AGREEMENT_OFFERED", {
            personalisation: {
              businessName: "$.payload.answers.business.name",
            },
          }),
        ),
        kase: caseWith({ sbi: "900000001" }),
        sendComms: ["AGREEMENT_OFFERED"],
      }),
    ).rejects.toThrow(
      'Cannot send "AGREEMENT_OFFERED email": "eventData.crn" is not allowed to be empty, "templateData.businessName" could not be found on the case',
    );
  });

  it("rejects text whose path finds nothing on the case", async () => {
    await expect(
      buildCommsRequests({
        workflow: workflowWith(
          comms("AGREEMENT_OFFERED", {
            personalisation: { greeting: "Dear $.payload.answers.name" },
          }),
        ),
        kase: caseWith(identifiers),
        sendComms: ["AGREEMENT_OFFERED"],
      }),
    ).rejects.toMatchObject({
      message:
        'Cannot send "AGREEMENT_OFFERED email": "templateData.greeting" could not be found on the case',
      output: { statusCode: 422 },
    });
  });

  it.each([
    ["CRN", { crn: "@.name" }, "eventData.crn"],
    ["SBI", { sbi: "$.payload[?(@.x==)]" }, "eventData.sbi"],
    [
      "personalisation",
      { personalisation: { businessName: "$.payload[?(@.x==)]" } },
      "templateData.businessName",
    ],
  ])(
    "rejects a %s path that can't be read as a 422, not a 500",
    async (_, overrides, field) => {
      await expect(
        buildCommsRequests({
          workflow: workflowWith(comms("AGREEMENT_OFFERED", overrides)),
          kase: caseWith(identifiers),
          sendComms: ["AGREEMENT_OFFERED"],
        }),
      ).rejects.toMatchObject({
        message: `Cannot send "AGREEMENT_OFFERED email": "${field}" could not be read from the case`,
        output: { statusCode: 422 },
      });
    },
  );

  it("sends an empty value an expression gives on purpose", async () => {
    const [{ request }] = await buildCommsRequests({
      workflow: workflowWith(
        comms("AGREEMENT_OFFERED", {
          personalisation: {
            businessName:
              'jsonata:payload.answers.business.name ? payload.answers.business.name : ""',
          },
        }),
      ),
      kase: caseWith(identifiers),
      sendComms: ["AGREEMENT_OFFERED"],
    });

    expect(request.eventData.templateData).toEqual({ businessName: "" });
  });

  it("names the comms by its code when a stored workflow gives it no name", async () => {
    await expect(
      buildCommsRequests({
        workflow: workflowWith(comms("AGREEMENT_OFFERED", { name: undefined })),
        kase: caseWith({ sbi: "900000001" }),
        sendComms: ["AGREEMENT_OFFERED"],
      }),
    ).rejects.toThrow('Cannot send "AGREEMENT_OFFERED": "eventData.crn"');
  });
});
