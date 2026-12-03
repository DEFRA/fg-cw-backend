import Joi from "joi";

const code = Joi.string()
  .pattern(/^[\w-]+$/)
  .max(100)
  .required();

export const pageParams = Joi.object({ caseType: code, pageKey: code });

// The path below the tab: page ids and an issue token, resolved against the
// configured page tree.
export const pagePathParams = pageParams.keys({
  path: Joi.string()
    .pattern(/^[\w.-]+(\/[\w.-]+)*$/)
    .max(2048)
    .allow(""),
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

// `page` pages the issue list; `issue` names the issues selected for the
// assign page.
export const pageQuery = Joi.object({
  issue: issueTokens,
  page: Joi.number().integer().min(1).max(100000),
});

// Every form a configured page can post. Which fields a page uses is decided
// by its type; the use case checks what it needs.
export const pagePayload = Joi.object({
  version: Joi.number().integer().min(0),
  command: Joi.string().valid("start", "contact", "complete", "reopen"),
  crmId: Joi.string().allow("").max(200),
  note: Joi.string().allow("").max(5000),
  issue: issueTokens,
  assignee: Joi.string().allow(""),
});
