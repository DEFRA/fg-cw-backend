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

const compare = () => ({
  content: [
    { component: "heading", level: 1, text: "Compare SBI $.group.key.sbi" },
    {
      component: "comparison-table",
      caption: "Applications for SBI $.group.key.sbi",
      columnsRef: "$.cases[*]",
      columnHeading: "Case @.caseRef",
      emptyValue: "Not asked",
      sections: [
        {
          title: "Project location",
          rows: [
            {
              label: "Easting",
              text: "@.payload.answers.easting",
            },
            {
              label: "Grant",
              text: "@.payload.answers.grant",
              format: "money",
            },
          ],
        },
      ],
    },
  ],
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

  it("accepts a page with a compare block", () => {
    const [dedupe] = fromDefinition(
      dedupePage({ compare: compare() }),
    )().typedPages();

    expect(dedupe.compare).toEqual(compare());
  });

  it("accepts a page with no compare block", () => {
    const [dedupe] = fromDefinition(dedupePage())().typedPages();

    expect(dedupe.compare).toBeUndefined();
  });

  const comparisonTable =
    "pages.application-checks.configuration.compare.content[1]";

  it.each([
    [
      "no columnsRef",
      (table) => delete table.columnsRef,
      `"${comparisonTable}.columnsRef" is required`,
    ],
    [
      "no columnHeading",
      (table) => delete table.columnHeading,
      `"${comparisonTable}.columnHeading" is required`,
    ],
    [
      "no sections",
      (table) => delete table.sections,
      `"${comparisonTable}.sections" is required`,
    ],
    [
      "an empty list of sections",
      (table) => (table.sections = []),
      `"${comparisonTable}.sections" must contain at least 1 items`,
    ],
    [
      "a section with no title",
      (table) => delete table.sections[0].title,
      `"${comparisonTable}.sections[0].title" is required`,
    ],
    [
      "a section with no rows",
      (table) => delete table.sections[0].rows,
      `"${comparisonTable}.sections[0].rows" is required`,
    ],
    [
      "a section with an empty list of rows",
      (table) => (table.sections[0].rows = []),
      `"${comparisonTable}.sections[0].rows" must contain at least 1 items`,
    ],
    [
      "a row with no label",
      (table) => delete table.sections[0].rows[1].label,
      `"${comparisonTable}.sections[0].rows[1].label" is required`,
    ],
    [
      "a row with no text",
      (table) => delete table.sections[0].rows[1].text,
      `"${comparisonTable}.sections[0].rows[1].text" is required`,
    ],
  ])("rejects a comparison-table with %s", (_, change, reason) => {
    const page = dedupePage({ compare: compare() });
    change(page.configuration.compare.content[1]);

    expect(fromDefinition(page)).toThrow(
      `Invalid Workflow "example-grant": ${reason}`,
    );
  });

  it("rejects a compare block with no content", () => {
    const page = dedupePage({ compare: {} });

    expect(fromDefinition(page)).toThrow(
      '"pages.application-checks.configuration.compare.content" is required',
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

  it("accepts a page with a csv block alongside compare", () => {
    const page = dedupePage({
      compare: compare(),
      csv: {
        filename: "compare-sbi-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });

    expect(fromDefinition(page)).not.toThrow();
  });

  it("defaults csv fixedColumns and emptyValue", () => {
    const page = dedupePage({
      compare: compare(),
      csv: {
        filename: "compare-sbi-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });

    const [dedupe] = fromDefinition(page)().typedPages();

    expect(dedupe.csv).toEqual({
      filename: "compare-sbi-{groupKey}.csv",
      caseColumnHeading: "Case {caseRef}",
      fixedColumns: ["Section", "Question"],
      emptyValue: "Not asked",
    });
  });

  it("keeps explicit csv fixedColumns and emptyValue", () => {
    const page = dedupePage({
      compare: compare(),
      csv: {
        filename: "compare-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
        fixedColumns: ["Area", "Field"],
        emptyValue: "N/A",
      },
    });

    const [dedupe] = fromDefinition(page)().typedPages();

    expect(dedupe.csv.fixedColumns).toEqual(["Area", "Field"]);
    expect(dedupe.csv.emptyValue).toBe("N/A");
  });

  it("rejects csv without compare", () => {
    const page = dedupePage({
      csv: {
        filename: "compare-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": page "application-checks" csv requires a compare block',
    );
  });

  it("rejects csv when compare has no comparison-table", () => {
    const page = dedupePage({
      compare: {
        content: [{ component: "heading", level: 1, text: "No table" }],
      },
      csv: {
        filename: "compare-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": page "application-checks" csv requires exactly one comparison-table in compare.content',
    );
  });

  it("rejects csv when compare has more than one comparison-table", () => {
    const { content } = compare();
    const page = dedupePage({
      compare: { content: [...content, ...content] },
      csv: {
        filename: "compare-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": page "application-checks" csv requires exactly one comparison-table in compare.content',
    );
  });

  it.each([
    "../compare.csv",
    "reports/compare.csv",
    'compare".csv',
    "compare {groupKey}.csv",
    "compare-{groupKey}.txt",
  ])("rejects a csv filename of %s", (filename) => {
    const page = dedupePage({
      compare: compare(),
      csv: { filename, caseColumnHeading: "Case {caseRef}" },
    });

    expect(fromDefinition(page)).toThrow(
      /^Invalid Workflow "example-grant": "pages\.application-checks\.configuration\.csv\.filename" with value .* fails to match the required pattern/,
    );
  });

  it("rejects csv with no filename", () => {
    const page = dedupePage({
      compare: compare(),
      csv: { caseColumnHeading: "Case {caseRef}" },
    });

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": "pages.application-checks.configuration.csv.filename" is required',
    );
  });

  it("rejects csv with no caseColumnHeading", () => {
    const page = dedupePage({
      compare: compare(),
      csv: { filename: "compare-{groupKey}.csv" },
    });

    expect(fromDefinition(page)).toThrow(
      'Invalid Workflow "example-grant": "pages.application-checks.configuration.csv.caseColumnHeading" is required',
    );
  });

  it("gives no csv when the page has no csv block", () => {
    const [dedupe] = fromDefinition(dedupePage())().typedPages();

    expect(dedupe.csv).toBeUndefined();
  });

  it("finds no problem with a valid page", () => {
    const workflow = fromDefinition(dedupePage())();

    expect(
      dedupePageType.crossCheck(workflow, "application-checks", dedupePage()),
    ).toBeUndefined();
  });

  it("finds no problem with a valid page with csv", () => {
    const page = dedupePage({
      compare: compare(),
      csv: {
        filename: "compare-sbi-{groupKey}.csv",
        caseColumnHeading: "Case {caseRef}",
      },
    });
    const workflow = fromDefinition(page)();

    expect(
      dedupePageType.crossCheck(workflow, "application-checks", page),
    ).toBeUndefined();
  });
});
