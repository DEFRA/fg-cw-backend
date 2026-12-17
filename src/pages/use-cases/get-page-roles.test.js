import { describe, expect, it, vi } from "vitest";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { getPageRoles } from "./get-page-roles.js";

describe("getPageRoles", () => {
  it("needs ReadWrite and the roles that apply at the page's scope", () => {
    const roles = { allOf: ["ROLE_REVIEW"], anyOf: [] };
    const workflow = { getApplicableRoles: vi.fn().mockReturnValue(roles) };
    const page = { scope: { phase: "PRE_AWARD", stage: "REVIEW" } };

    expect(getPageRoles(workflow, page)).toEqual({
      idpRoles: [IdpRoles.ReadWrite],
      appRoles: roles,
    });
    expect(workflow.getApplicableRoles).toHaveBeenCalledWith({
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
    });
  });
});
