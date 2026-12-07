import Boom from "@hapi/boom";
import Joi from "joi";
import { config } from "../../common/config.js";
import {
  completedSave,
  DEAD_LETTER,
  failedSave,
} from "../../events/event-history.js";
import { expiryFrom } from "../../events/event-retention.js";
import { isRetryableFailure } from "../../events/retryable.js";

const RETENTION_DAYS = config.get("events.retentionDays");

export class Inbox {
  #save;

  static validationSchema = Joi.object({
    source: Joi.string().required(),
    event: Joi.object().required(),
    segregationRef: Joi.string().required(),
  });

  constructor(props) {
    const { error } = Inbox.validationSchema.validate(props, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      throw Boom.badRequest(
        `Invalid Inbox: ${error.details.map((d) => d.message).join(", ")}`,
      );
    }

    this._id = props._id;
    this.traceparent = props.traceparent;
    this.source = props.source;
    this.type = props.type;
    this.event = props.event;
    this.messageId = props.messageId;
    this.eventTime = props.event.time;
    this.segregationRef = props.segregationRef;
    this.eventType = props.eventType;
    this.refs = props.refs;
  }

  // What the last mark changed, and all a save writes.
  get save() {
    if (!this.#save) {
      throw new Error("Inbox event has no pending save");
    }

    return this.#save;
  }

  markAsComplete() {
    const now = new Date();

    this.#save = completedSave({
      at: now.toISOString(),
      expireAt: expiryFrom(now, RETENTION_DAYS),
    });
  }

  // A failure retrying cannot fix goes straight to DEAD_LETTER, where it keeps
  // its reason and an operator can redrive it; parked in FAILED it could do
  // neither.
  markAsFailed(error) {
    this.#save = failedSave(error, {
      at: new Date().toISOString(),
      dies: !isRetryableFailure(error),
    });
  }

  isDeadLetter() {
    return this.save.state.status === DEAD_LETTER;
  }

  toDocument() {
    return {
      _id: this._id,
      traceparent: this.traceparent,
      publicationDate: new Date().toISOString(),
      source: this.source,
      type: this.type,
      messageId: this.messageId,
      event: this.event,
      lastError: null,
      errorKey: null,
      completionAttempts: 0,
      status: InboxStatus.PUBLISHED,
      completionDate: null,
      expireAt: null,
      claimedBy: null,
      claimExpiresAt: null,
      eventTime: this.eventTime,
      segregationRef: this.segregationRef,
      eventType: this.eventType,
      refs: this.refs,
    };
  }

  static fromDocument(doc) {
    return new Inbox({
      _id: doc._id,
      traceparent: doc.traceparent,
      source: doc.source,
      type: doc.type,
      messageId: doc.messageId,
      event: doc.event,
      segregationRef: doc.segregationRef,
    });
  }

  static createMock(obj) {
    return new Inbox({
      _id: "1234",
      traceparent: "mock-trace-parent",
      source: "CW",
      type: "type",
      messageId: "message-id",
      event: {
        time: new Date().toISOString(),
      },
      segregationRef: "foo",
      ...obj,
    });
  }
}

export const InboxStatus = {
  PROCESSING: "PROCESSING",
  PUBLISHED: "PUBLISHED",
  FAILED: "FAILED",
  RESUBMITTED: "RESUBMITTED",
  DEAD_LETTER: "DEAD_LETTER",
};
