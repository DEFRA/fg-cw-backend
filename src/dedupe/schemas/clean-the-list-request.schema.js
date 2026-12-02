import Joi from "joi";

const code = Joi.string()
  .pattern(/^[\w-]+$/)
  .max(100)
  .required();

export const pageParams = Joi.object({ caseType: code, pageKey: code });

export const issueParams = pageParams.keys({
  issueKey: Joi.string()
    .pattern(/^[\w-]+$/)
    .max(2048)
    .required(),
});

export const issueFormParams = issueParams.keys({
  action: Joi.string().valid("contact", "complete").required(),
});

export const issueActionParams = issueParams.keys({
  action: Joi.string()
    .valid("start", "contact", "complete", "reopen")
    .required(),
});

export const issueActionPayload = Joi.object({
  version: Joi.number().integer().min(0).required(),
  crmId: Joi.string().allow("").max(200),
  note: Joi.string().allow("").max(5000),
});

const issueTokens = Joi.array()
  .items(
    Joi.string()
      .pattern(/^[\w-]+$/)
      .max(2048),
  )
  .single()
  .max(200)
  .default([]);

export const assignQuery = Joi.object({ issue: issueTokens });

export const assignPayload = Joi.object({
  issues: issueTokens,
  assigneeId: Joi.string().allow("").required(),
});
