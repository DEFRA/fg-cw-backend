import { afterEach, describe, expect, it, vi } from "vitest";
import { User } from "../../users/models/user.js";
import { DedupePage } from "../models/dedupe-page.js";
import { findDedupePageLinks } from "./find-dedupe-page-links.js";
import { loadCaseTypeWorkflow } from "./load-case-type-workflow.js";

vi.mock("./load-case-type-workflow.js");

const dedupePage = DedupePage.from("application-checks", {
  title: "Application checks",
  configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" } },
});

const workflowRequiring = (allOf) => ({
  dedupePages: () => [dedupePage],
  getApplicableRoles: () => ({ allOf, anyOf: [] }),
});

describe("findDedupePageLinks", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists the dedupe pages the user has the scope stage roles for", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockResolvedValue(workflowRequiring(["ROLE_1"]));

    const links = await findDedupePageLinks({
      user,
      caseType: "water-management",
    });

    expect(loadCaseTypeWorkflow).toHaveBeenCalledWith("water-management");
    expect(links).toEqual([
      { id: "application-checks", title: "Application checks" },
    ]);
  });

  it("leaves out a dedupe page the user lacks the roles for", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockResolvedValue(workflowRequiring(["ROLE_OTHER"]));

    await expect(
      findDedupePageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
  });

  it("lists none when the case type has no dedupe page", async () => {
    const user = User.createMock();
    const workflow = {
      dedupePages: () => [],
      getApplicableRoles: vi.fn(),
    };
    loadCaseTypeWorkflow.mockResolvedValue(workflow);

    await expect(
      findDedupePageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
    expect(workflow.getApplicableRoles).not.toHaveBeenCalled();
  });

  it("lists none when the workflow cannot be loaded", async () => {
    const user = User.createMock();
    loadCaseTypeWorkflow.mockRejectedValue(new Error("S3 unavailable"));

    await expect(
      findDedupePageLinks({ user, caseType: "water-management" }),
    ).resolves.toEqual([]);
  });
});
