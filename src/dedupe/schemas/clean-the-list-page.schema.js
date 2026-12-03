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

const statusCode = Joi.string().pattern(/^[A-Z][A-Z0-9_]*$/);
const commandName = Joi.string().valid(
  "start",
  "contact",
  "complete",
  "reopen",
);
const pageId = Joi.string().pattern(/^[a-z][a-z0-9-]*$/);

// Which statuses a command accepts and the status it moves the issue to.
const command = {
  allowedStatuses: Joi.array().items(statusCode).unique().required(),
  resultStatus: statusCode.required(),
};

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
  // The journey rules. They are checked as a graph when the workflow is
  // built (IssueJourney), not only for shape.
  journey: Joi.object({
    statuses: Joi.array()
      .items(
        Joi.object({
          code: statusCode.required(),
          text: Joi.string().required(),
          colour: Joi.string().required(),
        }),
      )
      .min(2)
      .unique("code")
      .required(),
    initialStatus: statusCode.required(),
    // The status that means the issue is done: read only until re-opened.
    completedStatus: statusCode.required(),
    // The buttons each status offers, in order. The first is the primary one.
    actions: Joi.object()
      .pattern(
        statusCode,
        Joi.array().items(
          Joi.object({
            text: Joi.string().required(),
            command: commandName.required(),
            variant: Joi.string().valid("secondary"),
          }),
        ),
      )
      .required(),
    commands: Joi.object({
      start: Joi.object(command).required(),
      contact: Joi.object(command).required(),
      complete: Joi.object(command).required(),
      reopen: Joi.object(command).required(),
    }).required(),
  }).required(),
  // The pages, by id. The id is the page's URL segment. Which pages exist,
  // how they nest and where rows link are checked as a tree when the
  // workflow is built (PageTree); code builds every URL.
  pages: Joi.object()
    .pattern(
      pageId,
      Joi.object({
        type: Joi.string()
          .valid("issue-list", "issue", "assign", "command")
          .required(),
        parent: pageId,
        table: table.when("type", {
          is: Joi.valid("issue-list", "issue"),
          then: Joi.required(),
          otherwise: Joi.forbidden(),
        }),
        // Where each row links: another page by id, or a case page by name.
        rowLink: Joi.object({ page: pageId, case: Joi.string() }).xor(
          "page",
          "case",
        ),
        // Where the issues selected on a list go.
        select: Joi.object({
          page: pageId.required(),
          text: Joi.string().required(),
        }),
        // An assign page: who can be assigned issues, the workflow's roles
        // when left out. Separate from the tab's roles, which decide who
        // sees the page.
        requiredRoles: requiredRolesSchema.when("type", {
          is: "assign",
          otherwise: Joi.forbidden(),
        }),
        command: commandName.when("type", {
          is: "command",
          then: Joi.required(),
          otherwise: Joi.forbidden(),
        }),
        // An issue list's page size. The list is paged in this many issues.
        pageSize: Joi.number().integer().min(1).max(500).when("type", {
          is: "issue-list",
          otherwise: Joi.forbidden(),
        }),
        // A command page's heading, read like a cell: `@.title` is the
        // issue. The issue's title when left out.
        title: Joi.string().when("type", {
          is: "command",
          otherwise: Joi.forbidden(),
        }),
        // A command page's caption above its heading, read the same way.
        caption: Joi.string().when("type", {
          is: "command",
          otherwise: Joi.forbidden(),
        }),
        // Words around what the page's type shows (its table, form or
        // actions): platform components, resolved against the page with
        // `@.` as a table cell is against its row.
        content: Joi.array().items(Joi.object()).min(1),
        // The contact page: the case note added to every case on the
        // issue, one line per entry. Lines read the form with `@.crmId` and
        // `@.note`; an empty line is left out.
        caseNote: Joi.array().items(Joi.string()).min(1),
      }),
    )
    .min(1)
    .required(),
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
