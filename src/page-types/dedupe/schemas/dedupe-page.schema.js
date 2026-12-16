import Joi from "joi";
import { DEDUPE_PAGE_TYPE } from "../models/dedupe-page.js";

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
    excludeStatuses: Joi.array().items(Joi.string()).unique(),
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
  sort: Joi.array().items(
    Joi.object({
      value: Joi.string().required(),
      order: Joi.string().valid("ascending", "descending").required(),
    }),
  ),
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
