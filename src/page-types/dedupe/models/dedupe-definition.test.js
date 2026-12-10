import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DedupeDefinition } from "./dedupe-definition.js";
import { InvalidDefinitionError } from "./dedupe-errors.js";

const page = JSON.parse(
  readFileSync(
    new URL("../../../../test/fixtures/dedupe-page.json", import.meta.url),
  ),
);
const fixture = page["page-type"].configuration;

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

describe("DedupeDefinition", () => {
  it("compiles the epic's page and reads only the payload it needs", () => {
    const definition = DedupeDefinition.compilePage(page);

    expect(definition.keys).toEqual([
      { name: "sbi", label: "SBI", path: "payload.identifiers.sbi" },
    ]);
    expect([...definition.payloadPaths].sort()).toEqual([
      "payload.answers.applicant.business.name",
      "payload.answers.grantAmount",
      "payload.answers.items",
      "payload.answers.projectLocation.easting",
      "payload.answers.projectLocation.northing",
      "payload.answers.score",
      "payload.identifiers.sbi",
      "payload.submittedAt",
    ]);
    expect(definition.list.sort).toEqual([
      { column: "details", field: "sbi", direction: -1 },
    ]);
    expect(definition.group.sort).toEqual([
      { column: "date", field: "submitted", direction: 1 },
    ]);
    expect(definition.assignRoles).toEqual({
      allOf: [],
      anyOf: ["ROLE_WATER_MANAGEMENT_LEAD"],
    });
    expect(definition.csv.filename).toBe("compare-sbi-{groupKey}.csv");
    expect(() => definition.assertFits(workflow)).not.toThrow();
  });

  it("compiles nested function calls", () => {
    const definition = DedupeDefinition.compile(fixture);

    expect(definition.list.data.details.totalValue).toEqual({
      kind: "call",
      name: "formatCurrency",
      args: [
        {
          kind: "call",
          name: "sum",
          args: [
            { kind: "collection", name: "cases" },
            { kind: "member", parts: ["payload", "answers", "grantAmount"] },
          ],
        },
      ],
    });
  });

  it("shows a status with the configured maps", () => {
    const definition = DedupeDefinition.compile(fixture);

    expect(definition.statusTag("IN_PROGRESS")).toMatchObject({
      component: "status",
      text: "IN_PROGRESS",
      labelsMap: { IN_PROGRESS: "In progress" },
      classesMap: { IN_PROGRESS: "govuk-tag--turquoise" },
    });
    expect(definition.statusLabel("RESOLVED")).toBe("Resolved");
  });

  it.each([
    [
      "an unknown function",
      (c) => (c.data.details.sbi = "function:avg(@.cases)"),
      "unknown function avg",
    ],
    [
      "a function with the wrong number of arguments",
      (c) => (c.data.details.applicationsCount = "function:count()"),
      "count takes 1 argument(s), not 0",
    ],
    [
      "an unquoted member path",
      (c) =>
        (c.data.details.businessName =
          "function:first(@.cases, $case.payload.answers.name)"),
      "expected a quoted path",
    ],
    [
      "a collection the list does not have",
      (c) => (c.data.details.applicationsCount = "function:count(@.others)"),
      "unknown collection @.others",
    ],
    [
      "a collection on the group page",
      (c) => (c.group.data.score.value = "function:count(@.cases)"),
      "unknown collection @.cases",
    ],
    [
      "a case value read directly on the list",
      (c) => (c.data.details.sbi = "$case.caseRef"),
      "$case. is read inside a function here",
    ],
    [
      "a key the groupBy does not make",
      (c) => (c.data.details.sbi = "@.key.crn"),
      "unknown value @.key.crn",
    ],
    [
      "an unknown group value",
      (c) => (c.data.assignee.name = "$group.assignee.email"),
      "unknown group value $group.assignee.email",
    ],
    [
      "a case value that is not a case path",
      (c) => (c.group.data.score.value = "$case.version"),
      "unknown case value $case.version",
    ],
    [
      "an unsafe path",
      (c) => (c.group.data.score.value = "$case.payload.__proto__"),
      "invalid path",
    ],
    [
      "an expression inside other text",
      (c) => (c.data.details.sbi = "SBI @.key.sbi"),
      "a value is one whole expression",
    ],
    [
      "a column with no data",
      (c) => (c.columns.extra = [{ component: "text", text: "x" }]),
      "configuration.columns.extra: has no matching configuration.data.extra",
    ],
    [
      "a column with no heading",
      (c) => delete c.content.headings.assignee,
      "configuration.columns.assignee: has no heading",
    ],
    [
      "a group column with no data",
      (c) => delete c.group.data.score,
      "group.columns.score: has no matching group.data.score",
    ],
    [
      "a group column with no heading",
      (c) => delete c.group.headings.items,
      "group.columns.items: has no heading",
    ],
    [
      "a column reading another column's data",
      (c) => (c.columns.assignee[0].text = "@.sbi"),
      "unknown field @.sbi",
    ],
    [
      "a column reading the case directly",
      (c) => (c.group.columns.score[0].text = "$case.payload.answers.score"),
      "a column reads its data with @. only",
    ],
    [
      "an unknown format",
      (c) => (c.group.columns.grant[0].format = "pounds"),
      "unknown format pounds",
    ],
    [
      "an unknown component",
      (c) => (c.group.columns.caseRef[0].component = "case-status"),
      "unknown component case-status",
    ],
    [
      "raw html in a column",
      (c) => (c.columns.assignee[0].html = "<b>x</b>"),
      "html: is not available here",
    ],
    [
      "a repeat over more than a reference",
      (c) => (c.group.columns.items[0].itemsRef = "@.list items"),
      "must be one @. reference",
    ],
    [
      "a status label missing for a status",
      (c) => delete c.columns.status[0].labelsMap.RESOLVED,
      "labelsMap: missing RESOLVED",
    ],
    [
      "a status class for a status the process does not have",
      (c) => (c.columns.status[0].classesMap.COMPLETED = "govuk-tag--green"),
      "classesMap: COMPLETED is not a status",
    ],
    [
      "an unknown group value",
      (c) => (c.data.contacted.date = "$group.lastContact.when"),
      "unknown group value $group.lastContact.when",
    ],
    [
      "unquoted text for when",
      (c) => (c.data.contacted.tick = "function:when($group.contacted, @.x)"),
      "expected quoted text",
    ],
    [
      "an expression in when's text",
      (c) =>
        (c.data.contacted.tick = "function:when($group.contacted, '@.date')"),
      "quoted text is literal",
    ],
    [
      "isNew on the list",
      (c) => (c.data.status.newApplications = "@.isNew"),
      "unknown value @.isNew",
    ],
    [
      "a contact value the contacts table does not have",
      (c) => (c.group.contacts.data.by.name = "@.byId"),
      "group.contacts.data.by.name: unknown value @.byId",
    ],
    [
      "a contacts column without a heading",
      (c) => delete c.group.contacts.headings.crmId,
      "group.contacts.columns.crmId: has no heading",
    ],
    [
      "an unknown sort value",
      (c) => (c.sort[0].value = "@.details.missing"),
      "configuration.sort[0].value: @.details.missing is not one of",
    ],
    [
      "an unknown group sort value",
      (c) => (c.group.sort[0].value = "@.date"),
      "group.sort[0].value: @.date is not one of",
    ],
    [
      "two group keys ending in the same name",
      (c) =>
        c.groupBy.push({
          label: "Other SBI",
          value: "$case.payload.answers.other.sbi",
        }),
      'two keys end in "sbi"',
    ],
    [
      "a groupBy that is not a payload path",
      (c) => (c.groupBy[0].value = "$case.caseRef"),
      "groupBy.0.value",
    ],
    [
      "a csv block without compare",
      (c) => delete c.compare,
      "csv: needs a compare block",
    ],
    [
      "a csv block without a filename",
      (c) => delete c.csv.filename,
      '"csv.filename" is required',
    ],
    [
      "a comparison-table with no sections",
      (c) => (c.compare.content[3].sections = []),
      "sections",
    ],
    [
      "a comparison row without a label",
      (c) => delete c.compare.content[3].sections[0].rows[0].label,
      "label",
    ],
    [
      "a comparison row reading something other than the case",
      (c) => (c.compare.content[3].sections[0].rows[0].text = "$.cases"),
      "must read the case with @.",
    ],
    [
      "a compare component the page does not render",
      (c) => c.compare.content.push({ component: "script" }),
      "unknown component script",
    ],
    [
      "a missing heading set",
      (c) => delete c.content.headings,
      '"content.headings" is required',
    ],
    [
      "the journey in configuration",
      (c) => (c.journey = { statuses: [] }),
      '"journey" is not allowed',
    ],
  ])("refuses %s", (_name, change, message) => {
    expect(() => DedupeDefinition.compile(withChange(change))).toThrow(message);
  });

  it("refuses a page type other than dedupe", () => {
    const other = structuredClone(page);
    other["page-type"].type = "clean-the-list";

    expect(() => DedupeDefinition.compilePage(other)).toThrow(
      '"page-type.type" must be [dedupe]',
    );
  });

  it.each([
    [
      "an excluded status the stage does not have",
      (c) => (c.scope.excludeStatuses = ["NOT_A_STATUS"]),
      "NOT_A_STATUS not in the stage",
    ],
    [
      "a phase the workflow does not have",
      (c) => (c.scope.phase = "POST_AWARD"),
      "POST_AWARD is not a phase",
    ],
    [
      "a stage the phase does not have",
      (c) => (c.scope.stage = "REVIEW_OFFER"),
      "REVIEW_OFFER is not a stage of PRE_AWARD",
    ],
  ])("refuses a scope with %s", (_name, change, message) => {
    const definition = DedupeDefinition.compile(withChange(change));

    expect(() => definition.assertFits(workflow)).toThrow(
      InvalidDefinitionError,
    );
    expect(() => definition.assertFits(workflow)).toThrow(message);
  });
});
