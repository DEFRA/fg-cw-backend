import Joi from "joi";
import { COMPARISON_TABLE, DEDUPE_PAGE_TYPE } from "../models/dedupe-page.js";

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

const comparisonRowSchema = Joi.object({
  label: Joi.string().required(),
  text: Joi.string().required(),
  format: Joi.string(),
});

const comparisonSectionSchema = Joi.object({
  title: Joi.string().required(),
  rows: Joi.array().items(comparisonRowSchema).min(1).required(),
});

const comparisonTableSchema = Joi.object({
  component: Joi.string().valid(COMPARISON_TABLE).required(),
  caption: Joi.string(),
  columnsRef: Joi.string().required(),
  columnHeading: Joi.string().required(),
  emptyValue: Joi.string(),
  sections: Joi.array().items(comparisonSectionSchema).min(1).required(),
}).unknown();

const compareContentItemSchema = Joi.alternatives().conditional(
  Joi.object({ component: Joi.valid(COMPARISON_TABLE).required() }).unknown(),
  { then: comparisonTableSchema, otherwise: Joi.object() },
);

const compareSchema = Joi.object({
  content: Joi.array().items(compareContentItemSchema).min(1).required(),
});

// The filename goes into a quoted content-disposition header, so it is kept to
// characters that need no escaping there and cannot name a folder.
const csvSchema = Joi.object({
  filename: Joi.string()
    .pattern(/^[\w{}.-]+\.csv$/)
    .required(),
  caseColumnHeading: Joi.string().required(),
  fixedColumns: Joi.array().items(Joi.string()).length(2),
  emptyValue: Joi.string(),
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
  compare: compareSchema,
  csv: csvSchema,
});

export const dedupePageSchema = Joi.object({
  title: Joi.string().required(),
  pageType: Joi.string().valid(DEDUPE_PAGE_TYPE).required(),
  configuration: dedupeConfigurationSchema.required(),
}).label("DedupePage");
