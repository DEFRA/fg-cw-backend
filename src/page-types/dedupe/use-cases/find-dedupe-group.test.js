import { describe, expect, it, vi } from "vitest";
import { findDedupeGroup } from "./find-dedupe-group.js";

const cases = [{ caseRef: "CASE-1" }, { caseRef: "CASE-2" }];

describe("findDedupeGroup", () => {
  it("gives the page's group for the key", () => {
    const group = { groupKey: "900000001", cases };
    const page = { pageId: "checks", findGroup: vi.fn(() => group) };

    expect(findDedupeGroup({ page, cases, groupKey: "900000001" })).toBe(group);
    expect(page.findGroup).toHaveBeenCalledWith(cases, "900000001");
  });

  it("is not found when the page has no group for the key", () => {
    const page = { pageId: "checks", findGroup: () => null };

    expect(() =>
      findDedupeGroup({ page, cases, groupKey: "900000009" }),
    ).toThrow(
      expect.objectContaining({
        message: 'Group "900000009" not found for page "checks"',
        output: expect.objectContaining({ statusCode: 404 }),
      }),
    );
  });
});
