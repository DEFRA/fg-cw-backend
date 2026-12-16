import { afterEach, describe, expect, it, vi } from "vitest";
import { findCurrent } from "../repositories/config-version.repository.js";
import { loadCaseTypeWorkflow } from "./load-case-type-workflow.js";
import { resolveCurrentWorkflowUseCase } from "./resolve-current-workflow.use-case.js";

vi.mock("../repositories/config-version.repository.js");
vi.mock("./resolve-current-workflow.use-case.js");

describe("loadCaseTypeWorkflow", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads the workflow of the case type's current config version", async () => {
    const workflow = { code: "water-management" };
    findCurrent.mockResolvedValue({ version: "1.2.0" });
    resolveCurrentWorkflowUseCase.mockResolvedValue({ workflow });

    await expect(loadCaseTypeWorkflow("water-management")).resolves.toBe(
      workflow,
    );
    expect(findCurrent).toHaveBeenCalledWith("water-management");
    expect(resolveCurrentWorkflowUseCase).toHaveBeenCalledWith(
      "water-management",
      "1.2.0",
    );
  });

  it("is not found when the case type has no current config version", async () => {
    findCurrent.mockResolvedValue(null);

    await expect(loadCaseTypeWorkflow("missing")).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 404 },
      message: 'Case type "missing" not found',
    });
    expect(resolveCurrentWorkflowUseCase).not.toHaveBeenCalled();
  });

  it("is not found when the version resolves to no workflow", async () => {
    findCurrent.mockResolvedValue({ version: "1.2.0" });
    resolveCurrentWorkflowUseCase.mockResolvedValue({ workflow: null });

    await expect(
      loadCaseTypeWorkflow("water-management"),
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });
});
