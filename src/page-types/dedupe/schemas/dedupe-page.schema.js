import Joi from "joi";
import { DEDUPE_PAGE_TYPE } from "../models/dedupe-page.js";

const sortSchema = Joi.array().items(
  Joi.object({
    value: Joi.string().required(),
    order: Joi.string().valid("ascending", "descending").required(),
  }),
);

const dataSchema = Joi.object()
  .pattern(Joi.string(), Joi.object())
  .min(1)
  .required();

const columnsSchema = Joi.object()
  .pattern(Joi.string(), Joi.array().items(Joi.object()).min(1))
  .min(1)
  .required();

const groupSchema = Joi.object({
  header: Joi.array().items(Joi.object()).min(1).required(),
  assignedToLabel: Joi.string().required(),
  sort: sortSchema,
  data: dataSchema,
  headings: Joi.object().pattern(Joi.string(), Joi.string()).required(),
  columns: columnsSchema,
});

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
  sort: sortSchema,
  data: dataSchema,
  columns: columnsSchema,
  group: groupSchema.required(),
});

export const dedupePageSchema = Joi.object({
  title: Joi.string().required(),
  pageType: Joi.string().valid(DEDUPE_PAGE_TYPE).required(),
  configuration: dedupeConfigurationSchema.required(),
}).label("DedupePage");
