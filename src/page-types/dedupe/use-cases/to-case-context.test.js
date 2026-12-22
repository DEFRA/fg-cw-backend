import Boom from "@hapi/boom";
import { describe, expect, it, vi } from "vitest";
import { toCaseContext } from "./to-case-context.js";

const kase = {
  _id: "6a1b2c3d/4e",
  caseRef: "CASE-1",
  position: { statusCode: "RECEIVED" },
  payload: { answers: { grantAmount: 1000 } },
};

const workflowWith = (getStatus) => ({ getStatus: vi.fn(getStatus) });

describe("toCaseContext", () => {
  it("adds the case's link and status name and theme to the case", () => {
    const workflow = workflowWith(() => ({
      name: "Application received",
      theme: "NEUTRAL",
    }));

    expect(toCaseContext(workflow, kase)).toEqual({
      ...kase,
      caseHref: "/cases/6a1b2c3d%2F4e",
      statusName: "Application received",
      statusTheme: "NEUTRAL",
    });
    expect(workflow.getStatus).toHaveBeenCalledWith(kase.position);
  });

  it("gives a status the workflow does not have as unknown", () => {
    const workflow = workflowWith(() => {
      throw Boom.notFound("Status not found");
    });

    expect(toCaseContext(workflow, kase)).toMatchObject({
      statusName: "Unknown",
      statusTheme: null,
    });
  });

  it("rethrows an error other than not found", () => {
    const workflow = workflowWith(() => {
      throw new Error("unexpected failure");
    });

    expect(() => toCaseContext(workflow, kase)).toThrow("unexpected failure");
  });
});
