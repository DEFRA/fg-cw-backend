import { describe, expect, it } from "vitest";
import {
  append,
  claimExpiredUpdate,
  completedSave,
  deadLetterUpdate,
  DEAD_LETTER,
  editedEntry,
  failedSave,
  historyOf,
  purgedEntry,
  redrivenEntry,
  saveUpdate,
  TERMINAL_STATUSES,
} from "./event-history.js";

const AT = "2026-06-16T10:00:00.000Z";

const failed = (error, dies = false) => failedSave(error, { at: AT, dies });

describe("TERMINAL_STATUSES", () => {
  it("is every status the pollers leave alone", () => {
    expect(TERMINAL_STATUSES).toEqual([DEAD_LETTER, "COMPLETED", "PURGED"]);
  });
});

describe("failedSave", () => {
  it("records the failure and its attempt", () => {
    const error = new TypeError("boom");

    expect(failed(error)).toEqual({
      state: {
        status: "FAILED",
        lastError: { name: "TypeError", message: "boom" },
        errorKey: "TypeError: boom",
        completionDate: null,
        expireAt: null,
        claimedBy: null,
        claimExpiresAt: null,
      },
      inc: { completionAttempts: 1 },
      entries: [
        {
          kind: "attempt",
          at: AT,
          name: "TypeError",
          message: "boom",
          stack: error.stack,
        },
      ],
    });
  });

  it("records the death at the attempt's instant", () => {
    const { state, entries } = failed(new Error("boom"), true);

    expect(state.status).toBe(DEAD_LETTER);
    expect(entries).toEqual([
      expect.objectContaining({ kind: "attempt", at: AT }),
      { kind: "dead-lettered", at: AT },
    ]);
  });

  it("cuts the message and the stack", () => {
    const { state, entries } = failed(
      Object.assign(new Error("x".repeat(2000)), { stack: "y".repeat(9000) }),
    );

    expect(state.lastError.message).toHaveLength(1024);
    expect(entries[0].message).toHaveLength(1024);
    expect(entries[0].stack).toHaveLength(4096);
  });

  it("takes a thrown string as the message", () => {
    expect(failed("boom").entries[0]).toMatchObject({
      name: "Error",
      message: "boom",
      stack: null,
    });
  });

  it("stores a name that is not a string as text", () => {
    const { state, entries } = failed({ name: 42, message: "boom" });

    expect(state.lastError.name).toBe("42");
    expect(entries[0].name).toBe("42");
  });

  it.each([undefined, null, "", 0])(
    "records a falsy error as an attempt: %o",
    (error) => {
      const { state, entries } = failed(error);

      expect(state).toMatchObject({
        lastError: { name: "Error", message: "" },
        errorKey: "Error",
      });
      expect(entries).toEqual([
        { kind: "attempt", at: AT, name: "Error", message: "", stack: null },
      ]);
    },
  );
});

describe("saveUpdate", () => {
  it("counts a failure once, with its entries", () => {
    const save = failed(new Error("boom"), true);

    expect(saveUpdate(save)).toEqual({
      $set: save.state,
      $push: { history: { $each: save.entries } },
      $inc: { completionAttempts: 1 },
    });
  });

  it("writes a completion's state alone", () => {
    const expireAt = new Date("2026-09-14T10:00:00.000Z");

    expect(saveUpdate(completedSave({ at: AT, expireAt }))).toEqual({
      $set: {
        status: "COMPLETED",
        completionDate: AT,
        expireAt,
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
  });
});

describe("claimExpiredUpdate", () => {
  it("counts the expiry as a failed attempt", () => {
    const failure = {
      name: "ClaimExpired",
      message: "claim expired before completion",
    };

    expect(claimExpiredUpdate("FAILED", AT)).toEqual({
      $set: {
        status: "FAILED",
        lastError: failure,
        errorKey: "ClaimExpired: claim expired before completion",
        completionDate: null,
        claimedBy: null,
        claimExpiresAt: null,
      },
      $push: { history: { kind: "attempt", at: AT, ...failure, stack: null } },
      $inc: { completionAttempts: 1 },
    });
  });
});

describe("deadLetterUpdate", () => {
  it("appends the death, keeping a recorded error's key", () => {
    expect(deadLetterUpdate(AT)).toEqual([
      {
        $set: {
          status: DEAD_LETTER,
          errorKey: { $ifNull: ["$errorKey", "No error recorded"] },
          claimedBy: null,
          claimExpiresAt: null,
          history: append({ kind: "dead-lettered", at: AT }),
        },
      },
    ]);
  });
});

describe("the operator entries", () => {
  it("hold only their own fields", () => {
    expect(redrivenEntry({ at: AT, by: null, extra: 1 })).toEqual({
      kind: "redriven",
      at: AT,
      by: null,
    });
    expect(
      purgedEntry({ at: AT, by: "ada", reasonCode: "OTHER", note: "why" }),
    ).toEqual({
      kind: "purged",
      at: AT,
      by: "ada",
      reasonCode: "OTHER",
      note: "why",
    });
    expect(editedEntry({ at: AT, by: "ada", note: "why" })).toEqual({
      kind: "payload-edited",
      at: AT,
      by: "ada",
      note: "why",
    });
  });
});

describe("historyOf", () => {
  it("reads an absent history as empty", () => {
    expect(historyOf({})).toEqual([]);
  });

  it("reads a stored one as it is", () => {
    const history = [{ kind: "dead-lettered", at: AT }];

    expect(historyOf({ history })).toBe(history);
  });

  it.each([null, {}, "x"])("throws on %o", (history) => {
    expect(() => historyOf({ history })).toThrow(TypeError);
  });
});
