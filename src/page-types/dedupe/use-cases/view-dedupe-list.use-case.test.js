import { validateAuditEvent } from "@defra/fcp-audit-publisher";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workflow } from "../../../cases/models/workflow.js";
import { findCasesAtStage } from "../../../cases/repositories/case.repository.js";
import { loadCaseTypeWorkflow } from "../../../cases/use-cases/load-case-type-workflow.js";
import { auditStatus } from "../../../common/audit-constants.js";
import { writeAuditEvent } from "../../../common/write-audit-event.js";
import { User } from "../../../users/models/user.js";
import {
  createGroupHref,
  viewDedupeListAuditDataBuilder,
  viewDedupeListUseCase,
} from "./view-dedupe-list.use-case.js";

vi.mock("../../../cases/use-cases/load-case-type-workflow.js");
vi.mock("../../../cases/repositories/case.repository.js");
vi.mock("../../../common/write-audit-event.js", () => ({
  writeAuditEvent: vi.fn(),
}));

const status = (code) => ({
  code,
  name: code,
  theme: "INFO",
  description: null,
  interactive: true,
  transitions: [],
});

const applicationChecks = {
  title: "Application checks",
  pageType: "dedupe",
  configuration: {
    content: {
      description: "Applications made against a single business.",
      emptyMessage: "There are no businesses with more than one application.",
      headings: { details: "Checks", assignee: "Who" },
    },
    scope: {
      phase: "PRE_AWARD",
      stage: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    },
    groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
    sort: [{ value: "@.details.sbi", order: "descending" }],
    data: {
      details: {
        sbi: "@.key.sbi",
        businessName:
          "jsonata:@.cases[0].payload.answers.applicant.business.name",
        applicationsCount: "jsonata:$count(@.cases)",
        totalGrantValue:
          "jsonata:'£' & $formatNumber($sum(@.cases.payload.answers.grantAmount), '#,##0')",
      },
    },
    columns: {
      details: [
        { component: "url", text: "SBI @.sbi", href: "@.groupHref" },
        {
          component: "paragraph",
          classes: "govuk-hint govuk-!-margin-bottom-0",
          text: "@.applicationsCount applications, @.totalGrantValue",
        },
      ],
    },
    group: {
      header: [{ component: "heading", text: "Check SBI $.group.key.sbi" }],
      assignedToLabel: "Assigned to",
      data: { caseRef: { text: "@.caseRef" } },
      headings: { caseRef: "Case ID" },
      columns: { caseRef: [{ component: "text", text: "@.text" }] },
    },
  },
};

const defaultRoles = {
  workflowRoles: { allOf: ["ROLE_CASE_TYPE"], anyOf: [] },
  stageRoles: { allOf: ["ROLE_1"], anyOf: [] },
};

// A role level given as undefined leaves requiredRoles out of the definition.
const createWorkflow = (configOverrides = {}, roleOverrides = {}) => {
  const { workflowRoles, phaseRoles, stageRoles } = {
    ...defaultRoles,
    ...roleOverrides,
  };
  const withRoles = (roles) => (roles ? { requiredRoles: roles } : {});

  return Workflow.fromDefinition(
    {
      code: "example-grant",
      requiredRoles: workflowRoles,
      pages: {
        cases: { details: { tabs: {} } },
        "application-checks": {
          ...applicationChecks,
          configuration: {
            ...applicationChecks.configuration,
            ...configOverrides,
          },
        },
      },
      phases: [
        {
          code: "PRE_AWARD",
          name: "Pre award",
          ...withRoles(phaseRoles),
          stages: [
            {
              code: "REVIEW",
              name: "Review",
              description: null,
              taskGroups: [],
              ...withRoles(stageRoles),
              statuses: [status("RECEIVED"), status("WITHDRAWN")],
            },
          ],
        },
      ],
    },
    "1.0.0",
  );
};

const workflow = createWorkflow();

const kase = (id, sbi, grantAmount, createdAt) => ({
  _id: id,
  caseRef: `CASE-${id}`,
  createdAt,
  payload: {
    identifiers: { sbi },
    answers: {
      grantAmount,
      applicant: { business: { name: `Business ${sbi}` } },
    },
  },
});

const user = User.createMock();
const command = {
  user,
  caseType: "example-grant",
  pageId: "application-checks",
};

describe("viewDedupeListUseCase", () => {
  beforeEach(() => {
    writeAuditEvent.mockResolvedValue(undefined);
    loadCaseTypeWorkflow.mockResolvedValue(workflow);
    findCasesAtStage.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("finds the counting cases at the page's scope", async () => {
    await viewDedupeListUseCase(command);

    expect(loadCaseTypeWorkflow).toHaveBeenCalledWith("example-grant");
    expect(findCasesAtStage).toHaveBeenCalledWith({
      workflowCode: "example-grant",
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    });
  });

  it("lists each group of 2 or more cases as a row, sorted as configured", async () => {
    findCasesAtStage.mockResolvedValue([
      kase("1", "900000001", 1000, "2026-01-01T00:00:00.000Z"),
      kase("2", "900000003", 2500, "2026-01-02T00:00:00.000Z"),
      kase("3", "900000001", 250000, "2026-01-03T00:00:00.000Z"),
      kase("4", "900000002", 500, "2026-01-04T00:00:00.000Z"),
      kase("5", "900000003", 7500, "2026-01-05T00:00:00.000Z"),
      kase("6", "900000003", 1000, "2026-01-06T00:00:00.000Z"),
    ]);

    const result = await viewDedupeListUseCase(command);

    expect(result.header).toBeDefined();
    expect(result.data).toEqual({
      caseType: "example-grant",
      page: { id: "application-checks", title: "Application checks" },
      content: {
        description: "Applications made against a single business.",
        emptyMessage: "There are no businesses with more than one application.",
        headings: { details: "Checks", assignee: "Who" },
      },
      table: {
        head: ["Checks"],
        rows: [
          [
            [
              {
                component: "url",
                text: "SBI 900000003",
                href: "/case-types/example-grant/application-checks/groups/900000003",
              },
              {
                component: "paragraph",
                classes: "govuk-hint govuk-!-margin-bottom-0",
                text: "3 applications, £11,000",
              },
            ],
          ],
          [
            [
              {
                component: "url",
                text: "SBI 900000001",
                href: "/case-types/example-grant/application-checks/groups/900000001",
              },
              {
                component: "paragraph",
                classes: "govuk-hint govuk-!-margin-bottom-0",
                text: "2 applications, £251,000",
              },
            ],
          ],
        ],
      },
    });
  });

  it("formats the total grant value as money inside the hint's text", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        data: {
          details: {
            sbi: "@.key.sbi",
            applicationsCount: "jsonata:$count(@.cases)",
            totalGrantValue:
              "jsonata:$sum(@.cases.payload.answers.grantAmount)",
          },
        },
        columns: {
          details: [
            {
              component: "paragraph",
              classes: "govuk-hint govuk-!-margin-bottom-0",
              items: [
                { text: "@.applicationsCount applications, " },
                { text: "@.totalGrantValue", format: "money" },
              ],
            },
          ],
        },
      }),
    );
    findCasesAtStage.mockResolvedValue([
      kase("1", "900000001", 400000, "2026-01-01T00:00:00.000Z"),
      kase("2", "900000001", 11500, "2026-01-02T00:00:00.000Z"),
    ]);

    const { data } = await viewDedupeListUseCase(command);

    expect(data.table.rows).toEqual([
      [
        [
          {
            component: "paragraph",
            classes: "govuk-hint govuk-!-margin-bottom-0",
            items: [{ text: "2 applications, " }, { text: "£411,500" }],
          },
        ],
      ],
    ]);
  });

  it("sorts ascending when configured", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({
        sort: [{ value: "@.details.sbi", order: "ascending" }],
      }),
    );
    findCasesAtStage.mockResolvedValue([
      kase("1", "900000002", 1, "2026-01-01T00:00:00.000Z"),
      kase("2", "900000002", 1, "2026-01-02T00:00:00.000Z"),
      kase("3", "900000001", 1, "2026-01-03T00:00:00.000Z"),
      kase("4", "900000001", 1, "2026-01-04T00:00:00.000Z"),
    ]);

    const { data } = await viewDedupeListUseCase(command);

    expect(data.table.rows.map(([[link]]) => link.text)).toEqual([
      "SBI 900000001",
      "SBI 900000002",
    ]);
  });

  describe("business name from the earliest case", () => {
    const withName = (id, sbi, name, createdAt) => {
      const named = kase(id, sbi, 1000, createdAt);
      named.payload.answers.applicant = name
        ? { business: { name } }
        : undefined;
      return named;
    };

    const nameColumn = {
      columns: {
        details: [{ component: "text", text: "@.businessName" }],
      },
    };

    it("uses the earliest submitted case's business name", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(createWorkflow(nameColumn));
      findCasesAtStage.mockResolvedValue([
        withName("1", "900000001", "Later Farm", "2026-01-02T00:00:00.000Z"),
        withName("2", "900000001", "Earliest Farm", "2026-01-01T00:00:00.000Z"),
      ]);

      const { data } = await viewDedupeListUseCase(command);

      expect(data.table.rows).toEqual([
        [[{ component: "text", text: "Earliest Farm" }]],
      ]);
    });

    it("is empty when the earliest case has no business name", async () => {
      loadCaseTypeWorkflow.mockResolvedValue(createWorkflow(nameColumn));
      findCasesAtStage.mockResolvedValue([
        withName("1", "900000001", null, "2026-01-01T00:00:00.000Z"),
        withName("2", "900000001", "Later Farm", "2026-01-02T00:00:00.000Z"),
      ]);

      const { data } = await viewDedupeListUseCase(command);

      expect(data.table.rows).toEqual([[[{ component: "text", text: "" }]]]);
    });
  });

  it("lists no rows when no value is shared", async () => {
    findCasesAtStage.mockResolvedValue([
      kase("1", "900000001", 1000, "2026-01-01T00:00:00.000Z"),
      kase("2", "900000002", 1000, "2026-01-02T00:00:00.000Z"),
    ]);

    const { data } = await viewDedupeListUseCase(command);

    expect(data.table.rows).toEqual([]);
  });

  it.each([
    ["is not in the workflow", "not-a-page"],
    ["is the case list", "cases"],
  ])("is not found when the page %s", async (_, pageId) => {
    await expect(
      viewDedupeListUseCase({ ...command, pageId }),
    ).rejects.toMatchObject({
      output: { statusCode: 404 },
      message: `Page "${pageId}" not found for case type "example-grant"`,
    });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it("is forbidden when the user lacks the scope stage roles", async () => {
    const withoutRole = User.createMock({ appRoles: {} });

    await expect(
      viewDedupeListUseCase({ ...command, user: withoutRole }),
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it("is forbidden when the user holds only the workflow's role, as the stage's roles replace it", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow(
        {},
        {
          workflowRoles: { allOf: ["ROLE_1"], anyOf: [] },
          stageRoles: { allOf: [], anyOf: ["ROLE_LEAD"] },
        },
      ),
    );

    await expect(viewDedupeListUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it.each([
    ["sets no roles", undefined],
    ["sets empty roles", { allOf: [], anyOf: [] }],
  ])("checks the phase's roles when the stage %s", async (_, stageRoles) => {
    const phaseRoles = (role) => ({ allOf: [role], anyOf: [] });
    const allowed = createWorkflow(
      {},
      { stageRoles, phaseRoles: phaseRoles("ROLE_1") },
    );
    const refused = createWorkflow(
      {},
      { stageRoles, phaseRoles: phaseRoles("ROLE_OTHER") },
    );

    loadCaseTypeWorkflow.mockResolvedValue(allowed);
    await expect(viewDedupeListUseCase(command)).resolves.toBeDefined();

    loadCaseTypeWorkflow.mockResolvedValue(refused);
    await expect(viewDedupeListUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
  });

  it("checks the workflow's roles when neither the stage nor the phase sets any", async () => {
    const workflowRoles = (role) => ({ allOf: [role], anyOf: [] });
    const empty = { allOf: [], anyOf: [] };

    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow(
        {},
        {
          stageRoles: empty,
          phaseRoles: empty,
          workflowRoles: workflowRoles("ROLE_1"),
        },
      ),
    );
    await expect(viewDedupeListUseCase(command)).resolves.toBeDefined();

    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow(
        {},
        {
          stageRoles: empty,
          phaseRoles: empty,
          workflowRoles: workflowRoles("ROLE_OTHER"),
        },
      ),
    );
    await expect(viewDedupeListUseCase(command)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
  });

  it("is forbidden when the user cannot read and write cases", async () => {
    const readOnly = User.createMock({ idpRoles: ["FCP.Casework.Read"] });

    await expect(
      viewDedupeListUseCase({ ...command, user: readOnly }),
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
  });

  it("writes a VIEW_DEDUPE_LIST SUCCESS audit event", async () => {
    await viewDedupeListUseCase(command);

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_LIST" }],
        details: expect.objectContaining({
          caseType: "example-grant",
          pageId: "application-checks",
        }),
        security: { pmccode: "0706" },
        segregationRef: `view-dedupe-list-${user.id}`,
        status: auditStatus.SUCCESS,
      }),
      undefined,
    );
  });

  it("writes a FAILURE audit event when the user is refused", async () => {
    await expect(
      viewDedupeListUseCase({
        ...command,
        user: User.createMock({ appRoles: {} }),
      }),
    ).rejects.toThrow();

    expect(writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: [{ entity: "CASE", action: "VIEW_DEDUPE_LIST" }],
        status: auditStatus.FAILURE,
      }),
      null,
    );
  });
});

describe("viewDedupeListAuditDataBuilder", () => {
  it("builds an audit payload that passes audit validation", () => {
    const auditData = viewDedupeListAuditDataBuilder([command]);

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

describe("createGroupHref", () => {
  it("addresses the group on the frontend, encoding the case type, page id and group key", () => {
    expect(
      createGroupHref({
        caseType: "example grant",
        pageId: "application-checks",
        groupKey: "900000001_A%2F1",
      }),
    ).toBe(
      "/case-types/example%20grant/application-checks/groups/900000001_A%252F1",
    );
  });

  it("leaves a plain group key readable", () => {
    expect(
      createGroupHref({
        caseType: "example-grant",
        pageId: "application-checks",
        groupKey: "900000001_1100000001",
      }),
    ).toBe(
      "/case-types/example-grant/application-checks/groups/900000001_1100000001",
    );
  });
});
