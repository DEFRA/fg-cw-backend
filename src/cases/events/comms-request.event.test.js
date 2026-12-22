import { validateCommsRequest } from "@defra/grants-comms-publisher";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../../common/config.js";

import { toCaseLink } from "../../events/case-refs.js";
import { findEventType } from "../../events/event-types.js";
import { WorkflowComms } from "../models/workflow-comms.js";
import {
  CommsRequestEvent,
  InvalidCommsRequestError,
  commsRequest,
  createCommsRequestOutbox,
} from "./comms-request.event.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const comms = (overrides = {}) =>
  new WorkflowComms({
    code: "DRAFT_AGREEMENT_READY",
    notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
    recipient: "both",
    crn: "$.payload.identifiers.crn",
    sbi: "$.payload.identifiers.sbi",
    personalisation: { caseRef: "$.caseRef" },
    emailReplyToId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
    ...overrides,
  });

const inputs = (overrides = {}) => ({
  comms: comms(),
  caseRef: "CASE-REF-001",
  workflowCode: "pigs-might-fly",
  crn: "1100000001",
  sbi: "900000001",
  templateData: { caseRef: "CASE-REF-001", scheme: "Pigs Might Fly" },
  ...overrides,
});

describe("CommsRequestEvent", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sets the fixed values", () => {
    const event = new CommsRequestEvent(inputs());

    expect(event.application).toBe("fg-cw-backend");
    expect(event.version).toBe("0.0.1");
    expect(event.eventData.commsType).toBe("email");
  });

  it("gives each request its own correlation id", () => {
    const first = new CommsRequestEvent(inputs());
    const second = new CommsRequestEvent(inputs());

    expect(first.correlationId).toMatch(UUID);
    expect(second.correlationId).toMatch(UUID);
    expect(first.correlationId).not.toBe(second.correlationId);
  });

  it("is dated with the time it is built, in UTC", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T10:20:30.456Z"));

    expect(new CommsRequestEvent(inputs()).datetime).toBe(
      "2026-12-15T10:20:30.456Z",
    );
  });

  it("takes the template, recipient and reply-to id from the comms", () => {
    const { eventData } = new CommsRequestEvent(inputs());

    expect(eventData).toMatchObject({
      templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
      recipient: "both",
      replyToId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
    });
  });

  it("takes the case, customer and template data from the caller", () => {
    const { eventData } = new CommsRequestEvent(inputs());

    expect(eventData).toMatchObject({
      caseReference: "CASE-REF-001",
      grantType: "pigs-might-fly",
      crn: "1100000001",
      sbi: "900000001",
      templateData: { caseRef: "CASE-REF-001", scheme: "Pigs Might Fly" },
    });
  });

  it("sends a crn and sbi given as numbers as text", () => {
    const { eventData } = new CommsRequestEvent(
      inputs({ crn: 1100000001, sbi: 900000001 }),
    );

    expect(eventData.crn).toBe("1100000001");
    expect(eventData.sbi).toBe("900000001");
  });

  it("leaves the reply-to id out when the comms has none", () => {
    const { eventData } = new CommsRequestEvent(
      inputs({ comms: comms({ emailReplyToId: undefined }) }),
    );

    expect(eventData).not.toHaveProperty("replyToId");
  });

  it("sends empty template data when the caller has none", () => {
    const { eventData } = new CommsRequestEvent(
      inputs({ templateData: undefined }),
    );

    expect(eventData.templateData).toEqual({});
  });

  it("holds only the fields the publisher accepts", () => {
    const event = new CommsRequestEvent(inputs());

    expect(Object.keys(event).toSorted()).toEqual([
      "application",
      "correlationId",
      "datetime",
      "eventData",
      "version",
    ]);
    expect(Object.keys(event.eventData).toSorted()).toEqual([
      "caseReference",
      "commsType",
      "crn",
      "grantType",
      "recipient",
      "replyToId",
      "sbi",
      "templateData",
      "templateId",
    ]);
  });

  it("passes the publisher's validation as it is sent", () => {
    const sent = JSON.parse(JSON.stringify(new CommsRequestEvent(inputs())));

    expect(validateCommsRequest(sent)).toMatchObject({ valid: true });
  });

  it.each([
    [
      "a template id that is not a UUID",
      { comms: comms({ notifyTemplateId: "not-a-uuid" }) },
      '"eventData.templateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
    ],
    [
      "a reply-to id that is not a UUID",
      { comms: comms({ emailReplyToId: "noreply" }) },
      '"eventData.replyToId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
    ],
    [
      // WorkflowComms rejects this itself, so a plain object stands in.
      "an empty reply-to id",
      { comms: { ...comms(), emailReplyToId: "" } },
      '"eventData.replyToId" is not allowed to be empty',
    ],
    [
      "a recipient that is not sbi, crn or both",
      { comms: comms({ recipient: "$.payload.email" }) },
      '"eventData.recipient" must be one of [sbi, crn, both]',
    ],
    [
      "no case reference",
      { caseRef: undefined },
      '"eventData.caseReference" is required',
    ],
    [
      "no workflow code",
      { workflowCode: undefined },
      '"eventData.grantType" is required',
    ],
    ["no crn", { crn: undefined }, '"eventData.crn" is required'],
    ["no sbi", { sbi: undefined }, '"eventData.sbi" is required'],
    [
      "template data that is not an object",
      { templateData: "Pigs Might Fly" },
      '"eventData.templateData" must be of type object',
    ],
  ])("refuses to build a request with %s", (_, overrides, reason) => {
    expect(() => new CommsRequestEvent(inputs(overrides))).toThrow(
      `Invalid comms request "DRAFT_AGREEMENT_READY": ${reason}`,
    );
  });

  it("keeps the reasons apart from the message", () => {
    const build = () => new CommsRequestEvent(inputs({ crn: undefined }));

    expect(build).toThrow(InvalidCommsRequestError);
    expect(build).toThrow(
      expect.objectContaining({ reasons: ['"eventData.crn" is required'] }),
    );
  });

  it("reports every problem at once", () => {
    expect(
      () =>
        new CommsRequestEvent(
          inputs({
            comms: comms({ notifyTemplateId: "not-a-uuid" }),
            sbi: undefined,
          }),
        ),
    ).toThrow(
      'Invalid comms request "DRAFT_AGREEMENT_READY": "eventData.templateId" must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx, "eventData.sbi" is required',
    );
  });
});

describe("createCommsRequestOutbox", () => {
  it("sends the request to the comms request topic", () => {
    const event = new CommsRequestEvent(inputs());

    const outbox = createCommsRequestOutbox(event);

    expect(outbox.event).toBe(event);
    expect(outbox.target).toBe(config.get("aws.sns.commsRequestTopicArn"));
  });

  it("orders it with the case's other events", () => {
    const outbox = createCommsRequestOutbox(new CommsRequestEvent(inputs()));

    expect(outbox.segregationRef).toBe("CASE-REF-001-pigs-might-fly");
  });

  it("stamps it as a comms request, found by its id and its case", () => {
    const event = new CommsRequestEvent(inputs());

    const outbox = createCommsRequestOutbox(event);

    expect(outbox.eventType).toBe("CommsRequest");
    expect(outbox.refs).toEqual([
      `id:${event.correlationId}`,
      "ref:case-ref-001",
      toCaseLink("pigs-might-fly", "CASE-REF-001"),
    ]);
  });

  it("adds nothing the publisher would reject", () => {
    const outbox = createCommsRequestOutbox(new CommsRequestEvent(inputs()));
    const stored = JSON.parse(JSON.stringify(outbox.toDocument().event));

    expect(stored).not.toHaveProperty("type");
    expect(stored).not.toHaveProperty("messageGroupId");
    expect(stored).not.toHaveProperty("traceparent");
    expect(validateCommsRequest(stored)).toMatchObject({ valid: true });
  });

  it("recognises a stored request as a comms request", () => {
    const stored = JSON.parse(JSON.stringify(new CommsRequestEvent(inputs())));

    expect(findEventType(stored)).toBe(commsRequest);
  });
});
