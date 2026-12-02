import { describe, expect, it } from "vitest";
import { payloadRevisionOf } from "./payload-revision.js";

describe("payloadRevisionOf", () => {
  it("reads an absent revision as 0", () => {
    expect(payloadRevisionOf({})).toBe(0);
  });

  it("reads a stored one as it is", () => {
    expect(payloadRevisionOf({ payloadRevision: 3 })).toBe(3);
  });

  it.each([null, "1", 1.5, {}])("throws on %o", (payloadRevision) => {
    expect(() => payloadRevisionOf({ payloadRevision })).toThrow(TypeError);
  });
});
