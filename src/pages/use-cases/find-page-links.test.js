import { afterEach, describe, expect, it, vi } from "vitest";
import { Workflow } from "../../cases/models/workflow.js";
import { loadCaseTypeWorkflow } from "../../cases/use-cases/load-case-type-workflow.js";
import { User } from "../../users/models/user.js";
import { findPageLinks } from "./find-page-links.js";

vi.mock("../../cases/use-cases/load-case-type-workflow.js");

const roles = (allOf) => ({ allOf, anyOf: [] });

const dedupePage = {
  title: "Application checks",
  pageType: "dedupe",
  configuration: {
    content: {
      description: "Groups of applications from the same business.",
      emptyMessage: "There are no applications to check.",
      headings: { details: "Business", assignee: "Who" },
    },
    scope: { phase: "PRE_AWARD", stage: "REVIEW" },
    groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
    data: { details: { sbi: "@.key.sbi" } },
    columns: { details: [{ component: "text", text: "@.sbi" }] },
    group: {
      header: [{ component: "heading", text: "Check SBI $.group.key.sbi" }],
      assignedToLabel: "Assigned to",
      data: { caseRef: { text: "@.caseRef" } },
      headings: { caseRef: "Case ID" },
      columns: { caseRef: [{ component: "text", text: "@.text" }] },
    },
  },
};

const createWorkflow = ({
  workflowRoles = roles([]),
  stageRoles,
  pages = { "application-checks": dedupePage },
} = {}) =>
  Workflow.fromDefinition(
    {
      code: "water-management",
      requiredRoles: workflowRoles,
      pages: { cases: { details: { tabs: {} } }, ...pages },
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
              ...(stageRoles && { requiredRoles: stageRoles }),
              statuses: [
                {
                  code: "RECEIVED",
                  name: "Received",
                  theme: "INFO",
                  description: null,
                  interactive: true,
                  transitions: [],
                },
              ],
            },
          ],
        },
      ],
    },
    "1.0.0",
  );

const user = User.createMock();
const command = { user, caseType: "water-management" };

describe("findPageLinks", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists a page the user has the scope stage roles for", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ stageRoles: roles(["ROLE_1"]) }),
    );

    await expect(findPageLinks(command)).resolves.toEqual([
      { id: "application-checks", title: "Application checks" },
    ]);
    expect(loadCaseTypeWorkflow).toHaveBeenCalledWith("water-management");
  });

  it("leaves out a page the user lacks the scope stage roles for", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ stageRoles: roles(["ROLE_OTHER"]) }),
    );

    await expect(findPageLinks(command)).resolves.toEqual([]);
  });

  it("uses the case type's roles when the scope stage sets none", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(
      createWorkflow({ workflowRoles: roles(["ROLE_OTHER"]) }),
    );

    await expect(findPageLinks(command)).resolves.toEqual([]);
  });

  it("leaves out every page for a user without the ReadWrite IdP role", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(createWorkflow());

    await expect(
      findPageLinks({ ...command, user: User.createMock({ idpRoles: [] }) }),
    ).resolves.toEqual([]);
  });

  it("lists none when the case type has no pages", async () => {
    loadCaseTypeWorkflow.mockResolvedValue(createWorkflow({ pages: {} }));

    await expect(findPageLinks(command)).resolves.toEqual([]);
  });

  it("lists none when the workflow cannot be loaded", async () => {
    loadCaseTypeWorkflow.mockRejectedValue(new Error("S3 unavailable"));

    await expect(findPageLinks(command)).resolves.toEqual([]);
  });

  it("does not hide a page whose roles cannot be read", async () => {
    const workflow = createWorkflow();
    vi.spyOn(workflow, "typedPages").mockReturnValue([
      { pageId: "unscoped", title: "Unscoped" },
    ]);
    loadCaseTypeWorkflow.mockResolvedValue(workflow);

    await expect(findPageLinks(command)).rejects.toThrow(TypeError);
  });
});
