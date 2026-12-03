import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CleanTheListDefinition } from "./clean-the-list-definition.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../../test/fixtures/clean-the-list-page.json", import.meta.url),
  ),
)["page-type"].configuration;

const withChange = (change) => {
  const config = structuredClone(fixture);
  change(config);
  return config;
};

const workflow = {
  phases: [
    {
      code: "PRE_AWARD",
      stages: [
        {
          code: "REVIEW_APPLICATION",
          statuses: [
            { code: "APPLICATION_REJECTED" },
            { code: "APPLICATION_WITHDRAWN" },
            { code: "WITHDRAWAL_REQUESTED" },
          ],
        },
      ],
    },
  ],
};

describe("CleanTheListDefinition", () => {
  it("compiles both tables with one shape and reads only what they need", () => {
    const definition = CleanTheListDefinition.compile(fixture);

    expect(definition.keys).toEqual([
      { name: "sbi", label: "SBI", path: "payload.identifiers.sbi" },
    ]);
    expect([...definition.payloadPaths].sort()).toEqual([
      "payload.answers.applicant.business.name",
      "payload.answers.project.items.pipework",
      "payload.answers.project.items.reservoir",
      "payload.answers.project.items.storageTank",
      "payload.answers.project.items.waterSource",
      "payload.answers.project.location.easting",
      "payload.answers.project.location.northing",
      "payload.answers.score",
      "payload.answers.totalGrantValue",
    ]);
    expect(definition.pages.root.table.sort).toEqual([
      { field: "sbi", direction: 1 },
    ]);
    expect(definition.pages.get("issues").table.fields.submitted).toEqual({
      source: { kind: "path", path: "createdAt" },
    });
    expect(() => definition.assertFits(workflow)).not.toThrow();
  });

  it("lets an application's row read its issue, with the same functions", () => {
    const definition = CleanTheListDefinition.compile(
      withChange((c) => {
        c.pages.issues.table.fields.issueStatus = "@.issue.status.text";
        c.pages.issues.table.fields.others = "function:count(@.issue.cases)";
      }),
    );

    expect(definition.pages.get("issues").table.fields.others.source).toEqual({
      kind: "call",
      name: "count",
      collection: "issue.cases",
    });
  });

  it.each([
    [
      "an unknown function",
      (c) => (c.pages.summary.table.fields.sbi = "function:avg(@.cases)"),
      "unknown or malformed function",
    ],
    [
      "a collection the row does not have",
      (c) => (c.pages.issues.table.fields.caseRef = "function:count(@.cases)"),
      "unknown collection @.cases",
    ],
    [
      "an application value on the summary",
      (c) => (c.pages.summary.table.fields.sbi = "@.caseRef"),
      "unknown value @.caseRef",
    ],
    [
      "an unknown issue value on the issue page",
      (c) => (c.pages.issues.table.fields.caseRef = "@.issue.version"),
      "unknown value @.issue.version",
    ],
    [
      "a cell reading an undeclared field",
      (c) => (c.pages.summary.table.rows[1].text = "@.caseRef"),
      "unknown field @.caseRef",
    ],
    [
      "a reference joined to other text",
      (c) => (c.pages.issues.table.rows[2].text = "@.score%"),
      "put spaces around a reference",
    ],
    [
      "a cell reading the case directly",
      (c) => (c.pages.summary.table.rows[1].text = "$.payload.answers.score"),
      "cells can only read the row's fields",
    ],
    [
      "an unknown format",
      (c) => (c.pages.issues.table.rows[3].format = "currency"),
      "unknown format currency",
    ],
    [
      "an unknown component",
      (c) => (c.pages.issues.table.rows[0].component = "case-status"),
      "unknown component case-status",
    ],
    [
      "a component the platform does not have",
      (c) => (c.pages.issues.table.rows[4].component = "key-value-list"),
      "unknown component key-value-list",
    ],
    [
      "a condition that is not one field",
      (c) =>
        (c.pages.issues.table.rows[4].items[0].condition =
          "jsonata:$exists(@.reservoir)"),
      "a condition must be one @. field",
    ],
    [
      "a condition on an undeclared field",
      (c) => (c.pages.issues.table.rows[4].items[0].condition = "@.missing"),
      "unknown field @.missing",
    ],
    [
      "a nested data reference",
      (c) =>
        (c.pages.issues.table.rows[1].rowsRef = "$.payload.answers.parcels[*]"),
      "rowsRef is not available here",
    ],
    [
      "a head that does not match the rows",
      (c) => c.pages.issues.table.head.pop(),
      "head and rows need one entry per column",
    ],
    [
      "a note template with a reference joined to another",
      (c) => (c.pages.contact.caseNote[1] = "CRM ID: @.crmId@.noteSuffix"),
      "put spaces around a reference",
    ],
    [
      "a note template reading something the form does not have",
      (c) => (c.pages.contact.caseNote[1] = "CRM ID: @.caseRef"),
      "unknown field @.caseRef",
    ],
    [
      "page content reading something the page does not have",
      (c) =>
        (c.pages.summary.content[1].text = "@.completed of @.applications"),
      "pages.summary.content[1].text: unknown field @.applications",
    ],
    [
      "page content using a component the frontend does not render",
      (c) => c.pages.complete.content.push({ component: "script" }),
      "unknown component script",
    ],
    [
      "raw html in page content",
      (c) => (c.pages.complete.content[0].html = "<b>Sure?</b>"),
      "raw html is not allowed",
    ],
    [
      "a command page title reading the list",
      (c) => (c.pages.complete.title = "Complete @.total"),
      "pages.complete.title: unknown field @.total",
    ],
    [
      "a title on a page that is not a command",
      (c) => (c.pages.issues.title = "Issue"),
      "not allowed",
    ],
    [
      "an unknown sort field",
      (c) => (c.pages.issues.table.sort[0].field = "missing"),
      "unknown field missing",
    ],
  ])("refuses %s", (_name, change, message) => {
    expect(() => CleanTheListDefinition.compile(withChange(change))).toThrow(
      message,
    );
  });

  it("refuses a scope the workflow does not have", () => {
    const definition = CleanTheListDefinition.compile(
      withChange((c) => (c.scope.excludeStatuses = ["NOT_A_STATUS"])),
    );

    expect(() => definition.assertFits(workflow)).toThrow(
      InvalidDefinitionError,
    );
  });
});
