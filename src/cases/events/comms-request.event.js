import {
  COMMS_TYPE_EMAIL,
  DEFAULT_VERSION,
  validateCommsRequest,
} from "@defra/grants-comms-publisher";
import Joi from "joi";
import { randomUUID } from "node:crypto";
import { config } from "../../common/config.js";
import { getMessageGroupId } from "../../common/get-message-group-id.js";
import { caseRefsOf } from "../../events/case-refs.js";
import { OUTBOX, defineEventType } from "../../events/event-types.js";
import { outboxStamps } from "../../events/stamps.js";
import { Outbox } from "../models/outbox.js";
import { NotifyId } from "../models/workflow-comms.js";

// The publisher's envelope has no `type`, so it is recognised by its shape.
const isCommsRequest = (event) =>
  event?.type === undefined &&
  typeof event?.correlationId === "string" &&
  typeof event?.eventData === "object" &&
  event.eventData !== null;

export const commsRequest = defineEventType({
  name: "CommsRequest",
  recognise: isCommsRequest,
  boxes: [OUTBOX],
  // The envelope's id is its correlationId, and grantType is the workflow code.
  refs: ({ correlationId, eventData }) => [
    ["id", correlationId],
    ...caseRefsOf(eventData?.grantType, eventData?.caseReference),
  ],
});

// Rules of ours on top of the publisher's schema: it takes any id of up to 50
// characters, and treats the case reference as optional.
const ownSchema = Joi.object({
  eventData: Joi.object({
    caseReference: Joi.string().required(),
    templateId: NotifyId.required(),
    replyToId: NotifyId.optional(),
  }).unknown(),
}).unknown();

// Thrown when a request breaks the publisher's rules or ours. It keeps the
// reasons apart from the message, so a caller can word its own.
export class InvalidCommsRequestError extends Error {
  constructor(commsCode, reasons) {
    super(`Invalid comms request "${commsCode}": ${reasons.join(", ")}`);
    this.name = "InvalidCommsRequestError";
    this.reasons = reasons;
  }
}

const validate = (request, comms) => {
  const ours = ownSchema.validate(request, { abortEarly: false });
  const publishers = validateCommsRequest(request);

  const errors = [
    ...new Set([
      ...(ours.error?.details.map((detail) => detail.message) ?? []),
      ...(publishers.errors ?? []),
    ]),
  ];

  if (errors.length > 0) {
    throw new InvalidCommsRequestError(comms?.code, errors);
  }

  return publishers.value;
};

// A request to the grants comms orchestrator to send one customer email. It is
// built from the workflow's comms definition and the values the caller has
// resolved from the case. Its correlationId is made once, so an outbox retry
// sends the same request.
export class CommsRequestEvent {
  constructor({ comms, caseRef, workflowCode, crn, sbi, templateData = {} }) {
    const request = {
      correlationId: randomUUID(),
      datetime: new Date().toISOString(),
      // The package's default, the version publishCommsRequest would send.
      version: DEFAULT_VERSION,
      application: config.get("serviceName"),
      eventData: {
        caseReference: caseRef,
        sbi,
        crn,
        // The grant's code, which tells the orchestrator which grant the
        // request is for. A name the customer reads, such as "Pigs Might Fly",
        // goes in templateData instead, from the comms personalisation.
        grantType: workflowCode,
        commsType: COMMS_TYPE_EMAIL,
        recipient: comms?.recipient,
        // Left out only when not set, so the orchestrator uses its default
        // reply-to. Any value that is set, even an empty one, is validated.
        ...(comms?.emailReplyToId !== undefined && {
          replyToId: comms.emailReplyToId,
        }),
        templateId: comms?.notifyTemplateId,
        templateData,
      },
    };

    const { eventData } = validate(request, comms);

    this.correlationId = request.correlationId;
    this.datetime = request.datetime;
    this.version = request.version;
    this.application = request.application;
    this.eventData = {
      caseReference: eventData.caseReference,
      sbi: eventData.sbi,
      crn: eventData.crn,
      grantType: eventData.grantType,
      commsType: eventData.commsType,
      recipient: eventData.recipient,
      ...(eventData.replyToId !== undefined && {
        replyToId: eventData.replyToId,
      }),
      templateId: eventData.templateId,
      templateData: { ...eventData.templateData },
    };
  }
}

// The envelope has no `data`, so Outbox.getSegregationRef cannot read it: the
// case's own reference and workflow give the same ref its other events use.
// The topic is a standard one, since the envelope cannot carry a messageGroupId.
export const createCommsRequestOutbox = (event) => {
  const segregationRef = getMessageGroupId(null, {
    caseRef: event.eventData.caseReference,
    workflowCode: event.eventData.grantType,
  });

  return new Outbox({
    event,
    target: config.get("aws.sns.commsRequestTopicArn"),
    segregationRef,
    ...outboxStamps(event, { segregationRef }),
  });
};
