import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DedupeDefinition } from "../models/dedupe-definition.js";
import { Issue } from "../models/issue.js";
import { IssueKey } from "../models/issue-key.js";
import { IssueMembership } from "../models/issue-membership.js";
import {
  buildGroupViewModel,
  buildListViewModel,
} from "./build-dedupe-view-models.js";

const definition = DedupeDefinition.compilePage(
  JSON.parse(
    readFileSync(
      new URL("../../../../test/fixtures/dedupe-page.json", import.meta.url),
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

const entry = (sbi, status, issueProps = {}, caseRefs = ["1", "2"]) => {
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
    membership: new IssueMembership(
      key,
      caseRefs.map((ref) => member(`${sbi}-${ref}`)),
    ),
    issue: new Issue({ key, status, ...issueProps }),
  };
};

const entries = [
  entry("100", "NOT_STARTED"),
  entry("300", "RESOLVED"),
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
      "1 of 3 issues resolved.",
    ]);
    expect(table.head.map((cell) => cell.text)).toEqual([
      "Reassign",
      "Issue",
      "Who",
      "Customer contacted",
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

const contact = (at, crmId, name, note = "") => ({
  at,
  by: { id: name, name },
  crmId,
  note,
});

const cellText = (cell) =>
  cell.component === "container"
    ? cell.items.map((item) => item.text).join(" ")
    : cell.text;

describe("derived contact and new application flags", () => {
  const contacted = entry("400", "IN_PROGRESS", {
    casesAtStart: ["400-1", "400-2"],
    contacts: [
      contact("2026-12-01T09:00:00.000Z", "CRM-1", "Alex Morgan", "First"),
      contact("2026-12-03T15:30:00.000Z", "CRM-2", "Sam Lee"),
    ],
  });
  const resolvedWithNew = entry(
    "500",
    "RESOLVED",
    { casesAtStart: ["500-1", "500-2"] },
    ["1", "2", "3"],
  );
  const notStarted = entry("600", "NOT_STARTED", {}, ["1", "2", "3"]);

  it("shows a tick and the latest date, and New application on the list", () => {
    const view = buildListViewModel({
      page,
      entries: [contacted, resolvedWithNew, notStarted],
      canAssign: false,
    });
    const rows = Object.fromEntries(
      of(view, "table")[0].rows.map((row) => [row[0].items[0].text, row]),
    );

    expect(cellText(rows["SBI 400"][2])).toBe("✓ 3 Dec 2026");
    expect(cellText(rows["SBI 500"][2])).toBe(" ");
    expect(rows["SBI 400"][3]).toMatchObject({
      component: "status",
      text: "IN_PROGRESS",
    });
    expect(rows["SBI 500"][3]).toMatchObject({
      component: "container",
      items: [
        { component: "status", text: "RESOLVED" },
        { component: "status", text: "New application", colour: "orange" },
      ],
    });
    expect(rows["SBI 600"][3]).toMatchObject({
      component: "status",
      text: "NOT_STARTED",
    });
  });

  const groupView = ({ membership, issue }) =>
    buildGroupViewModel({ page, membership, issue, canWork: true });

  it("lists the contacts on the group page, newest first", () => {
    const view = groupView(contacted);
    const headingAt = view.components.findIndex(
      (item) => item.text === "Customer contacts",
    );
    const contactsTable = view.components[headingAt + 1];

    expect(contactsTable.head.map((cell) => cell.text)).toEqual([
      "Date",
      "Who",
      "CRM ID",
      "Message",
    ]);
    expect(contactsTable.rows.map((row) => row.slice(1).map(cellText))).toEqual(
      [
        ["Sam Lee", "CRM-2", ""],
        ["Alex Morgan", "CRM-1", "First"],
      ],
    );
    expect(contactsTable.rows[0][0].text).toContain("3 Dec 2026");
  });

  it("says when the customer has not been contacted", () => {
    const view = groupView(notStarted);

    expect(of(view, "paragraph").map((item) => item.text)).toContain(
      "The customer has not been contacted about this SBI.",
    );
  });

  const newTags = (view) =>
    of(view, "table")[0].rows.map((row) =>
      row[0].component === "container"
        ? row[0].items.map((item) => item.text)
        : [row[0].text],
    );

  it("tags applications that joined after the start, and keeps the status", () => {
    const view = groupView(resolvedWithNew);

    expect(newTags(view)).toEqual([["500-1"], ["500-2"], ["500-3", "New"]]);
    expect(resolvedWithNew.issue.status).toBe("RESOLVED");
  });

  it("tags nothing on an issue that has not been started", () => {
    expect(newTags(groupView(notStarted))).toEqual([
      ["600-1"],
      ["600-2"],
      ["600-3"],
    ]);
  });
});
