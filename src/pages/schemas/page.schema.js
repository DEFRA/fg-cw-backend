import Joi from "joi";
import { pageTypes, RESERVED_PAGE_ID } from "../models/page-types.js";

export const pageIdSchema = Joi.string()
  .pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .invalid(RESERVED_PAGE_ID);

// A page is checked against its page type's schema. A pageType with no entry
// in the registry is refused.
export const pageSchema = Joi.alternatives().conditional(".pageType", {
  switch: Object.entries(pageTypes).map(([pageType, { schema }]) => ({
    is: pageType,
    then: schema,
  })),
  otherwise: Joi.object({
    pageType: Joi.string()
      .valid(...Object.keys(pageTypes))
      .required(),
  }).unknown(),
});

// `cases` keeps the case list and case details pages; every other key is a
// page of its own whose key is the page id used in its addresses. Other keys
// are refused rather than stripped, as the workflow keeps the definition as
// written.
export const pagesSchema = Joi.object({
  cases: Joi.any(),
})
  .pattern(pageIdSchema, pageSchema)
  .pattern(Joi.string(), Joi.any().forbidden());
