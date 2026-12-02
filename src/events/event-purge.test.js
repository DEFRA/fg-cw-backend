import { describe, expect, it } from "vitest";
import { config } from "../common/config.js";
import {
  OTHER,
  PURGED,
  PURGE_NOTE_MAX_LENGTH,
  PURGE_REASON_CODES,
  purgeConflict,
  purgeUpdate,
} from "./event-purge.js";
import { append, DEAD_LETTER } from "./event-history.js";
import { REDRIVABLE_STATUSES, redriveConflict } from "./event-redrive.js";
import { nextRevision } from "./payload-revision.js";

const ID = "665f1c2e9a1b2c3d4e5f6a7b";
const AT = "2026-06-16T10:00:00.000Z";
const RETENTION_DAYS = config.get("events.retentionDays");
const DAY_MS = 86_400_000;

const aPurge = (overrides = {}) => ({
  at: AT,
  by: "ada",
  reasonCode: "BROKEN_PAYLOAD",
  note: "the payload has no caseRef",
  ...overrides,
});

describe("purge reason codes", () => {
  it("is the fixed set the admin offers, with OTHER last", () => {
    expect(PURGE_REASON_CODES).toEqual([
      "BROKEN_PAYLOAD",
      "SENT_IN_ERROR",
      OTHER,
    ]);
  });

  it("caps a note at 500 characters, so nobody pastes a payload into it", () => {
    expect(PURGE_NOTE_MAX_LENGTH).toBe(500);
  });

  it("purges from DEAD_LETTER and redrives back out of PURGED", () => {
    expect(DEAD_LETTER).toBe("DEAD_LETTER");
    expect(REDRIVABLE_STATUSES).toContain(PURGED);
  });
});

describe("purgeUpdate", () => {
  // Purging is not redaction: the payload is what makes a redrive possible.
  it("touches nothing but the status, the deadline, the revision and the history", () => {
    expect(purgeUpdate(aPurge())).toEqual([
      {
        $set: {
          status: PURGED,
          expireAt: new Date(Date.parse(AT) + RETENTION_DAYS * DAY_MS),
          payloadRevision: nextRevision,
          history: append({
            kind: "purged",
            at: AT,
            by: "ada",
            reasonCode: "BROKEN_PAYLOAD",
            note: "the payload has no caseRef",
          }),
        },
      },
    ]);
  });

  // A TTL index silently ignores anything else, so a string is never deleted.
  it("writes the deletion date as a BSON Date, not a string", () => {
    expect(purgeUpdate(aPurge())[0].$set.expireAt).toBeInstanceOf(Date);
  });
});

describe("purgeConflict", () => {
  it("is a 409", () => {
    expect(purgeConflict("Inbox", ID, "COMPLETED").output.statusCode).toBe(409);
  });

  it("puts the current status in the body", () => {
    expect(purgeConflict("Inbox", ID, "COMPLETED").output.payload.status).toBe(
      "COMPLETED",
    );
  });

  it("names the box, the id and the status a purge needs", () => {
    expect(
      purgeConflict("Outbox", ID, "PUBLISHED").output.payload.message,
    ).toBe(`Outbox event "${ID}" is PUBLISHED, not DEAD_LETTER`);
  });

  it("has the same body shape as a redrive conflict", () => {
    const purged = purgeConflict("Inbox", ID, "COMPLETED").output.payload;
    const redriven = redriveConflict("Inbox", ID, "COMPLETED").output.payload;

    expect(Object.keys(purged).sort()).toEqual(Object.keys(redriven).sort());
    expect(purged.statusCode).toBe(redriven.statusCode);
    expect(purged.error).toBe(redriven.error);
  });
});
