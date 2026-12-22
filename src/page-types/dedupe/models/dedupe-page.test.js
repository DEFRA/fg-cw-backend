import { describe, expect, it } from "vitest";
import { DedupePage } from "./dedupe-page.js";

const kase = (id, createdAt, identifiers) => ({
  _id: id,
  caseRef: `CASE-${id}`,
  createdAt,
  payload: { identifiers },
});

const page = (
  groupBy = [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
) =>
  DedupePage.from("application-checks", {
    title: "Application checks",
    pageType: "dedupe",
    configuration: {
      scope: {
        phase: "PRE_AWARD",
        stage: "REVIEW",
        excludeStatuses: ["WITHDRAWN"],
      },
      groupBy,
    },
  });

describe("DedupePage", () => {
  it("gives its scope, with no excluded statuses when none are set", () => {
    const withExcluded = page();
    const withoutExcluded = DedupePage.from("checks", {
      title: "Checks",
      configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" } },
    });

    expect(withExcluded.scope).toEqual({
      phase: "PRE_AWARD",
      stage: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    });
    expect(withoutExcluded.scope.excludeStatuses).toEqual([]);
  });

  it("gives its sort, with no sort when none is set", () => {
    const sort = [{ value: "$.sbi", order: "ascending" }];
    const withSort = DedupePage.from("checks", {
      title: "Checks",
      configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" }, sort },
    });

    expect(withSort.sort).toEqual(sort);
    expect(page().sort).toEqual([]);
  });

  it("names its group keys by the last segment of each groupBy path", () => {
    expect(
      page([
        { label: "SBI", value: "$case.payload.identifiers.sbi" },
        { label: "FRN", value: "$case.payload.identifiers.frn" },
      ]).groupKeyNames,
    ).toEqual(["sbi", "frn"]);
  });

  it("groups cases sharing a value, earliest submitted first", () => {
    const groups = page().toGroups([
      kase("1", "2026-01-03T00:00:00.000Z", { sbi: "900000001" }),
      kase("2", "2026-01-01T00:00:00.000Z", { sbi: "900000001" }),
      kase("3", "2026-01-02T00:00:00.000Z", { sbi: "900000002" }),
      kase("4", "2026-01-04T00:00:00.000Z", { sbi: "900000002" }),
    ]);

    expect(groups).toEqual([
      {
        key: { sbi: "900000001" },
        groupKey: "900000001",
        cases: [
          expect.objectContaining({ _id: "2" }),
          expect.objectContaining({ _id: "1" }),
        ],
      },
      {
        key: { sbi: "900000002" },
        groupKey: "900000002",
        cases: [
          expect.objectContaining({ _id: "3" }),
          expect.objectContaining({ _id: "4" }),
        ],
      },
    ]);
  });

  it("orders cases submitted at the same time by id", () => {
    const [group] = page().toGroups([
      kase("b", "2026-01-01T00:00:00.000Z", { sbi: "900000001" }),
      kase("a", "2026-01-01T00:00:00.000Z", { sbi: "900000001" }),
    ]);

    expect(group.cases.map(({ _id }) => _id)).toEqual(["a", "b"]);
  });

  it("leaves out a value held by only one case", () => {
    const groups = page().toGroups([
      kase("1", "2026-01-01T00:00:00.000Z", { sbi: "900000001" }),
      kase("2", "2026-01-02T00:00:00.000Z", { sbi: "900000002" }),
    ]);

    expect(groups).toEqual([]);
  });

  it.each([
    ["missing", {}],
    ["null", { sbi: null }],
    ["blank", { sbi: "  " }],
  ])("leaves out a case whose value is %s", (_, identifiers) => {
    const groups = page().toGroups([
      kase("1", "2026-01-01T00:00:00.000Z", identifiers),
      kase("2", "2026-01-02T00:00:00.000Z", identifiers),
    ]);

    expect(groups).toEqual([]);
  });

  it("finds a group by its key, as decoded from the address", () => {
    const compound = page([
      { label: "SBI", value: "$case.payload.identifiers.sbi" },
      { label: "FRN", value: "$case.payload.identifiers.frn" },
    ]);
    const cases = [
      kase("1", "2026-01-01T00:00:00.000Z", { sbi: "900000001", frn: "A/1" }),
      kase("2", "2026-01-02T00:00:00.000Z", { sbi: "900000001", frn: "A/1" }),
      kase("3", "2026-01-03T00:00:00.000Z", { sbi: "900000001", frn: "B" }),
    ];

    expect(compound.findGroup(cases, "900000001_A%2F1").cases).toEqual([
      expect.objectContaining({ _id: "1" }),
      expect.objectContaining({ _id: "2" }),
    ]);
    expect(compound.findGroup(cases, "900000001_A/1")).toBeNull();
  });

  it("finds only the group whose values hold the underscore", () => {
    const compound = page([
      { label: "First", value: "$case.payload.identifiers.first" },
      { label: "Second", value: "$case.payload.identifiers.second" },
    ]);
    const cases = [
      kase("1", "2026-01-01T00:00:00.000Z", { first: "A_1", second: "B" }),
      kase("2", "2026-01-02T00:00:00.000Z", { first: "A_1", second: "B" }),
      kase("3", "2026-01-03T00:00:00.000Z", { first: "A", second: "1_B" }),
      kase("4", "2026-01-04T00:00:00.000Z", { first: "A", second: "1_B" }),
    ];

    expect(
      compound.findGroup(cases, "A_1%5FB").cases.map(({ _id }) => _id),
    ).toEqual(["3", "4"]);
    expect(compound.findGroup(cases, "A_1_B")).toBeNull();
  });

  it("finds no group for a key held by fewer than two cases", () => {
    const cases = [
      kase("1", "2026-01-01T00:00:00.000Z", { sbi: "900000001" }),
      kase("2", "2026-01-02T00:00:00.000Z", { sbi: "900000001" }),
      kase("3", "2026-01-03T00:00:00.000Z", { sbi: "900000002" }),
    ];

    expect(page().findGroup(cases, "900000002")).toBeNull();
    expect(page().findGroup(cases, "900000009")).toBeNull();
  });

  it("gives its group config, with no sort when none is set", () => {
    const sort = [{ value: "@.caseRef", order: "ascending" }];
    const groupPage = (group) =>
      DedupePage.from("checks", {
        title: "Checks",
        configuration: {
          scope: { phase: "PRE_AWARD", stage: "REVIEW" },
          group,
        },
      });

    expect(groupPage({ assignedToLabel: "Assigned to" }).group).toEqual({
      assignedToLabel: "Assigned to",
      sort: [],
    });
    expect(groupPage({ assignedToLabel: "Assigned to", sort }).group.sort).toBe(
      sort,
    );
  });

  describe("groupHeader", () => {
    const heading = { component: "heading", text: "Check SBI $.group.key.sbi" };
    const compareLine = {
      component: "container",
      items: [
        { component: "text", text: "View full application details:" },
        { component: "url", text: "Online", href: "$.compareHref" },
      ],
    };
    const compare = { content: [{ component: "heading", text: "Compare" }] };
    const groupPage = (configuration) =>
      DedupePage.from("checks", {
        title: "Checks",
        configuration: {
          scope: { phase: "PRE_AWARD", stage: "REVIEW" },
          group: { header: [heading, compareLine] },
          ...configuration,
        },
      });

    it("gives the whole header when the page has a compare block", () => {
      const withCompare = groupPage({ compare });

      expect(withCompare.compare).toBe(compare);
      expect(withCompare.groupHeader).toEqual([heading, compareLine]);
    });

    it("leaves out the items that link to the Compare page when it has none", () => {
      const withoutCompare = groupPage();

      expect(withoutCompare.compare).toBeUndefined();
      expect(withoutCompare.groupHeader).toEqual([heading]);
    });

    it("keeps an item whose ref only starts with compareHref", () => {
      const other = { component: "url", href: "$.compareHrefs" };

      expect(
        groupPage({ group: { header: [heading, other] } }).groupHeader,
      ).toEqual([heading, other]);
    });
  });

  it("groups by every groupBy value together, encoding each in the group key", () => {
    const compound = page([
      { label: "SBI", value: "$case.payload.identifiers.sbi" },
      { label: "FRN", value: "$case.payload.identifiers.frn" },
    ]);

    const groups = compound.toGroups([
      kase("1", "2026-01-01T00:00:00.000Z", { sbi: "900000001", frn: "A/1" }),
      kase("2", "2026-01-02T00:00:00.000Z", { sbi: "900000001", frn: "A/1" }),
      kase("3", "2026-01-03T00:00:00.000Z", { sbi: "900000001", frn: "B" }),
    ]);

    expect(groups).toEqual([
      {
        key: { sbi: "900000001", frn: "A/1" },
        groupKey: "900000001_A%2F1",
        cases: [
          expect.objectContaining({ _id: "1" }),
          expect.objectContaining({ _id: "2" }),
        ],
      },
    ]);
  });

  it("keeps groups apart when an underscore in a value would make their keys match", () => {
    const compound = page([
      { label: "First", value: "$case.payload.identifiers.first" },
      { label: "Second", value: "$case.payload.identifiers.second" },
    ]);

    const groups = compound.toGroups([
      kase("1", "2026-01-01T00:00:00.000Z", { first: "a_b", second: "c" }),
      kase("2", "2026-01-02T00:00:00.000Z", { first: "a_b", second: "c" }),
      kase("3", "2026-01-03T00:00:00.000Z", { first: "a", second: "b_c" }),
      kase("4", "2026-01-04T00:00:00.000Z", { first: "a", second: "b_c" }),
    ]);

    expect(groups).toEqual([
      {
        key: { first: "a_b", second: "c" },
        groupKey: "a%5Fb_c",
        cases: [
          expect.objectContaining({ _id: "1" }),
          expect.objectContaining({ _id: "2" }),
        ],
      },
      {
        key: { first: "a", second: "b_c" },
        groupKey: "a_b%5Fc",
        cases: [
          expect.objectContaining({ _id: "3" }),
          expect.objectContaining({ _id: "4" }),
        ],
      },
    ]);
  });

  it('keeps ["A_1", "B"] and ["A", "1_B"] as two groups', () => {
    const compound = page([
      { label: "First", value: "$case.payload.identifiers.first" },
      { label: "Second", value: "$case.payload.identifiers.second" },
    ]);

    const groups = compound.toGroups([
      kase("1", "2026-01-01T00:00:00.000Z", { first: "A_1", second: "B" }),
      kase("2", "2026-01-02T00:00:00.000Z", { first: "A", second: "1_B" }),
      kase("3", "2026-01-03T00:00:00.000Z", { first: "A_1", second: "B" }),
      kase("4", "2026-01-04T00:00:00.000Z", { first: "A", second: "1_B" }),
    ]);

    expect(
      groups.map(({ key, cases }) => [key, cases.map((c) => c._id)]),
    ).toEqual([
      [{ first: "A_1", second: "B" }, ["1", "3"]],
      [{ first: "A", second: "1_B" }, ["2", "4"]],
    ]);
  });
});
