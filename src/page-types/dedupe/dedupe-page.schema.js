import Joi from "joi";
import { requiredRolesSchema } from "../../cases/schemas/requiredRoles.schema.js";
import { DEDUPE_PAGE_TYPE } from "./models/dedupe-pages.js";

// The shape of a `dedupe` page in a Workflow Definition, as the FGP-1439
// epic sets it out: `pages.<pageId>` with a `title` and a nested
// `page-type`. Config sets each page's words, data and columns only. The
// process (statuses, actions, the pages below the list and the links
// between them) is code. Rules that compare one part of the configuration
// with another are checked by DedupeDefinition.

const unsafe = /(^|\.)(__proto__|constructor|prototype)(\.|$)/;
const notUnsafe = (value, helpers) =>
  unsafe.test(value) ? helpers.error("any.invalid") : value;

// A grouping key is a direct path into a case's submitted payload, which is
// immutable, so an application never moves between groups.
export const groupByPath = Joi.string()
  .pattern(/^\$case\.payload(\.[a-zA-Z]\w*)+$/)
  .custom(notUnsafe);

const key = Joi.string()
  .pattern(/^[a-zA-Z]\w*$/)
  .invalid("__proto__", "constructor", "prototype");

const scalar = Joi.alternatives().try(
  Joi.string().allow(""),
  Joi.number(),
  Joi.boolean(),
);

// `data` is one object per column, each a set of named values. A value is a
// `$case.`, `$group.` or `@.` path, a `function:` call or a literal; the
// expressions are checked when the definition is compiled.
const data = Joi.object().pattern(
  key,
  Joi.object().pattern(key, scalar).min(1),
);

// `columns` is one list of components per column, read against that
// column's data with `@.`.
const columns = Joi.object().pattern(
  key,
  Joi.array().items(Joi.object()).min(1),
);

const sort = Joi.array().items(
  Joi.object({
    value: Joi.string().required(),
    order: Joi.string().valid("ascending", "descending").required(),
  }),
);

const headings = Joi.object().pattern(key, Joi.string());

const comparisonTable = Joi.object({
  component: Joi.string().valid("comparison-table").required(),
  caption: Joi.string(),
  columnsRef: Joi.string().required(),
  columnHeading: Joi.string().required(),
  emptyValue: Joi.string().allow(""),
  sections: Joi.array()
    .items(
      Joi.object({
        title: Joi.string().required(),
        rows: Joi.array()
          .items(
            Joi.object({
              label: Joi.string().required(),
              text: Joi.string().required(),
              format: Joi.string(),
            }),
          )
          .min(1)
          .required(),
      }),
    )
    .min(1)
    .required(),
});

const contentComponent = Joi.alternatives().conditional(".component", {
  is: "comparison-table",
  then: comparisonTable,
  otherwise: Joi.object({ component: Joi.string().required() }).unknown(),
});

export const dedupeConfigurationSchema = Joi.object({
  // The list page's words.
  content: Joi.object({
    description: Joi.string(),
    emptyMessage: Joi.string(),
    showBadge: Joi.boolean(),
    badgeLabel: Joi.string(),
    // Reads `@.total`, `@.open` and `@.resolved` (or `@.completed`).
    progressText: Joi.string(),
    assignButtonText: Joi.string(),
    // One heading per column, plus `select` for the Reassign column.
    headings: headings.required(),
  }).required(),
  // Who can assign groups and be assigned them. Anyone who can see the
  // page when left out.
  assign: Joi.object({ requiredRoles: requiredRolesSchema.required() }),
  scope: Joi.object({
    phase: Joi.string().required(),
    stage: Joi.string().required(),
    // Applications in these statuses (withdrawn, rejected) are not part of
    // any group and do not count towards the minimum of two.
    excludeStatuses: Joi.array().items(Joi.string()).required(),
  }).required(),
  groupBy: Joi.array()
    .items(
      Joi.object({
        label: Joi.string().required(),
        value: groupByPath.required(),
      }),
    )
    .min(1)
    .required(),
  sort: sort.min(1).required(),
  data: data.min(1).required(),
  columns: columns.min(1).required(),
  // The group page: one row per application.
  group: Joi.object({
    headings: headings.required(),
    sort: sort.min(1).required(),
    data: data.min(1).required(),
    columns: columns.min(1).required(),
    // The customer contacts recorded on the issue: one row per contact,
    // reading `@.at`, `@.by`, `@.crmId` and `@.note`.
    contacts: Joi.object({
      heading: Joi.string().required(),
      emptyMessage: Joi.string().required(),
      headings: headings.required(),
      sort: sort.min(1).required(),
      data: data.min(1).required(),
      columns: columns.min(1).required(),
    }),
  }).required(),
  // The Compare page (FGP-1683): its content, with one comparison-table.
  compare: Joi.object({
    content: Joi.array().items(contentComponent).min(1).required(),
  }),
  // The group's comparison as a CSV file (FGP-1684). Needs `compare`.
  csv: Joi.object({
    filename: Joi.string()
      .pattern(/^[\w{}.-]+\.csv$/)
      .required(),
    fixedColumns: Joi.array().items(Joi.string()).length(2).required(),
    caseColumnHeading: Joi.string().required(),
    emptyValue: Joi.string().allow(""),
  }),
});

// A whole dedupe page, as the definition compiles it. The workflow schema
// checks pages through the page type registry instead.
export const dedupePageSchema = Joi.object({
  title: Joi.string().required(),
  "page-type": Joi.object({
    type: Joi.string().valid(DEDUPE_PAGE_TYPE).required(),
    configuration: dedupeConfigurationSchema.required(),
  }).required(),
});
