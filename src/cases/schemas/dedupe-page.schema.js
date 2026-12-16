import Joi from "joi";

export const DEDUPE_PAGE_TYPE = "dedupe";

export const RESERVED_PAGE_ID = "cases";

export const pageIdSchema = Joi.string()
  .pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .invalid(RESERVED_PAGE_ID);

const dedupeConfigurationSchema = Joi.object({
  content: Joi.object({
    description: Joi.string().required(),
    emptyMessage: Joi.string().required(),
    headings: Joi.object({
      assignee: Joi.string().required(),
    })
      .pattern(Joi.string(), Joi.string())
      .required(),
  }).required(),
  scope: Joi.object({
    phase: Joi.string().required(),
    stage: Joi.string().required(),
    excludeStatuses: Joi.array().items(Joi.string()).unique().default([]),
  }).required(),
  groupBy: Joi.array()
    .items(
      Joi.object({
        label: Joi.string().required(),
        value: Joi.string()
          .pattern(/^\$case\./)
          .required(),
      }),
    )
    .min(1)
    .required(),
  sort: Joi.array()
    .items(
      Joi.object({
        value: Joi.string().required(),
        order: Joi.string().valid("ascending", "descending").required(),
      }),
    )
    .default([]),
  data: Joi.object().pattern(Joi.string(), Joi.object()).min(1).required(),
  columns: Joi.object()
    .pattern(Joi.string(), Joi.array().items(Joi.object()).min(1))
    .min(1)
    .required(),
});

export const dedupePageSchema = Joi.object({
  title: Joi.string().required(),
  pageType: Joi.string().valid(DEDUPE_PAGE_TYPE).required(),
  configuration: dedupeConfigurationSchema.required(),
}).label("DedupePage");

// `cases` keeps the case list and case details pages; every other key is a
// page of its own whose key is the page id used in its addresses. Other keys
// are refused rather than stripped, as the workflow keeps the definition as
// written.
export const pagesSchema = Joi.object({
  cases: Joi.any(),
})
  .pattern(pageIdSchema, dedupePageSchema)
  .pattern(Joi.string(), Joi.any().forbidden());
