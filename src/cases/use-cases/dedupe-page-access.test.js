import { describe, expect, it, vi } from "vitest";
import { IdpRoles } from "../../users/models/idp-roles.js";
import { createDedupePageAccess } from "./dedupe-page-access.js";

describe("createDedupePageAccess", () => {
  it("needs ReadWrite and the roles that apply at the page's scope", () => {
    const roles = { allOf: ["ROLE_REVIEW"], anyOf: [] };
    const workflow = { getApplicableRoles: vi.fn().mockReturnValue(roles) };
    const page = { scope: { phase: "PRE_AWARD", stage: "REVIEW" } };

    expect(createDedupePageAccess(workflow, page)).toEqual({
      idpRoles: [IdpRoles.ReadWrite],
      appRoles: roles,
    });
    expect(workflow.getApplicableRoles).toHaveBeenCalledWith({
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
    });
  });
});
