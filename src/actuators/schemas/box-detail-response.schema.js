import Joi from "joi";

const isoDate = Joi.string().isoDate();
const isoOrNull = isoDate.allow(null);

const historyEntry = Joi.object({
  kind: Joi.string()
    .required()
    .example("redriven")
    .description("attempt|dead-lettered|redriven|purged|payload-edited"),
  at: isoOrNull.required(),
  name: Joi.string(),
  message: Joi.string().allow(""),
  stack: Joi.string().allow(null),
  by: Joi.string().allow(null),
  reasonCode: Joi.string(),
  note: Joi.string().allow(null),
  // The payload an edit replaced; kept on the first edit and the five newest.
  before: Joi.object().unknown(true),
}).label("EventHistoryEntry");

const detailCommon = {
  _id: Joi.string().required(),
  status: Joi.string()
    .required()
    .example("DEAD_LETTER")
    .description(
      "PUBLISHED|PROCESSING|FAILED|RESUBMITTED|COMPLETED|DEAD_LETTER|PURGED",
    ),
  completionAttempts: Joi.number().integer().min(0).required(),
  maxAttempts: Joi.number().integer().required(),
  event: Joi.object().unknown(true).required(),
  eventType: Joi.string().required(),
  publicationDate: isoDate.required(),
  completionDate: isoOrNull.required(),
  expireAt: isoOrNull.required(),
  // What the deletion date would be if this event were purged now.
  purgeDeletionDate: isoOrNull.required(),
  // The editor posts this back, so a stale save is refused. Its presence is
  // what tells the admin this service can edit a payload.
  payloadRevision: Joi.number().integer().min(0).required(),
  // False when saving through the editor would turn a stored BSON value (a
  // date, an ObjectId, a long) into its JSON form.
  payloadIsPlainJson: Joi.boolean().required(),
  // Oldest first; empty when nothing has happened to the event.
  history: Joi.array().items(historyEntry).required(),
  // The case the event names, and whether it exists; null when it names none.
  case: Joi.object({
    workflowCode: Joi.string().required(),
    caseRef: Joi.string().required(),
    exists: Joi.boolean().required(),
  })
    .allow(null)
    .required()
    .label("EventDetailCase"),
};

export const inboxDetailResponseSchema = Joi.object({
  ...detailCommon,
  messageId: Joi.string().allow(null).required(),
  traceparent: Joi.string().allow(null).required(),
}).label("InboxEventDetail");

export const outboxDetailResponseSchema =
  Joi.object(detailCommon).label("OutboxEventDetail");
