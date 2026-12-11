import { describe, expect, it } from "vitest";
import { queryBusy, queryRefused } from "./query-answers.js";

describe("queryRefused", () => {
  it.each([
    "PROTOCOL",
    "INVALID",
    "COLLECTION",
    "OPERATOR",
    "HINT",
    "SORT",
    "LIMITS",
  ])("answers %s as a 400 naming the code alone, logged at info", (code) => {
    const answer = queryRefused(code);

    expect(answer.output.payload).toEqual({
      statusCode: 400,
      reason: "EXPLORE_QUERY_REFUSED",
      refusal: code,
    });
    expect(answer.message).toBe(`EXPLORE_QUERY_REFUSED ${code}`);
    expect(answer.data).toEqual({ logLevel: "info" });
  });
});

describe("queryBusy", () => {
  it("answers a full room as 429, with no refusal", () => {
    const answer = queryBusy();

    expect(answer.output.payload).toEqual({
      statusCode: 429,
      reason: "EXPLORE_QUERY_BUSY",
    });
    expect(answer.message).toBe("EXPLORE_QUERY_BUSY");
    expect(answer.data).toEqual({ logLevel: "info" });
  });
});
