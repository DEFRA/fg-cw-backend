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
  downloadDedupeCompareAuditDataBuilder,
  downloadDedupeCompareUseCase,
} from "./download-dedupe-compare.use-case.js";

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

const csv = {
  filename: "compare-sbi-{groupKey}.csv",
  caseColumnHeading: "Case {caseRef}",
};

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
            csv,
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

const fullCase = (props) => ({
  ...countingCase(props),
  supplementaryData: {},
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

describe("downloadDedupeCompareUseCase", () => {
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

  it("returns a CSV with the BOM, header row and data rows", async () => {
    const { content } = await downloadDedupeCompareUseCase(command);

    expect(content.charCodeAt(0)).toBe(0xfeff);
    expect(content).toContain(
      '"Section","Question","Case CASE-1","Case CASE-4","Case CASE-3"',
    );
    expect(content).toContain('"Costs","Grant","£1,000","£4,000","£3,000"');
    expect(content).toContain(
      '"Costs","Status","Application received","Application received","Application received"',
    );
  });

  it("fills the filename from the group key", async () => {
    const { filename } = await downloadDedupeCompareUseCase(command);

    expect(filename).toBe("compare-sbi-900000001.csv");
  });

  it("keeps a compound group key URI-encoded in the filename", async () => {
    const withReference = (kase) => ({
      ...kase,
      payload: { ...kase.payload, reference: 'A/1 "x"' },
    });
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        groupBy: [
          { label: "SBI", value: "$case.payload.identifiers.sbi" },
          { label: "Reference", value: "$case.payload.reference" },
        ],
      }),
    );
    findCasesAtStage.mockResolvedValue(
      cases.map(countingCase).map(withReference),
    );

    const { filename } = await downloadDedupeCompareUseCase({
      ...command,
      groupKey: "900000001_A%2F1%20%22x%22",
    });

    expect(filename).toBe("compare-sbi-900000001_A%2F1%20%22x%22.csv");
  });

  const oneRow = (row, table = {}) => ({
    content: [
      {
        component: "comparison-table",
        columnsRef: "$.cases[*]",
        columnHeading: "Case @.caseRef",
        sections: [{ title: "Details", rows: [row] }],
        ...table,
      },
    ],
  });
  const missingAnswer = { label: "Missing", text: "@.payload.missing" };

  it("shows Not asked for a missing answer by default", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ compare: oneRow(missingAnswer) }),
    );

    const { content } = await downloadDedupeCompareUseCase(command);

    expect(content).toContain(
      '"Details","Missing","Not asked","Not asked","Not asked"',
    );
  });

  it("uses the csv block's fixed columns and empty value", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        compare: oneRow(missingAnswer, { emptyValue: "Not asked" }),
        csv: { ...csv, fixedColumns: ["Area", "Field"], emptyValue: "N/A" },
      }),
    );

    const { content } = await downloadDedupeCompareUseCase(command);

    expect(content).toContain('"Area","Field","Case CASE-1"');
    expect(content).toContain('"Details","Missing","N/A","N/A","N/A"');
  });

  it("heads the case columns from the csv block, whatever the page's table says", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        compare: oneRow(missingAnswer, {
          columnHeading: "Application @.caseRef (@.statusName)",
        }),
        csv: { ...csv, caseColumnHeading: "Ref {caseRef}" },
      }),
    );

    const { content } = await downloadDedupeCompareUseCase(command);

    expect(content).toContain(
      '"Section","Question","Ref CASE-1","Ref CASE-4","Ref CASE-3"',
    );
  });

  it("puts each item of a list answer on its own line in one cell", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        compare: oneRow({
          label: "Sources",
          text: "jsonata:['River', 'Well']",
        }),
      }),
    );

    const { content } = await downloadDedupeCompareUseCase(command);

    expect(content).toContain(
      '"Details","Sources","River\nWell","River\nWell","River\nWell"',
    );
  });

  it("is not found when the page has no csv config", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(createWorkflow({ csv: undefined }));

    await expect(downloadDedupeCompareUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 404 },
      message: expect.stringContaining("has no CSV download"),
    });
  });

  it("is not found when the page has no compare config", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ compare: undefined, csv: undefined }),
    );

    await expect(downloadDedupeCompareUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 404 },
      message: expect.stringContaining("has no compare page"),
    });
  });

  it("is not found for a group key held by no case", async () => {
    await expect(
      downloadDedupeCompareUseCase({ ...command, groupKey: "900000009" }),
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });

  it("is forbidden without the roles for the page's scope stage", async () => {
    const withoutRoles = User.createMock({ appRoles: {} });

    await expect(
      downloadDedupeCompareUseCase({ ...command, user: withoutRoles }),
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
  });

  it("writes a DOWNLOAD_DEDUPE_COMPARE SUCCESS audit event", async () => {
    await downloadDedupeCompareUseCase(command);

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "DOWNLOAD_DEDUPE_COMPARE" }],
        details: expect.objectContaining({
          caseType: "example-grant",
          pageId: "application-checks",
          groupKey: "900000001",
        }),
        security: { pmccode: "0706" },
        segregationRef: `download-dedupe-compare-${user.id}`,
        status: auditStatus.SUCCESS,
      }),
      undefined,
    );
  });

  it("writes a FAILURE audit event when the group is not found", async () => {
    await expect(
      downloadDedupeCompareUseCase({ ...command, groupKey: "900000009" }),
    ).rejects.toThrow();

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "DOWNLOAD_DEDUPE_COMPARE" }],
        status: auditStatus.FAILURE,
      }),
      null,
    );
  });
});

describe("downloadDedupeCompareAuditDataBuilder", () => {
  it("builds an audit payload that passes audit validation", () => {
    const auditData = downloadDedupeCompareAuditDataBuilder([command]);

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
