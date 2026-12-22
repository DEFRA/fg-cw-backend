import Joi from "joi";

// Room for a compound key whose values are each URI-encoded.
const MAX_GROUP_KEY_LENGTH = 500;

export const dedupeGroupParamsSchema = Joi.object({
  caseType: Joi.string().trim().max(100).required(),
  pageId: Joi.string().trim().max(100).required(),
  groupKey: Joi.string().max(MAX_GROUP_KEY_LENGTH).required(),
});
