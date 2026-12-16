import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCaseTypeWorkflow } from "../../cases/use-cases/load-case-type-workflow.js";
import { DedupePage } from "../../page-types/dedupe/models/dedupe-page.js";
import { User } from "../../users/models/user.js";
import { findPageLinks } from "./find-page-links.js";

vi.mock("../../cases/use-cases/load-case-type-workflow.js");

const dedupePage = DedupePage.from("application-checks", {
  title: "Application checks",
  configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" } },
});

const workflowRequiring = (allOf) => ({
  typedPages: () => [dedupePage],
  getApplicableRoles: () => ({ allOf, anyOf: [] }),
});

describe("findPageLinks", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists the pages the user has the scope stage roles for", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockResolvedValue(workflowRequiring(["ROLE_1"]));

    const links = await findPageLinks({
      user,
      caseType: "water-management",
    });

    expect(loadCaseTypeWorkflow).toHaveBeenCalledWith("water-management");
    expect(links).toEqual([
      { id: "application-checks", title: "Application checks" },
    ]);
  });

  it("leaves out a page the user lacks the roles for", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockResolvedValue(workflowRequiring(["ROLE_OTHER"]));

    await expect(
      findPageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
  });

  it("lists none when the case type has no pages", async () => {
    const user = User.createMock();
    const workflow = {
      typedPages: () => [],
      getApplicableRoles: vi.fn(),
    };
    loadCaseTypeWorkflow.mockResolvedValue(workflow);

    await expect(
      findPageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
    expect(workflow.getApplicableRoles).not.toHaveBeenCalled();
  });

  it("lists none when the workflow cannot be loaded", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockRejectedValue(new Error("S3 unavailable"));

    await expect(
      findPageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
  });
});
