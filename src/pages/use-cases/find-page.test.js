import { describe, expect, it } from "vitest";
import { DedupePage } from "../../page-types/dedupe/models/dedupe-page.js";
import { findPage } from "./find-page.js";

const dedupeDefinition = {
  title: "Application checks",
  pageType: "dedupe",
  configuration: { scope: { phase: "PRE_AWARD", stage: "REVIEW" } },
};

const workflow = {
  code: "example-grant",
  pages: {
    cases: { details: { tabs: {} }, pageType: "dedupe" },
    "application-checks": dedupeDefinition,
  },
};

describe("findPage", () => {
  it("builds the page of the given type", () => {
    const page = findPage(workflow, "application-checks", "dedupe");

    expect(page).toBeInstanceOf(DedupePage);
    expect(page).toEqual(
      expect.objectContaining({
        pageId: "application-checks",
        title: "Application checks",
      }),
    );
  });

  it.each([
    ["an unknown page id", "missing", "dedupe"],
    ["the case list", "cases", "dedupe"],
    ["an inherited key", "toString", "dedupe"],
    ["a page of another type", "application-checks", "ranking"],
    ["an inherited page type", "application-checks", "toString"],
  ])("finds no page for %s", (_, pageId, pageType) => {
    expect(() => findPage(workflow, pageId, pageType)).toThrow(
      expect.objectContaining({
        message: `Page "${pageId}" not found for case type "example-grant"`,
        output: expect.objectContaining({ statusCode: 404 }),
      }),
    );
  });

  it("finds no page in a workflow without pages", () => {
    expect(() =>
      findPage({ code: "example-grant" }, "application-checks", "dedupe"),
    ).toThrow('Page "application-checks" not found');
  });
});
