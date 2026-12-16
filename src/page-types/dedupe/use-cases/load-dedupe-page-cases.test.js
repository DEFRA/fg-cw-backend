import Boom from "@hapi/boom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCasesAtStage } from "../../../cases/repositories/case.repository.js";
import { loadCaseTypeWorkflow } from "../../../cases/use-cases/load-case-type-workflow.js";
import { findPage } from "../../../pages/use-cases/find-page.js";
import { getPageRoles } from "../../../pages/use-cases/get-page-roles.js";
import { User } from "../../../users/models/user.js";
import { loadDedupePageCases } from "./load-dedupe-page-cases.js";

vi.mock("../../../cases/use-cases/load-case-type-workflow.js");
vi.mock("../../../cases/repositories/case.repository.js");
vi.mock("../../../pages/use-cases/find-page.js");
vi.mock("../../../pages/use-cases/get-page-roles.js");

const page = {
  pageId: "application-checks",
  scope: {
    phase: "PRE_AWARD",
    stage: "REVIEW",
    excludeStatuses: ["WITHDRAWN"],
  },
};

const workflow = { code: "example-grant" };

const user = User.createMock();

const command = {
  user,
  caseType: "example-grant",
  pageId: "application-checks",
};

describe("loadDedupePageCases", () => {
  beforeEach(() => {
    loadCaseTypeWorkflow.mockResolvedValue(workflow);
    findPage.mockReturnValue(page);
    getPageRoles.mockReturnValue({
      idpRoles: user.idpRoles,
      appRoles: { allOf: ["ROLE_1"], anyOf: [] },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("gives the dedupe page and its counting cases", async () => {
    const cases = [{ _id: "1" }];
    findCasesAtStage.mockResolvedValue(cases);

    const result = await loadDedupePageCases(command);

    expect(result).toEqual({ workflow, page, cases });
    expect(findPage).toHaveBeenCalledWith(
      workflow,
      "application-checks",
      "dedupe",
    );
    expect(getPageRoles).toHaveBeenCalledWith(workflow, page);
    expect(findCasesAtStage).toHaveBeenCalledWith({
      workflowCode: "example-grant",
      phaseCode: "PRE_AWARD",
      stageCode: "REVIEW",
      excludeStatuses: ["WITHDRAWN"],
    });
  });

  it("does not load cases when the page is not found", async () => {
    findPage.mockImplementation(() => {
      throw Boom.notFound("Page not found");
    });

    await expect(loadDedupePageCases(command)).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });

  it("is forbidden without the page's roles, before loading cases", async () => {
    getPageRoles.mockReturnValue({
      idpRoles: user.idpRoles,
      appRoles: { allOf: ["ROLE_OTHER"], anyOf: [] },
    });

    await expect(loadDedupePageCases(command)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(findCasesAtStage).not.toHaveBeenCalled();
  });
});
