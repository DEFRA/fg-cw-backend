import Joi from "joi";
import { requiredRolesSchema } from "../../cases/schemas/requiredRoles.schema.js";

// A grouping key is a direct path into a case's submitted payload, which is
// immutable, so an application never moves between issues.
export const groupByPath = Joi.string()
  .pattern(/^@\.payload(\.[a-zA-Z]\w*)+$/)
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

// A field reads the row's issue or case: a `@.` path, a `function:` over one
// of its collections, or a literal. `format` is a platform format name.
export const fieldValue = Joi.alternatives().try(
  scalar,
  Joi.object({
    value: Joi.string().required(),
    format: Joi.string().required(),
  }),
);

const sort = Joi.array()
  .items(
    Joi.object({
      field: Joi.string().required(),
      order: Joi.string().valid("ascending", "descending").required(),
    }),
  )
  .min(1)
  .required();

// The platform table component (head and one cell per column), filled from
// `fields` rather than from a `rowsRef`. Cells are checked by the compiler.
const table = Joi.object({
  fields: Joi.object().pattern(name, fieldValue).min(1).required(),
  head: Joi.array().items(Joi.object()).min(1).required(),
  rows: Joi.array().items(Joi.object()).min(1).required(),
  sort,
});

export const cleanTheListConfigurationSchema = Joi.object({
  scope: Joi.object({
    phase: Joi.string().required(),
    stage: Joi.string().required(),
    // Applications in these statuses (withdrawn, rejected) are not part of
    // any issue and do not count towards the minimum of two.
    excludeStatuses: Joi.array().items(Joi.string()).required(),
  }).required(),
  groupBy: Joi.array()
    .items(
      Joi.object({
        name: name.required(),
        label: Joi.string().required(),
        value: groupByPath.required(),
      }),
    )
    .min(1)
    .unique("name")
    .required(),
  // Shown beside the key wherever one issue is named, such as a business name.
  issueName: fieldValue,
  summary: table.required(),
  issue: table.required(),
  assign: Joi.object({
    // Who can be assigned issues; the workflow's roles when left out.
    // Separate from the page's own roles, which decide who sees the page.
    requiredRoles: requiredRolesSchema.optional(),
  }).default({}),
  contact: Joi.object({
    // The case note added to every case on the issue, one line per entry.
    // Lines read the form with `@.crmId` and `@.note`; an empty line is left
    // out, so an optional note adds nothing when it is blank.
    caseNote: Joi.array().items(Joi.string()).min(1).required(),
  }).required(),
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
