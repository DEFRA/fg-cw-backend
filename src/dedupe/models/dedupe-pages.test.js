import { describe, expect, it } from "vitest";
import {
  DedupePage,
  changesGroups,
  commandOf,
  resolvePage,
  segmentsFor,
} from "./dedupe-pages.js";

describe("dedupe pages", () => {
  it.each([
    [[], DedupePage.LIST, null],
    [["assign"], DedupePage.ASSIGN, null],
    [["issues", "abc"], DedupePage.GROUP, "abc"],
    [["issues", "abc", "contact"], DedupePage.CONTACT, "abc"],
    [["issues", "abc", "complete"], DedupePage.COMPLETE, "abc"],
    [["issues", "abc", "compare"], DedupePage.COMPARE, "abc"],
    [["issues", "abc", "compare.csv"], DedupePage.CSV, "abc"],
  ])("resolves %j and builds it back", (segments, page, token) => {
    expect(resolvePage(segments)).toEqual({ page, token });
    expect(segmentsFor(page, token)).toEqual(segments);
  });

  it.each([
    [["issues"]],
    [["assign", "extra"]],
    [["issues", "abc", "history"]],
    [["issues", "abc", "contact", "extra"]],
    [["groups", "abc"]],
  ])("does not resolve %j", (segments) => {
    expect(resolvePage(segments)).toBeNull();
  });

  it("knows which pages run a command and which change groups", () => {
    expect(commandOf(DedupePage.CONTACT)).toBe("contact");
    expect(commandOf(DedupePage.COMPARE)).toBeNull();
    expect(changesGroups(DedupePage.COMPLETE)).toBe(true);
    expect(changesGroups(DedupePage.COMPARE)).toBe(false);
  });

  it("needs a group key below a group", () => {
    expect(() => segmentsFor(DedupePage.CONTACT)).toThrow("needs a group key");
  });
});
