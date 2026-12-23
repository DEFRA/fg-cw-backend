import { describe, expect, it } from "vitest";
import {
  createCompareCsvHref,
  createCompareHref,
  createDedupePagePath,
  createGroupHref,
} from "./dedupe-page-paths.js";

describe("createDedupePagePath", () => {
  it("builds a list page path", () => {
    expect(
      createDedupePagePath({ caseType: "water-management", pageId: "checks" }),
    ).toBe("/case-types/water-management/checks");
  });

  it("encodes path segments", () => {
    expect(createDedupePagePath({ caseType: "a/b", pageId: "c d" })).toBe(
      "/case-types/a%2Fb/c%20d",
    );
  });
});

describe("createGroupHref", () => {
  it("appends the encoded group key after the list path", () => {
    expect(
      createGroupHref({
        caseType: "water-management",
        pageId: "checks",
        groupKey: "900000001",
      }),
    ).toBe("/case-types/water-management/checks/groups/900000001");
  });

  it("encodes the group key so the route parameter decodes back to it", () => {
    expect(
      createGroupHref({
        caseType: "water-management",
        pageId: "checks",
        groupKey: "900000001_A%2F1",
      }),
    ).toBe("/case-types/water-management/checks/groups/900000001_A%252F1");
  });
});

describe("createCompareHref", () => {
  it("appends compare to the group href, encoding the group key the same way", () => {
    expect(
      createCompareHref({
        caseType: "water-management",
        pageId: "checks",
        groupKey: "900000001_A%2F1",
      }),
    ).toBe(
      "/case-types/water-management/checks/groups/900000001_A%252F1/compare",
    );
  });
});

describe("createCompareCsvHref", () => {
  it("appends compare.csv to the group href, encoding the group key the same way", () => {
    expect(
      createCompareCsvHref({
        caseType: "water-management",
        pageId: "checks",
        groupKey: "900000001_A%2F1",
      }),
    ).toBe(
      "/case-types/water-management/checks/groups/900000001_A%252F1/compare.csv",
    );
  });
});
