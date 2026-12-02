import { Decimal128, Long, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../common/config.js";
import { toDetailDocument } from "./event-detail.js";

const objectId = new ObjectId("665f1c2e9a1b2c3d4e5f6a7b");

const aDoc = (overrides = {}) => ({
  _id: objectId,
  messageId: "msg-1",
  status: "DEAD_LETTER",
  completionAttempts: 5,
  traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  publicationDate: new Date("2026-06-16T10:00:01.000Z"),
  completionDate: null,
  expireAt: null,
  eventType: "CaseCreate",
  event: {
    id: "evt-1",
    type: "cloud.defra.prd.fg-gas-backend.case.create.new",
    data: { clientRef: "REF-1", nested: { deep: true } },
  },
  ...overrides,
});

describe("toDetailDocument", () => {
  it("returns the full event payload verbatim", () => {
    const doc = aDoc();

    expect(toDetailDocument(doc, 5, "inbox").event).toEqual(doc.event);
  });

  it("returns the payload's nested data untouched", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").event.data).toEqual({
      clientRef: "REF-1",
      nested: { deep: true },
    });
  });

  it("renders _id as a hex string", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox")._id).toBe(
      "665f1c2e9a1b2c3d4e5f6a7b",
    );
  });

  it("converts top-level Date values to ISO strings", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").publicationDate).toBe(
      "2026-06-16T10:00:01.000Z",
    );
  });

  it("leaves top-level ISO strings alone", () => {
    const publicationDate = "2026-06-16T10:00:00.000Z";

    expect(
      toDetailDocument(aDoc({ publicationDate }), 5, "inbox").publicationDate,
    ).toBe(publicationDate);
  });

  it("leaves nulls as null", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").completionDate).toBeNull();
  });

  it("stamps maxAttempts", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").maxAttempts).toBe(5);
  });

  it("does not mutate the document it was given", () => {
    const doc = aDoc({ claimedBy: "claim-token" });

    toDetailDocument(doc, 5, "inbox");

    expect(doc.claimedBy).toBe("claim-token");
    expect(doc._id).toBe(objectId);
  });

  it("serves no stored field it does not name", () => {
    expect(
      toDetailDocument(aDoc({ somethingNew: 1 }), 5, "inbox"),
    ).not.toHaveProperty("somethingNew");
  });
});

describe("toDetailDocument history", () => {
  it("is empty on a row nothing has happened to", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").history).toEqual([]);
  });

  it("serves every entry as stored, oldest first", () => {
    const history = [
      {
        kind: "attempt",
        at: "2026-06-16T10:00:00.000Z",
        name: "TypeError",
        message: "boom",
        stack: null,
      },
      { kind: "dead-lettered", at: null },
      { kind: "redriven", at: "2026-06-16T11:00:00.000Z", by: null },
    ];

    expect(toDetailDocument(aDoc({ history }), 5, "inbox").history).toEqual(
      history,
    );
  });

  it("serves BSON numbers in a replaced payload as JSON text", () => {
    const history = [
      {
        kind: "payload-edited",
        at: "2026-06-16T11:00:00.000Z",
        by: "ada",
        note: "why",
        before: { amount: Decimal128.fromString("1.10") },
      },
    ];

    const [edit] = toDetailDocument(aDoc({ history }), 5, "inbox").history;

    expect(edit.before).toEqual({ amount: "1.10" });
  });

  it.each([null, {}, "nope"])("refuses a malformed history: %o", (history) => {
    expect(() => toDetailDocument(aDoc({ history }), 5, "inbox")).toThrow(
      "Event history is not an array",
    );
  });
});

describe("toDetailDocument purgeDeletionDate", () => {
  const RETENTION_DAYS = config.get("events.retentionDays");
  const DAY_MS = 86_400_000;
  const NOW = new Date("2026-06-16T10:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers one retention period from now on a DEAD_LETTER row", () => {
    expect(
      toDetailDocument(aDoc({ status: "DEAD_LETTER" }), 5, "inbox")
        .purgeDeletionDate,
    ).toBe(new Date(NOW.getTime() + RETENTION_DAYS * DAY_MS).toISOString());
  });

  it.each([
    "PUBLISHED",
    "PROCESSING",
    "FAILED",
    "RESUBMITTED",
    "COMPLETED",
    "PURGED",
  ])("answers null on a %s row, which cannot be purged", (status) => {
    expect(
      toDetailDocument(aDoc({ status }), 5, "inbox").purgeDeletionDate,
    ).toBeNull();
  });

  it("is a projection, never read off the row's own expireAt", () => {
    const detail = toDetailDocument(
      aDoc({ status: "DEAD_LETTER", expireAt: null }),
      5,
      "inbox",
    );

    expect(detail.expireAt).toBeNull();
    expect(detail.purgeDeletionDate).not.toBeNull();
  });
});

describe("toDetailDocument payload edits", () => {
  it("answers revision 0 for a row never edited", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").payloadRevision).toBe(0);
  });

  it.each([null, "0"])("refuses a revision of %o", (payloadRevision) => {
    expect(() =>
      toDetailDocument(aDoc({ payloadRevision }), 5, "inbox"),
    ).toThrow(TypeError);
  });

  it("answers the stored revision of an edited row", () => {
    expect(
      toDetailDocument(aDoc({ payloadRevision: 3 }), 5, "inbox")
        .payloadRevision,
    ).toBe(3);
  });

  it("calls a plain payload plain JSON", () => {
    expect(toDetailDocument(aDoc(), 5, "inbox").payloadIsPlainJson).toBe(true);
  });

  it("serves BSON numbers in the payload as JSON text", () => {
    const withNumbers = () => ({
      id: "evt-1",
      data: {
        big: Long.fromString("9007199254740993"),
        safe: Long.fromNumber(679),
        amount: Decimal128.fromString("1.10"),
      },
    });
    const asText = {
      id: "evt-1",
      data: { big: "9007199254740993", safe: 679, amount: "1.10" },
    };

    const detail = toDetailDocument(aDoc({ event: withNumbers() }), 5, "inbox");

    expect(detail.event).toEqual(asText);
    expect(detail.payloadIsPlainJson).toBe(false);
  });

  // Read from the stored document: once on the wire a date is only a string.
  it("says a payload holding a BSON Date is not plain JSON", () => {
    const detail = toDetailDocument(
      aDoc({ event: { id: "evt-1", data: { at: new Date() } } }),
      5,
      "inbox",
    );

    expect(detail.payloadIsPlainJson).toBe(false);
  });
});
