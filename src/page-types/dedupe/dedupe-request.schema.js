import Joi from "joi";

const issueTokens = Joi.array()
  .items(
    Joi.string()
      .pattern(/^[\w-]+$/)
      .max(2048),
  )
  .single()
  .max(200)
  .default([]);

// `page` pages the issue list; `issue` names the issues selected for the
// assign page.
export const dedupeQuery = Joi.object({
  issue: issueTokens,
  page: Joi.number().integer().min(1).max(100000),
});

// Every form a dedupe page can post. Which fields a page uses is decided by
// which page it is; the use case checks what it needs.
export const dedupePayload = Joi.object({
  version: Joi.number().integer().min(0),
  command: Joi.string().valid("start", "contact", "complete", "reopen"),
  crmId: Joi.string().allow("").max(200),
  note: Joi.string().allow("").max(5000),
  issue: issueTokens,
  assignee: Joi.string().allow(""),
});
