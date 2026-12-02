import Joi from "joi";
import { requiredRolesSchema } from "../../cases/schemas/requiredRoles.schema.js";

// Only direct paths into a case may be read. Payload is immutable submitted
// data, so it is the only payload a grouping key or column may depend on.
export const casePath = Joi.string()
  .pattern(/^\$case\.(payload(\.[a-zA-Z][\w]*)+|caseRef|createdAt|status)$/)
  .custom((value, helpers) =>
    /(^|\.)(__proto__|constructor|prototype)(\.|$)/.test(value)
      ? helpers.error("any.invalid")
      : value,
  );

const name = Joi.string()
  .pattern(/^[a-zA-Z]\w*$/)
  .invalid("constructor", "prototype", "__proto__", "href");

const scalar = Joi.alternatives().try(
  Joi.string().allow(""),
  Joi.number(),
  Joi.boolean(),
);

const dataValue = Joi.alternatives().try(
  scalar,
  Joi.object({
    value: Joi.string().required(),
    format: Joi.string().valid("currency", "date", "number").required(),
  }),
);

const text = Joi.string().allow("");

// Components the frontend already renders, plus three the BFF expands:
// issue-status and case-status become `status`, key-value-list drops empty rows.
const component = Joi.object({
  component: Joi.string()
    .valid(
      "url",
      "text",
      "hint",
      "status",
      "issue-status",
      "case-status",
      "key-value-list",
    )
    .required(),
  text: Joi.when("component", {
    is: "key-value-list",
    then: Joi.forbidden(),
    otherwise: text.required(),
  }),
  href: Joi.when("component", {
    is: "url",
    then: Joi.string().valid("@.href").required(),
    otherwise: Joi.forbidden(),
  }),
  classes: Joi.string(),
  colour: Joi.when("component", {
    is: "status",
    then: Joi.string().pattern(/^[a-z-]+$/),
    otherwise: Joi.forbidden(),
  }),
  rows: Joi.when("component", {
    is: "key-value-list",
    then: Joi.array()
      .items(Joi.object({ label: text.required(), text: text.required() }))
      .min(1)
      .required(),
    otherwise: Joi.forbidden(),
  }),
  emptyText: Joi.when("component", {
    is: "key-value-list",
    then: text,
    otherwise: Joi.forbidden(),
  }),
});

const column = Joi.object({
  id: name.required(),
  heading: Joi.string().required(),
  data: Joi.object().pattern(name, dataValue).required(),
  components: Joi.array().items(component).min(1).required(),
});

const sort = Joi.array()
  .items(
    Joi.object({
      value: Joi.string().required(),
      order: Joi.string().valid("ascending", "descending").required(),
    }),
  )
  .min(1)
  .required();

const table = Joi.object({
  columns: Joi.array().items(column).min(1).unique("id").required(),
  sort,
});

export const cleanTheListConfigurationSchema = Joi.object({
  scope: Joi.object({
    phase: Joi.string().required(),
    stage: Joi.string().required(),
    // Applications in these statuses stay in their issue, but no longer count
    // as open: they are left out of the issue's open value.
    closedStatuses: Joi.array().items(Joi.string()).required(),
  }).required(),
  groupBy: Joi.array()
    .items(
      Joi.object({
        name: name.required(),
        label: Joi.string().required(),
        value: casePath.required(),
      }),
    )
    .min(1)
    .unique("name")
    .required(),
  // Shown beside the key wherever one issue is named, such as a business name.
  issueName: Joi.string(),
  summary: table.required(),
  issue: table.required(),
});

export const caseListPagesSchema = Joi.object({
  tabs: Joi.object()
    .pattern(
      /^[a-z][a-z0-9-]*$/,
      Joi.object({
        title: Joi.string().required(),
        // Narrows who sees the page beyond the workflow's own roles.
        requiredRoles: requiredRolesSchema.optional(),
        "page-type": Joi.object({
          type: Joi.string().valid("clean-the-list").required(),
          configuration: cleanTheListConfigurationSchema.required(),
        }).required(),
      }),
    )
    .required(),
});
