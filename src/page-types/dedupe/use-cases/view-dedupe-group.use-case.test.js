import { validateAuditEvent } from "@defra/fcp-audit-publisher";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditStatus } from "../../../common/audit-constants.js";
import { writeAuditEvent } from "../../../common/write-audit-event.js";
import { User } from "../../../users/models/user.js";
import { Position } from "../../../cases/models/position.js";
import { Workflow } from "../../../cases/models/workflow.js";
import { findCasesAtStage } from "../../../cases/repositories/case.repository.js";
import { loadCaseTypeWorkflow } from "../../../cases/use-cases/load-case-type-workflow.js";
import {
  viewDedupeGroupAuditDataBuilder,
  viewDedupeGroupUseCase,
} from "./view-dedupe-group.use-case.js";

vi.mock("../../../cases/use-cases/load-case-type-workflow.js");
vi.mock("../../../cases/repositories/case.repository.js");
vi.mock("../../../common/write-audit-event.js", () => ({
  writeAuditEvent: vi.fn(),
}));

const status = (code, name, theme) => ({
  code,
  name,
  theme,
  description: null,
  interactive: true,
  transitions: [],
});

const group = {
  header: [
    {
      component: "back-link",
      text: "Back to application checks",
      href: "$.listHref",
    },
    { component: "heading", level: 1, text: "Check SBI $.group.key.sbi" },
  ],
  assignedToLabel: "Assigned to",
  sort: [{ value: "@.payload.submittedAt", order: "ascending" }],
  data: {
    caseRef: { text: "@.caseRef", href: "@.caseHref" },
    grant: { value: "@.payload.answers.grantAmount" },
    status: { name: "@.statusName", theme: "@.statusTheme" },
  },
  headings: { caseRef: "Case ID", grant: "Grant value", status: "Status" },
  columns: {
    caseRef: [{ component: "url", text: "@.text", href: "@.href" }],
    grant: [{ component: "text", text: "@.value", format: "money" }],
    status: [{ component: "status", text: "@.name", theme: "@.theme" }],
  },
};

const createWorkflow = (groupOverrides = {}, groupBy = undefined) =>
  Workflow.fromDefinition(
    {
      code: "example-grant",
      requiredRoles: { allOf: ["ROLE_CASE_TYPE"], anyOf: [] },
      pages: {
        cases: { details: { tabs: {} } },
        "application-checks": {
          title: "Application checks",
          pageType: "dedupe",
          configuration: {
            content: {
              description: "Applications made against a single business.",
              emptyMessage: "There are no businesses to check.",
              headings: { details: "Checks", assignee: "Who" },
            },
            scope: {
              phase: "PRE_AWARD",
              stage: "REVIEW",
              excludeStatuses: ["WITHDRAWN"],
            },
            groupBy: groupBy ?? [
              { label: "SBI", value: "$case.payload.identifiers.sbi" },
            ],
            data: { details: { sbi: "@.key.sbi" } },
            columns: { details: [{ component: "text", text: "@.sbi" }] },
            group: { ...group, ...groupOverrides },
          },
        },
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
              requiredRoles: { allOf: ["ROLE_1"], anyOf: [] },
              statuses: [
                status("RECEIVED", "Application received", "NEUTRAL"),
                status("IN_REVIEW", "In review", "INFO"),
                status("WITHDRAWN", "Withdrawn", "NONE"),
              ],
            },
          ],
        },
      ],
    },
    "1.0.0",
  );

const kase = ({ id, sbi, frn, submittedAt, statusCode = "RECEIVED" }) => ({
  _id: id,
  caseRef: `CASE-${id}`,
  createdAt: submittedAt,
  position: new Position({
    phaseCode: "PRE_AWARD",
    stageCode: "REVIEW",
    statusCode,
  }),
  payload: {
    submittedAt,
    identifiers: { sbi, frn },
    answers: { grantAmount: Number(id) * 1000 },
  },
});

const user = User.createMock();
const command = {
  user,
  caseType: "example-grant",
  pageId: "application-checks",
  groupKey: "900000001",
};

describe("viewDedupeGroupUseCase", () => {
  beforeEach(() => {
    writeAuditEvent.mockResolvedValue(undefined);
    loadCaseTypeWorkflow.mockResolvedValue(createWorkflow());
    findCasesAtStage.mockResolvedValue([
      kase({ id: "3", sbi: "900000001", submittedAt: "2026-08-18" }),
      kase({ id: "1", sbi: "900000001", submittedAt: "2026-06-08" }),
      kase({ id: "2", sbi: "900000002", submittedAt: "2026-06-09" }),
      kase({
        id: "4",
        sbi: "900000001",
        submittedAt: "2026-07-01",
        statusCode: "IN_REVIEW",
      }),
    ]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("finds the counting cases at the page's scope", async () => {
    await viewDedupeGroupUseCase(command);

    expect(findCasesAtStage).toHaveBeenCalledWith({
      workflowCode: "example-grant",
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    });
  });

  it("returns the header, the Assigned to label and a row per case, earliest first", async () => {
    const result = await viewDedupeGroupUseCase(command);

    expect(result.header).toBeDefined();
    expect(result.data).toEqual({
      caseType: "example-grant",
      page: { id: "application-checks", title: "Application checks" },
      header: [
        {
          component: "back-link",
          text: "Back to application checks",
          href: "/case-types/example-grant/application-checks",
        },
        { component: "heading", level: 1, text: "Check SBI 900000001" },
      ],
      assignedToLabel: "Assigned to",
      table: {
        head: ["Case ID", "Grant value", "Status"],
        rows: [
          [
            [{ component: "url", text: "CASE-1", href: "/cases/1" }],
            [{ component: "text", text: "£1,000" }],
            [
              {
                component: "status",
                text: "Application received",
                theme: "NEUTRAL",
              },
            ],
          ],
          [
            [{ component: "url", text: "CASE-4", href: "/cases/4" }],
            [{ component: "text", text: "£4,000" }],
            [{ component: "status", text: "In review", theme: "INFO" }],
          ],
          [
            [{ component: "url", text: "CASE-3", href: "/cases/3" }],
            [{ component: "text", text: "£3,000" }],
            [
              {
                component: "status",
                text: "Application received",
                theme: "NEUTRAL",
              },
            ],
          ],
        ],
      },
    });
  });

  describe("link to the Compare page", () => {
    const compareLine = {
      component: "conditional",
      condition: "$.compareHref",
      whenTrue: {
        component: "container",
        items: [
          { component: "text", text: "View full application details:" },
          { component: "url", text: "Online", href: "$.compareHref" },
        ],
      },
    };

    const workflowWith = (compare) => {
      const workflow = createWorkflow({
        header: [...group.header, compareLine],
      });
      workflow.pages["application-checks"].configuration.compare = compare;
      return workflow;
    };

    it("gives the header the Compare page's href when the page has a compare block", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(
        workflowWith({ content: [{ component: "heading", text: "Compare" }] }),
      );

      const { data } = await viewDedupeGroupUseCase(command);

      expect(data.header.at(-1)).toEqual({
        component: "container",
        items: [
          { component: "text", text: "View full application details:" },
          {
            component: "url",
            text: "Online",
            href: "/case-types/example-grant/application-checks/groups/900000001/compare",
          },
        ],
      });
    });

    it("leaves the link out of the header when the page has no compare block", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(workflowWith(undefined));

      const { data } = await viewDedupeGroupUseCase(command);

      expect(data.header.map(({ component }) => component)).toEqual([
        "back-link",
        "heading",
      ]);
    });
  });

  describe("csvHref on the group header", () => {
    const compareBlock = {
      content: [{ component: "heading", text: "Compare" }],
    };
    const csvBlock = {
      filename: "compare-sbi-{groupKey}.csv",
      caseColumnHeading: "Case {caseRef}",
    };

    const csvLinkItem = {
      component: "conditional",
      condition: "$.csvHref",
      whenTrue: [
        { component: "text", text: " or " },
        { component: "url", text: "Download as a CSV", href: "$.csvHref" },
      ],
    };

    const workflowWithCsv = (compare, csv) => {
      const workflow = createWorkflow({
        header: [...group.header, csvLinkItem],
      });
      workflow.pages["application-checks"].configuration.compare = compare;
      workflow.pages["application-checks"].configuration.csv = csv;
      return workflow;
    };

    it("resolves the CSV link when both csv and compare are configured", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(
        workflowWithCsv(compareBlock, csvBlock),
      );

      const { data } = await viewDedupeGroupUseCase(command);

      const csvUrl = data.header.find(
        (item) => item.component === "url" && item.text === "Download as a CSV",
      );
      expect(csvUrl).toBeDefined();
      expect(csvUrl.href).toBe(
        "/case-types/example-grant/application-checks/groups/900000001/compare.csv",
      );
    });

    it("drops the CSV link when csv is configured but compare is not", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(
        workflowWithCsv(undefined, csvBlock),
      );

      const { data } = await viewDedupeGroupUseCase(command);

      const csvUrl = data.header.find(
        (item) => item.component === "url" && item.text === "Download as a CSV",
      );
      expect(csvUrl).toBeUndefined();
    });

    it("drops the CSV link when compare is configured but csv is not", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(
        workflowWithCsv(compareBlock, undefined),
      );

      const { data } = await viewDedupeGroupUseCase(command);

      const csvUrl = data.header.find(
        (item) => item.component === "url" && item.text === "Download as a CSV",
      );
      expect(csvUrl).toBeUndefined();
    });

    it("drops the CSV link when neither csv nor compare is configured", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(
        workflowWithCsv(undefined, undefined),
      );

      const { data } = await viewDedupeGroupUseCase(command);

      const csvUrl = data.header.find(
        (item) => item.component === "url" && item.text === "Download as a CSV",
      );
      expect(csvUrl).toBeUndefined();
    });
  });

  it("takes its headings and columns from the config", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        headings: { caseRef: "Reference" },
        columns: { caseRef: group.columns.caseRef },
      }),
    );

    const { data } = await viewDedupeGroupUseCase(command);

    expect(data.table.head).toEqual(["Reference"]);
    expect(data.table.rows.every((row) => row.length === 1)).toBe(true);
  });

  it("is not found when the page has no group config (stored before the group block)", async () => {
    const workflow = createWorkflow();
    delete workflow.pages["application-checks"].configuration.group;
    loadCaseTypeWorkflow.mockResolvedValue(workflow);

    await expect(viewDedupeGroupUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 404 },
      message: expect.stringContaining("has no group page"),
    });
  });

  it("rethrows a non-404 error from status lookup", async () => {
    const workflow = createWorkflow();
    vi.spyOn(workflow, "getStatus").mockImplementation(() => {
      throw new Error("unexpected DB failure");
    });
    loadCaseTypeWorkflow.mockResolvedValue(workflow);

    await expect(viewDedupeGroupUseCase(command)).rejects.toThrow(
      "unexpected DB failure",
    );
  });

  it("sorts rows after building the case context, so sort sees context fields", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        sort: [{ value: "@.statusName", order: "ascending" }],
      }),
    );
    findCasesAtStage.mockResolvedValue([
      kase({
        id: "1",
        sbi: "900000001",
        submittedAt: "2026-06-08",
        statusCode: "IN_REVIEW",
      }),
      kase({ id: "2", sbi: "900000001", submittedAt: "2026-06-09" }),
    ]);

    const { data } = await viewDedupeGroupUseCase(command);

    expect(data.table.rows.map(([[link]]) => link.text)).toEqual([
      "CASE-2",
      "CASE-1",
    ]);
  });

  it("shows a case whose status the workflow does not have as unknown", async () => {
    findCasesAtStage.mockResolvedValue([
      kase({ id: "1", sbi: "900000001", submittedAt: "2026-06-08" }),
      kase({
        id: "2",
        sbi: "900000001",
        submittedAt: "2026-06-09",
        statusCode: "REMOVED_STATUS",
      }),
    ]);

    const { data } = await viewDedupeGroupUseCase(command);

    expect(data.table.rows[1][2]).toEqual([
      { component: "status", text: "Unknown", theme: null },
    ]);
  });

  it("lists the cases matching on every value of a compound groupBy", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({}, [
        { label: "SBI", value: "$case.payload.identifiers.sbi" },
        { label: "FRN", value: "$case.payload.identifiers.frn" },
      ]),
    );
    findCasesAtStage.mockResolvedValue([
      kase({
        id: "1",
        sbi: "900000001",
        frn: "A/1",
        submittedAt: "2026-06-01",
      }),
      kase({
        id: "2",
        sbi: "900000001",
        frn: "A/1",
        submittedAt: "2026-06-02",
      }),
      kase({
        id: "3",
        sbi: "900000001",
        frn: "A/1",
        submittedAt: "2026-06-03",
      }),
      kase({ id: "4", sbi: "900000001", frn: "B", submittedAt: "2026-06-04" }),
    ]);

    const { data } = await viewDedupeGroupUseCase({
      ...command,
      groupKey: "900000001_A%2F1",
    });

    expect(data.table.rows.map(([[link]]) => link.text)).toEqual([
      "CASE-1",
      "CASE-2",
      "CASE-3",
    ]);
  });

  it.each([
    ["held by one counting case", "900000002"],
    ["held by no case", "900000009"],
  ])("is not found for a group key %s", async (_, groupKey) => {
    await expect(
      viewDedupeGroupUseCase({ ...command, groupKey }),
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });

  it.each(["not-a-page", "cases"])(
    "is not found when the page %s is not a dedupe page",
    async (pageId) => {
      await expect(
        viewDedupeGroupUseCase({ ...command, pageId }),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(findCasesAtStage).not.toHaveBeenCalled();
    },
  );

  it("is forbidden without the roles for the page's scope stage", async () => {
    const withoutRoles = User.createMock({ appRoles: {} });

    await expect(
      viewDedupeGroupUseCase({ ...command, user: withoutRoles }),
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it("writes a VIEW_DEDUPE_GROUP SUCCESS audit event", async () => {
    await viewDedupeGroupUseCase(command);

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_GROUP" }],
        details: expect.objectContaining({
          caseType: "example-grant",
          pageId: "application-checks",
          groupKey: "900000001",
        }),
        security: { pmccode: "0706" },
        segregationRef: `view-dedupe-group-${user.id}`,
        status: auditStatus.SUCCESS,
      }),
      undefined,
    );
  });

  it("writes a FAILURE audit event when the group is not found", async () => {
    await expect(
      viewDedupeGroupUseCase({ ...command, groupKey: "900000009" }),
    ).rejects.toThrow();

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_GROUP" }],
        status: auditStatus.FAILURE,
      }),
      null,
    );
  });
});

describe("viewDedupeGroupAuditDataBuilder", () => {
  it("builds an audit payload that passes audit validation", () => {
    const auditData = viewDedupeGroupAuditDataBuilder([command]);

    const { valid } = validateAuditEvent({
      datetime: new Date().toISOString(),
      version: "1.0.0",
      application: "Case Working Service",
      component: "fg-cw-backend",
      environment: "dev",
      correlationid: "11111111-1111-1111-1111-111111111111",
      ip: "10.0.0.1",
      security: auditData.security,
      audit: {
        entities: auditData.entities,
        status: auditStatus.SUCCESS,
        details: auditData.details,
      },
    });

    expect(valid).toBe(true);
  });
});
