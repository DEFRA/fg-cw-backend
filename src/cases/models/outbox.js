import Boom from "@hapi/boom";
import Joi from "joi";
import { config } from "../../common/config.js";
import { getMessageGroupId } from "../../common/get-message-group-id.js";
import { completedSave, failedSave } from "../../events/event-history.js";
import { expiryFrom } from "../../events/event-retention.js";

const RETENTION_DAYS = config.get("events.retentionDays");

export const OutboxStatus = {
  PUBLISHED: "PUBLISHED",
  PROCESSING: "PROCESSING",
  FAILED: "FAILED",
  RESUBMITTED: "RESUBMITTED",
  DEAD_LETTER: "DEAD_LETTER",
};

export class Outbox {
  #save;

  static validationSchema = Joi.object({
    target: Joi.string().required(),
    event: Joi.object().required(),
    segregationRef: Joi.string().required(),
  });

  constructor(props) {
    const { error } = Outbox.validationSchema.validate(props, {
      stripUnknown: true,
      abortEarly: false,
    });

    if (error) {
      throw Boom.badRequest(
        `Invalid Outbox: ${error.details.map((d) => d.message).join(", ")}`,
      );
    }

    this._id = props._id;
    this.target = props.target;
    this.event = props.event;
    this.segregationRef = props.segregationRef;
    this.eventType = props.eventType;
    this.refs = props.refs;
  }

  // What the last mark changed, and all a save writes.
  get save() {
    if (!this.#save) {
      throw new Error("Outbox event has no pending save");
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

  markAsFailed(error) {
    this.#save = failedSave(error, {
      at: new Date().toISOString(),
      dies: false,
    });
  }

  toDocument() {
    return {
      _id: this._id,
      publicationDate: new Date(),
      target: this.target,
      event: this.event,
      lastError: null,
      errorKey: null,
      completionAttempts: 0,
      status: OutboxStatus.PUBLISHED,
      completionDate: null,
      expireAt: null,
      claimedBy: null,
      claimExpiresAt: null,
      segregationRef: this.segregationRef,
      eventType: this.eventType,
      refs: this.refs,
    };
  }

  static getSegregationRef(event) {
    const { data } = event;
    return getMessageGroupId(null, data);
  }

  static fromDocument(doc) {
    return new Outbox({
      _id: doc._id,
      target: doc.target,
      event: doc.event,
      segregationRef: doc.segregationRef,
    });
  }

  static createMock(doc) {
    return new Outbox({
      target: "foo:barr",
      event: {
        messageGroupId: "foo-barr",
      },
      segregationRef: "1234",
      ...doc,
    });
  }
}
