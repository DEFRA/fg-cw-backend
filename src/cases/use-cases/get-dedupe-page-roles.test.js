import { describe, expect, it, vi } from "vitest";
import { getDedupePageRoles } from "./get-dedupe-page-roles.js";

describe("getDedupePageRoles", () => {
  it("uses the roles that apply at the page's scope phase and stage", () => {
    const roles = { allOf: ["ROLE_REVIEW"], anyOf: [] };
    const workflow = { getApplicableRoles: vi.fn().mockReturnValue(roles) };
    const page = {
      configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" } },
    };

    expect(getDedupePageRoles(workflow, page)).toBe(roles);
    expect(workflow.getApplicableRoles).toHaveBeenCalledWith({
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
    });
  });
});
