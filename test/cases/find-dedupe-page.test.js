import { MongoClient } from "mongodb";
import { env } from "node:process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCase } from "../helpers/cases.js";
import { changeUserAppRoles, createAdminUser } from "../helpers/users.js";
import { createWorkflow } from "../helpers/workflows.js";
import { wreck } from "../helpers/wreck.js";

const CASE_TYPE = "dedupe-page-test";
const PAGE_PATH = `/case-types/${CASE_TYPE}/pages/application-checks`;

const applicationChecks = {
  title: "Application checks",
  pageType: "dedupe",
  configuration: {
    content: {
      description: "Applications made against a single business.",
      emptyMessage: "There are no businesses to check.",
      headings: { details: "Checks", assignee: "Who" },
    },
    scope: {
      phase: "DEFAULT",
      stage: "APPLICATION_RECEIPT",
      excludeStatuses: ["WITHDRAWN"],
    },
    groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
    data: {
      details: { sbi: "@.key.sbi", count: "jsonata:$count(@.cases)" },
    },
    columns: {
      details: [{ component: "text", text: "SBI @.sbi (@.count)" }],
    },
    group: {
      header: [
        { component: "heading", text: "Check SBI $.group.key.sbi" },
        {
          component: "conditional",
          condition: "$.compareHref",
          whenTrue: {
            component: "url",
            text: "Compare",
            href: "$.compareHref",
          },
        },
      ],
      assignedToLabel: "Assigned to",
      sort: [{ value: "@.payload.submittedAt", order: "ascending" }],
      data: {
        caseRef: { text: "@.caseRef", href: "@.caseHref" },
        status: { name: "@.statusName" },
      },
      headings: { caseRef: "Case ID", status: "Status" },
      columns: {
        caseRef: [{ component: "url", text: "@.text", href: "@.href" }],
        status: [{ component: "text", text: "@.name" }],
      },
    },
    compare: {
      content: [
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
                { label: "Easting", text: "@.payload.answers.easting" },
                { label: "Northing", text: "@.payload.answers.northing" },
              ],
            },
          ],
        },
      ],
    },
    csv: {
      filename: "compare-sbi-{groupKey}.csv",
      caseColumnHeading: "Case {caseRef}",
    },
  },
};

const dedupeCase = ({ caseRef, sbi, submittedAt, answers, ...position }) =>
  createCase(cases, {
    workflowCode: CASE_TYPE,
    caseRef,
    payload: { submittedAt, identifiers: { sbi }, answers },
    ...position,
  });

let client;
let cases;
let admin;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  cases = client.db().collection("cases");
});

afterAll(async () => {
  await client.close(true);
});

describe("dedupe page", () => {
  beforeEach(async () => {
    admin = await createAdminUser();

    await createWorkflow({
      code: CASE_TYPE,
      pages: { "application-checks": applicationChecks },
    });

    await dedupeCase({
      caseRef: "DEDUPE-2",
      sbi: "900000001",
      submittedAt: "2026-06-09T10:00:00.000Z",
      answers: { easting: 200000 },
    });
    await dedupeCase({
      caseRef: "DEDUPE-1",
      sbi: "900000001",
      submittedAt: "2026-06-08T10:00:00.000Z",
      answers: { easting: 100000 },
    });
    await dedupeCase({
      caseRef: "DEDUPE-1-WITHDRAWN",
      sbi: "900000001",
      submittedAt: "2026-06-07T10:00:00.000Z",
      answers: { easting: 300000 },
      currentStatus: "WITHDRAWN",
    });
    await dedupeCase({
      caseRef: "DEDUPE-WITHDRAWN",
      sbi: "900000002",
      submittedAt: "2026-06-10T10:00:00.000Z",
      currentStatus: "WITHDRAWN",
    });
    await dedupeCase({
      caseRef: "DEDUPE-COUNTED",
      sbi: "900000002",
      submittedAt: "2026-06-11T10:00:00.000Z",
    });
    await dedupeCase({
      caseRef: "DEDUPE-OTHER-STAGE",
      sbi: "900000002",
      submittedAt: "2026-06-12T10:00:00.000Z",
      currentStage: "CONTRACT",
      currentStatus: "AWAITING_AGREEMENT",
    });
  });

  describe("GET /case-types/{caseType}/pages/{pageId}", () => {
    it("lists only groups of two or more counting cases at the page's scope", async () => {
      const { res, payload } = await wreck.get(PAGE_PATH);

      expect(res.statusCode).toBe(200);
      expect(payload.data.page).toEqual({
        id: "application-checks",
        title: "Application checks",
      });
      expect(payload.data.table.rows).toEqual([
        [[{ component: "text", text: "SBI 900000001 (2)" }]],
      ]);
    });

    it("is not found for a page the case type does not have", async () => {
      await expect(
        wreck.get(`/case-types/${CASE_TYPE}/pages/not-a-page`),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it("is forbidden without the roles for the page's scope stage", async () => {
      await changeUserAppRoles(admin, {});

      await expect(wreck.get(PAGE_PATH)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });
  });

  describe("GET /case-types/{caseType}/pages/{pageId}/groups/{groupKey}", () => {
    it("lists the group's cases, earliest submitted first", async () => {
      const { res, payload } = await wreck.get(`${PAGE_PATH}/groups/900000001`);

      expect(res.statusCode).toBe(200);
      expect(payload.data.header).toEqual([
        { component: "heading", text: "Check SBI 900000001" },
        {
          component: "url",
          text: "Compare",
          href: `/case-types/${CASE_TYPE}/application-checks/groups/900000001/compare`,
        },
      ]);
      expect(payload.data.table.head).toEqual(["Case ID", "Status"]);
      expect(
        payload.data.table.rows.map(([[link], [status]]) => [
          link.text,
          status.text,
        ]),
      ).toEqual([
        ["DEDUPE-1", "Awaiting Review"],
        ["DEDUPE-2", "Awaiting Review"],
      ]);
    });

    it("is not found for a key held by only one counting case", async () => {
      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000002`),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it("is not found for a key no case holds", async () => {
      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000009`),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it("is forbidden without the roles for the page's scope stage", async () => {
      await changeUserAppRoles(admin, {});

      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000001`),
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });
  });

  describe("GET /case-types/{caseType}/pages/{pageId}/groups/{groupKey}/compare", () => {
    it("compares the group's counting cases, earliest submitted first", async () => {
      const { res, payload } = await wreck.get(
        `${PAGE_PATH}/groups/900000001/compare`,
      );

      expect(res.statusCode).toBe(200);
      expect(payload.data.page).toEqual({
        id: "application-checks",
        title: "Application checks",
      });
      expect(payload.data.content).toEqual([
        {
          component: "comparison-table",
          caption: "Applications for SBI 900000001",
          emptyValue: "Not asked",
          columns: [{ text: "Case DEDUPE-1" }, { text: "Case DEDUPE-2" }],
          sections: [
            {
              title: "Project location",
              rows: [
                { label: "Easting", values: [[100000], [200000]] },
                { label: "Northing", values: [[], []] },
              ],
            },
          ],
        },
      ]);
    });

    it("is not found for a key held by only one counting case", async () => {
      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000002/compare`),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it("is forbidden without the roles for the page's scope stage", async () => {
      await changeUserAppRoles(admin, {});

      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000001/compare`),
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });
  });

  describe("GET /case-types/{caseType}/pages/{pageId}/groups/{groupKey}/compare.csv", () => {
    it("downloads a CSV with the same rows as the Compare page", async () => {
      const { res, payload } = await wreck.get(
        `${PAGE_PATH}/groups/900000001/compare.csv`,
        { json: false },
      );

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/csv");
      expect(res.headers["content-disposition"]).toBe(
        'attachment; filename="compare-sbi-900000001.csv"',
      );

      const comparePage = await wreck.get(
        `${PAGE_PATH}/groups/900000001/compare`,
      );
      const [table] = comparePage.payload.data.content;
      const expectedRows = [
        ["Section", "Question", ...table.columns.map(({ text }) => text)],
        ...table.sections.flatMap(({ title, rows }) =>
          rows.map(({ label, values }) => [
            title,
            label,
            ...values.map((lines) => lines.join("\n") || table.emptyValue),
          ]),
        ),
      ];

      expect(expectedRows).toHaveLength(3);
      expect(payload.toString("utf-8")).toBe(
        `\uFEFF${expectedRows
          .map((row) => row.map((cell) => `"${cell}"`).join(","))
          .join("\r\n")}\r\n`,
      );
    });

    it("is not found for a key held by only one counting case", async () => {
      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000002/compare.csv`, { json: false }),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it("is forbidden without the roles for the page's scope stage", async () => {
      await changeUserAppRoles(admin, {});

      await expect(
        wreck.get(`${PAGE_PATH}/groups/900000001/compare.csv`, { json: false }),
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });
  });
});
