import { validateAuditEvent } from "@defra/fcp-audit-publisher";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Position } from "../../../cases/models/position.js";
import { Workflow } from "../../../cases/models/workflow.js";
import {
  findCasesAtStage,
  findCasesByCaseRefsAndWorkflowCode,
} from "../../../cases/repositories/case.repository.js";
import { loadCaseTypeWorkflow } from "../../../cases/use-cases/load-case-type-workflow.js";
import { auditStatus } from "../../../common/audit-constants.js";
import { writeAuditEvent } from "../../../common/write-audit-event.js";
import { User } from "../../../users/models/user.js";
import {
  viewDedupeCompareAuditDataBuilder,
  viewDedupeCompareUseCase,
} from "./view-dedupe-compare.use-case.js";

vi.mock("../../../cases/use-cases/load-case-type-workflow.js");
vi.mock("../../../cases/repositories/case.repository.js");
vi.mock("../../../common/write-audit-event.js", () => ({
  writeAuditEvent: vi.fn(),
}));

const status = (code, name) => ({
  code,
  name,
  theme: "INFO",
  description: null,
  interactive: true,
  transitions: [],
});

const compare = {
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
          title: "Costs",
          rows: [
            {
              label: "Grant",
              text: "@.payload.answers.grantAmount",
              format: "money",
            },
            { label: "Status", text: "@.statusName" },
            {
              label: "Agreement",
              text: "@.supplementaryData.agreements[0].agreementRef",
            },
          ],
        },
      ],
    },
  ],
};

const createWorkflow = (configuration = {}) =>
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
            groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
            data: { details: { sbi: "@.key.sbi" } },
            columns: { details: [{ component: "text", text: "@.sbi" }] },
            group: {
              header: [{ component: "heading", text: "Check SBI" }],
              assignedToLabel: "Assigned to",
              sort: [{ value: "@.payload.submittedAt", order: "ascending" }],
              data: { caseRef: { text: "@.caseRef" } },
              headings: { caseRef: "Case ID" },
              columns: { caseRef: [{ component: "text", text: "@.text" }] },
            },
            compare,
            ...configuration,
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
                status("RECEIVED", "Application received"),
                status("IN_REVIEW", "In review"),
                status("WITHDRAWN", "Withdrawn"),
              ],
            },
          ],
        },
      ],
    },
    "1.0.0",
  );

// A counting case as findCasesAtStage gives it: the payload, answers included,
// but none of the case's other data.
const countingCase = ({ id, sbi, createdAt, submittedAt = createdAt }) => ({
  _id: id,
  caseRef: `CASE-${id}`,
  createdAt,
  position: new Position({
    phaseCode: "PRE_AWARD",
    stageCode: "REVIEW",
    statusCode: "RECEIVED",
  }),
  payload: {
    submittedAt,
    identifiers: { sbi },
    answers: { grantAmount: Number(id) * 1000 },
  },
});

// The same case with all its data, as findCasesByCaseRefsAndWorkflowCode
// gives it.
const fullCase = (props) => ({
  ...countingCase(props),
  supplementaryData: {
    agreements: [{ agreementRef: `AGREEMENT-${props.id}` }],
  },
});

const cases = [
  { id: "3", sbi: "900000001", createdAt: "2026-08-18" },
  { id: "1", sbi: "900000001", createdAt: "2026-06-08" },
  { id: "2", sbi: "900000002", createdAt: "2026-06-09" },
  { id: "4", sbi: "900000001", createdAt: "2026-07-01" },
];

const user = User.createMock();
const command = {
  user,
  caseType: "example-grant",
  pageId: "application-checks",
  groupKey: "900000001",
};

const tableOf = ({ data }) =>
  data.content.find(({ component }) => component === "comparison-table");

describe("viewDedupeCompareUseCase", () => {
  beforeEach(() => {
    writeAuditEvent.mockResolvedValue(undefined);
    loadCaseTypeWorkflow.mockResolvedValue(createWorkflow());
    findCasesAtStage.mockResolvedValue(cases.map(countingCase));
    findCasesByCaseRefsAndWorkflowCode.mockImplementation(async (caseRefs) =>
      cases
        .filter(({ id }) => caseRefs.includes(`CASE-${id}`))
        .map(fullCase)
        .reverse(),
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("finds the counting cases at the page's scope", async () => {
    await viewDedupeCompareUseCase(command);

    expect(findCasesAtStage).toHaveBeenCalledWith({
      workflowCode: "example-grant",
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    });
  });

  it("loads all the data of the group's cases only", async () => {
    await viewDedupeCompareUseCase(command);

    expect(findCasesByCaseRefsAndWorkflowCode).toHaveBeenCalledWith(
      ["CASE-1", "CASE-4", "CASE-3"],
      "example-grant",
    );
  });

  it("returns the compare content, a column per case earliest first, read from all their data", async () => {
    const result = await viewDedupeCompareUseCase(command);

    expect(result.header).toBeDefined();
    expect(result.data).toEqual({
      caseType: "example-grant",
      page: { id: "application-checks", title: "Application checks" },
      content: [
        { component: "heading", level: 1, text: "Compare SBI 900000001" },
        {
          component: "comparison-table",
          caption: "Applications for SBI 900000001",
          emptyValue: "Not asked",
          columns: [
            { text: "Case CASE-1" },
            { text: "Case CASE-4" },
            { text: "Case CASE-3" },
          ],
          sections: [
            {
              title: "Costs",
              rows: [
                {
                  label: "Grant",
                  values: [["£1,000"], ["£4,000"], ["£3,000"]],
                },
                {
                  label: "Status",
                  values: [
                    ["Application received"],
                    ["Application received"],
                    ["Application received"],
                  ],
                },
                {
                  label: "Agreement",
                  values: [["AGREEMENT-1"], ["AGREEMENT-4"], ["AGREEMENT-3"]],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("orders cases the group sort ranks equal as the group page does", async () => {
    const sameDay = [
      { id: "5", sbi: "900000001", createdAt: "2026-06-02", submittedAt: "x" },
      { id: "6", sbi: "900000001", createdAt: "2026-06-01", submittedAt: "x" },
      { id: "7", sbi: "900000001", createdAt: "2026-06-03", submittedAt: "x" },
    ];
    findCasesAtStage.mockResolvedValue(sameDay.map(countingCase));
    findCasesByCaseRefsAndWorkflowCode.mockResolvedValue(
      sameDay.map((props) => fullCase(props)),
    );

    const result = await viewDedupeCompareUseCase(command);

    expect(tableOf(result).columns.map(({ text }) => text)).toEqual([
      "Case CASE-6",
      "Case CASE-5",
      "Case CASE-7",
    ]);
  });

  it("leaves out a case no longer found when its data is loaded", async () => {
    findCasesByCaseRefsAndWorkflowCode.mockResolvedValue([
      fullCase(cases[1]),
      fullCase(cases[0]),
    ]);

    const result = await viewDedupeCompareUseCase(command);

    expect(tableOf(result).columns).toEqual([
      { text: "Case CASE-1" },
      { text: "Case CASE-3" },
    ]);
  });

  it("is not found when the page has no compare config", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ compare: undefined }),
    );

    await expect(viewDedupeCompareUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 404 },
      message: expect.stringContaining("has no compare page"),
    });
    expect(findCasesByCaseRefsAndWorkflowCode).not.toHaveBeenCalled();
  });

  it.each([
    ["held by one counting case", "900000002"],
    ["held by no case", "900000009"],
  ])("is not found for a group key %s", async (_, groupKey) => {
    await expect(
      viewDedupeCompareUseCase({ ...command, groupKey }),
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
    expect(findCasesByCaseRefsAndWorkflowCode).not.toHaveBeenCalled();
  });

  it.each(["not-a-page", "cases"])(
    "is not found when the page %s is not a dedupe page",
    async (pageId) => {
      await expect(
        viewDedupeCompareUseCase({ ...command, pageId }),
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(findCasesAtStage).not.toHaveBeenCalled();
    },
  );

  it("is forbidden without the roles for the page's scope stage", async () => {
    const withoutRoles = User.createMock({ appRoles: {} });

    await expect(
      viewDedupeCompareUseCase({ ...command, user: withoutRoles }),
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it("writes a VIEW_DEDUPE_COMPARE SUCCESS audit event", async () => {
    await viewDedupeCompareUseCase(command);

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_COMPARE" }],
        details: expect.objectContaining({
          caseType: "example-grant",
          pageId: "application-checks",
          groupKey: "900000001",
        }),
        security: { pmccode: "0706" },
        segregationRef: `view-dedupe-compare-${user.id}`,
        status: auditStatus.SUCCESS,
      }),
      undefined,
    );
  });

  it("writes a FAILURE audit event when the group is not found", async () => {
    await expect(
      viewDedupeCompareUseCase({ ...command, groupKey: "900000009" }),
    ).rejects.toThrow();

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_COMPARE" }],
        status: auditStatus.FAILURE,
      }),
      null,
    );
  });
});

describe("viewDedupeCompareAuditDataBuilder", () => {
  it("builds an audit payload that passes audit validation", () => {
    const auditData = viewDedupeCompareAuditDataBuilder([command]);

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
