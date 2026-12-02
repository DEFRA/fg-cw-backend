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
  it("compiles the grant configuration into narrow source paths", () => {
    const definition = CleanTheListDefinition.compile(fixture);

    expect(definition.keys).toEqual([
      { name: "sbi", label: "SBI", path: "payload.identifiers.sbi" },
    ]);
    expect(definition.sources.map(({ path }) => path)).toEqual([
      "payload.answers.applicant.business.name",
      "payload.answers.totalGrantValue",
      "payload.answers.project.location.easting",
      "payload.answers.project.location.northing",
      "payload.answers.score",
      "payload.answers.project.items.reservoir",
      "payload.answers.project.items.storageTank",
      "payload.answers.project.items.pipework",
      "payload.answers.project.items.waterSource",
    ]);
    expect(definition.summary.sort).toEqual([
      { column: "issue", field: "sbi", direction: 1 },
    ]);
    expect(definition.isClosed("APPLICATION_REJECTED")).toBe(true);
    expect(() => definition.assertFits(workflow)).not.toThrow();
  });

  it.each([
    [
      "an unknown function",
      (c) => (c.summary.columns[0].data.sbi = "function:avg(@.cases)"),
      "unknown or malformed function",
    ],
    [
      "a function on the issue page",
      (c) => (c.issue.columns[0].data.caseRef = "function:count(@.cases)"),
      "functions are only available on the summary",
    ],
    [
      "a case value on the summary",
      (c) => (c.summary.columns[0].data.sbi = "$case.caseRef"),
      "case values are only available on the issue page",
    ],
    [
      "a reference to another column",
      (c) => (c.summary.columns[1].components[0].text = "@.sbi"),
      "unknown reference @.sbi",
    ],
    [
      "an unknown sort value",
      (c) => (c.issue.sort[0].value = "@.date.missing"),
      "unknown value @.date.missing",
    ],
    [
      "an expression in literal text",
      (c) => (c.summary.columns[1].components[0].text = "$issue.status"),
      "unsupported expression",
    ],
  ])("refuses %s", (_name, change, message) => {
    expect(() => CleanTheListDefinition.compile(withChange(change))).toThrow(
      message,
    );
  });

  it("refuses a scope the workflow does not have", () => {
    const definition = CleanTheListDefinition.compile(
      withChange((c) => (c.scope.closedStatuses = ["NOT_A_STATUS"])),
    );

    expect(() => definition.assertFits(workflow)).toThrow(
      InvalidDefinitionError,
    );
  });
});
