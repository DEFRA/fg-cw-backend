import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CleanTheListDefinition } from "../models/clean-the-list-definition.js";
import { Issue } from "../models/issue.js";
import { IssueKey } from "../models/issue-key.js";
import { IssueMembership } from "../models/issue-membership.js";
import { buildListViewModel } from "./build-dedupe-view-models.js";

const definition = CleanTheListDefinition.compilePage(
  JSON.parse(
    readFileSync(
      new URL(
        "../../../test/fixtures/clean-the-list-page.json",
        import.meta.url,
      ),
    ),
  ),
);

const page = {
  caseType: "water-management",
  pageKey: "clean-the-list",
  title: "Clean the list",
  definition,
  caseStatus: (code) => ({ code, name: code, theme: "NEUTRAL" }),
};

const entry = (sbi, status) => {
  const key = new IssueKey("water-management", { sbi });
  const member = (caseRef) => ({
    id: caseRef,
    caseRef,
    statusCode: "APPLICATION_RECEIVED",
    payload: {
      answers: {
        applicant: { business: { name: `Farm ${sbi}` } },
        grantAmount: 1000,
      },
    },
  });
  return {
    membership: new IssueMembership(key, [
      member(`${sbi}-1`),
      member(`${sbi}-2`),
    ]),
    issue: new Issue({ key, status }),
  };
};

const entries = [
  entry("100", "NOT_STARTED"),
  entry("300", "COMPLETED"),
  entry("200", "IN_PROGRESS"),
];

const of = (view, component) =>
  view.components.filter((item) => item.component === component);

describe("buildListViewModel", () => {
  it("shows the configured words, columns and sort", () => {
    const view = buildListViewModel({ page, entries, canAssign: true });
    const [table] = of(view, "table");

    expect(of(view, "paragraph").map((item) => item.text)).toEqual([
      definition.content.description,
      "1 of 3 issues completed.",
    ]);
    expect(table.head.map((cell) => cell.text)).toEqual([
      "Reassign",
      "Issue",
      "Who",
      "Status",
    ]);
    expect(table.rows.map((row) => row[1].items[0].text)).toEqual([
      "SBI 300",
      "SBI 200",
      "SBI 100",
    ]);
    expect(table.rows[0][1].items[1].text).toBe("2 applications, £2,000");
  });

  it("leaves out the Reassign column for users who cannot assign", () => {
    const view = buildListViewModel({ page, entries, canAssign: false });

    expect(of(view, "table")[0].head[0].text).toBe("Issue");
    expect(of(view, "form")).toEqual([]);
  });

  it("shows the configured empty message", () => {
    const view = buildListViewModel({ page, entries: [], canAssign: true });

    expect(of(view, "table")).toEqual([]);
    expect(of(view, "paragraph").at(-1).text).toBe(
      "There are no SBIs with more than one application.",
    );
  });

  it("pages the list", () => {
    const first = buildListViewModel({
      page,
      entries,
      canAssign: false,
      pageSize: 2,
    });
    const last = buildListViewModel({
      page,
      entries,
      canAssign: false,
      pageSize: 2,
      pageNumber: 9,
    });

    expect(of(first, "table")[0].rows).toHaveLength(2);
    expect(of(first, "pagination")[0]).toEqual({
      component: "pagination",
      next: {
        href: "/case-types/water-management/pages/clean-the-list?page=2",
      },
      items: [
        {
          number: 1,
          href: "/case-types/water-management/pages/clean-the-list",
          current: true,
        },
        {
          number: 2,
          href: "/case-types/water-management/pages/clean-the-list?page=2",
          current: false,
        },
      ],
    });
    expect(
      of(last, "table")[0].rows.map((row) => row[0].items[0].text),
    ).toEqual(["SBI 100"]);
    expect(of(last, "paragraph").at(-1).text).toBe(
      "Showing 3 to 3 of 3 issues",
    );
  });
});
