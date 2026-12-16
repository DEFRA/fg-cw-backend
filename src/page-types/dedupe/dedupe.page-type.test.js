import { describe, expect, it } from "vitest";
import { Workflow } from "../../cases/models/workflow.js";
import { dedupePageType } from "./dedupe.page-type.js";
import { DedupePage } from "./models/dedupe-page.js";

const status = (code) => ({
  code,
  name: code,
  theme: "INFO",
  description: null,
  interactive: true,
  transitions: [],
});

const dedupePage = (configOverrides = {}) => ({
  title: "Application checks",
  pageType: "dedupe",
  configuration: {
    content: {
      description: "Groups of applications from the same business.",
      emptyMessage: "There are no applications to check.",
      headings: { details: "Business", assignee: "Who" },
    },
    scope: {
      phase: "PRE_AWARD",
      stage: "REVIEW",
      excludeStatuses: ["APPROVED"],
    },
    groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
    sort: [{ value: "@.details.sbi", order: "descending" }],
    data: { details: { sbi: "@.key.sbi" } },
    columns: {
      details: [{ component: "url", href: "@.groupHref", text: "@.sbi" }],
    },
    group: {
      header: [
        { component: "back-link", text: "Back", href: "$.listHref" },
        { component: "heading", text: "Check SBI $.group.key.sbi" },
      ],
      assignedToLabel: "Assigned to",
      data: { caseRef: { text: "@.caseRef", href: "@.caseHref" } },
      headings: { caseRef: "Case ID" },
      columns: {
        caseRef: [{ component: "url", text: "@.text", href: "@.href" }],
      },
    },
    ...configOverrides,
  },
});

const fromDefinition = (page) => () =>
  Workflow.fromDefinition(
    {
      code: "example-grant",
      requiredRoles: { allOf: [], anyOf: [] },
      pages: {
        cases: { details: { tabs: {} } },
        "application-checks": page,
      },
      phases: [
        {
          code: "PRE_AWARD",
          name: "Pre award",
          stages: [
            {
              code: "REVIEW",
              name: "Review",
              description: null,
              taskGroups: [],
              statuses: [status("RECEIVED"), status("APPROVED")],
            },
          ],
        },
        {
          code: "POST_AWARD",
          name: "Post award",
          stages: [
            {
              code: "MONITOR",
              name: "Monitor",
              description: null,
              taskGroups: [],
              statuses: [status("ACTIVE")],
            },
          ],
        },
      ],
    },
    "1.0.0",
  );

describe("dedupePageType", () => {
  it("builds a DedupePage from its definition", () => {
    const page = dedupePageType.from("application-checks", dedupePage());

    expect(page).toBeInstanceOf(DedupePage);
    expect(page.pageId).toBe("application-checks");
  });

  it("accepts a dedupe page with no excludeStatuses or sort", () => {
    const page = dedupePage({ sort: undefined });
    delete page.configuration.scope.excludeStatuses;

    const [dedupe] = fromDefinition(page)().typedPages();

    expect(dedupe.scope.excludeStatuses).toEqual([]);
    expect(dedupe.sort).toEqual([]);
  });

  it.each([
    ["content", '"pages.application-checks.configuration.content" is required'],
    ["scope", '"pages.application-checks.configuration.scope" is required'],
    ["groupBy", '"pages.application-checks.configuration.groupBy" is required'],
    ["data", '"pages.application-checks.configuration.data" is required'],
    ["columns", '"pages.application-checks.configuration.columns" is required'],
    ["group", '"pages.application-checks.configuration.group" is required'],
  ])("rejects a dedupe page with no %s", (block, reason) => {
    const page = dedupePage();
    delete page.configuration[block];

    expect(fromDefinition(page)).toThrow(reason);
  });

  it("rejects content with no assignee heading", () => {
    const page = dedupePage();
    delete page.configuration.content.headings.assignee;

    expect(fromDefinition(page)).toThrow(
      '"pages.application-checks.configuration.content.headings.assignee" is required',
    );
  });

  it.each(["phase", "stage"])("rejects a scope.%s given as a list", (key) => {
    const page = dedupePage();
    page.configuration.scope[key] = [page.configuration.scope[key]];

    expect(fromDefinition(page)).toThrow(
      `"pages.application-checks.configuration.scope.${key}" must be a string`,
    );
  });

  it("rejects a groupBy value that is not a $case path", () => {
    const page = dedupePage({
      groupBy: [{ label: "SBI", value: "$.payload.identifiers.sbi" }],
    });

    expect(fromDefinition(page)).toThrow("fails to match");
  });

  it("rejects a sort order that is not ascending or descending", () => {
    const page = dedupePage({
      sort: [{ value: "@.details.sbi", order: "up" }],
    });

    expect(fromDefinition(page)).toThrow(
      '"pages.application-checks.configuration.sort[0].order" must be one of [ascending, descending]',
    );
  });

  it("rejects a scope phase the workflow does not have", () => {
    const page = dedupePage();
    page.configuration.scope.phase = "MISSING_PHASE";

    expect(fromDefinition(page)).toThrow(
      'page "application-checks" scope.phase "MISSING_PHASE" is not one of its phases',
    );
  });

  it("rejects a scope stage the phase does not have", () => {
    const page = dedupePage();
    page.configuration.scope.stage = "MONITOR";

    expect(fromDefinition(page)).toThrow(
      'page "application-checks" scope.stage "MONITOR" is not one of its positions',
    );
  });

  it("rejects an excluded status the stage does not have", () => {
    const page = dedupePage();
    page.configuration.scope.excludeStatuses = ["APPROVED", "REJECTED"];

    expect(fromDefinition(page)).toThrow(
      'page "application-checks" scope.excludeStatuses "REJECTED" is not one of its positions',
    );
  });

  it("rejects a column with no matching data", () => {
    const page = dedupePage();
    page.configuration.columns.total = [{ component: "text", text: "@.x" }];

    expect(fromDefinition(page)).toThrow(
      'page "application-checks" columns.total has no matching data.total',
    );
  });

  it.each(["header", "assignedToLabel", "data", "headings", "columns"])(
    "rejects a group with no %s",
    (block) => {
      const page = dedupePage();
      delete page.configuration.group[block];

      expect(fromDefinition(page)).toThrow(
        `"pages.application-checks.configuration.group.${block}" is required`,
      );
    },
  );

  it("rejects a group header that is not a list of components", () => {
    const page = dedupePage();
    page.configuration.group.header = { component: "heading" };

    expect(fromDefinition(page)).toThrow(
      '"pages.application-checks.configuration.group.header" must be an array',
    );
  });

  it("rejects a group column with no matching group data", () => {
    const page = dedupePage();
    page.configuration.group.columns.score = [
      { component: "text", text: "@.value" },
    ];

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": page "application-checks" group.columns.score has no matching group.data.score',
    );
  });

  it.each(["text", "href"])("rejects a back-link with no %s", (field) => {
    const page = dedupePage();
    delete page.configuration.group.header[0][field];

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": page "application-checks" group.header[0] back-link needs a text and an href',
    );
  });

  it("gives the group's sort as none when it sets none", () => {
    const [dedupe] = fromDefinition(dedupePage())().typedPages();

    expect(dedupe.group.sort).toEqual([]);
  });

  it("rejects groupBy entries whose key names clash", () => {
    const page = dedupePage({
      groupBy: [
        { label: "SBI", value: "$case.payload.identifiers.sbi" },
        { label: "Other SBI", value: "$case.payload.answers.sbi" },
      ],
    });

    expect(fromDefinition(page)).toThrow(
      'page "application-checks" groupBy has more than one entry ending in "sbi", so @.key.sbi would clash',
    );
  });

  it("finds no problem with a valid page", () => {
    const workflow = fromDefinition(dedupePage())();

    expect(
      dedupePageType.crossCheck(workflow, "application-checks", dedupePage()),
    ).toBeUndefined();
  });
});
