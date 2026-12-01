import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Outbox, OutboxStatus } from "./outbox.js";

describe("Outbox model", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should create an outbox object", () => {
    const date = new Date(2025, 1, 1, 13);
    vi.setSystemTime(date);
    const obj = new Outbox({
      event: {
        clientRef: "1234",
      },
      target: "arn:some:target",
      segregationRef: "test-segregation-ref",
    });
    expect(obj).toBeInstanceOf(Outbox);
    expect(obj.target).toBe("arn:some:target");
    expect(obj.event.clientRef).toBe("1234");
    expect(obj.toDocument().publicationDate).toEqual(date);
  });

  it("should create an outbox object from existing document", () => {
    const doc = {
      _id: "68f0cbf0680515dd0e0359d2",
      publicationDate: "2025-10-16T10:41:52.964Z",
      target: "arn:aws:sns:eu-west-2:000000000000:gas__sns__create_agreement",
      event: {
        id: "54016d5e-d489-4fa4-9079-9725bdf6d41a",
        source: "fg-gas-backend",
        specversion: "1.0",
        datacontenttype: "application/json",
        time: "2025-10-16T10:41:52.964Z",
        traceparent: "mock-traceparent",
        type: "cloud.defra.local.fg-gas-backend.agreement.create",
        data: {
          clientRef: "julian-test-003",
          code: "pigs-might-fly",
          identifiers: {
            sbi: "900000201",
            frn: "900000202",
            crn: "CRN123456",
            defraId: "DEFRA123456",
          },
          answers: {},
        },
      },
      completionAttempts: 1,
      status: "COMPLETED",
      completionDate: "2025-10-16T10:42:02.720Z",
      claimedBy: null,
      claimExpiresAt: null,
      segregationRef: "test-segregation-ref",
    };
    const out = Outbox.fromDocument(doc);
    expect(out).toBeInstanceOf(Outbox);

    const newDoc = out.toDocument();
    expect(newDoc._id).toBe("68f0cbf0680515dd0e0359d2");
    expect(newDoc.target).toBe(
      "arn:aws:sns:eu-west-2:000000000000:gas__sns__create_agreement",
    );
    expect(newDoc.event).toBe(out.event);
  });

  it("inserts a row nothing has happened to", () => {
    expect(
      new Outbox({
        target: "arn:some:target",
        event: { clientRef: "1234" },
        segregationRef: "1234",
        eventType: "t",
        refs: ["id:1"],
      }).toDocument(),
    ).toEqual({
      _id: undefined,
      publicationDate: expect.any(Date),
      target: "arn:some:target",
      event: { clientRef: "1234" },
      lastError: null,
      errorKey: null,
      completionAttempts: 0,
      status: OutboxStatus.PUBLISHED,
      completionDate: null,
      expireAt: null,
      claimedBy: null,
      claimExpiresAt: null,
      segregationRef: "1234",
      eventType: "t",
      refs: ["id:1"],
    });
  });

  it("should throw on invalid props", () => {
    expect(() => new Outbox({ event: null })).toThrow("Invalid Outbox");
  });

  it("should throw with all validation errors", () => {
    expect(() => new Outbox({})).toThrow(/target/);
  });

  it("should get segregation ref from event data", () => {
    const ref = Outbox.getSegregationRef({
      data: { clientRef: "cr-1", code: "gc-1" },
    });
    expect(ref).toBe("cr-1-gc-1");
  });
});

describe("Outbox saves", () => {
  const NOW = new Date("2026-06-16T10:00:00.000Z");
  const NINETY_DAYS_ON = new Date("2026-09-14T10:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("saves a completion with its deletion date", () => {
    const event = Outbox.createMock();

    event.markAsComplete();

    expect(event.save).toEqual({
      state: {
        status: "COMPLETED",
        completionDate: NOW.toISOString(),
        expireAt: NINETY_DAYS_ON,
        claimedBy: null,
        claimExpiresAt: null,
      },
    });
  });

  // Two readings of the clock can straddle a millisecond; a clock that moves
  // on every reading catches a second `new Date()`.
  it("takes completionDate and expireAt from one reading of the clock", () => {
    let reading = 0;
    const Clock = Date;
    vi.stubGlobal(
      "Date",
      class MovingClock extends Clock {
        constructor(...args) {
          super(...(args.length > 0 ? args : [NOW.getTime() + reading++]));
        }
      },
    );

    const event = Outbox.createMock();
    event.markAsComplete();

    const { completionDate, expireAt } = event.save.state;

    expect(expireAt.getTime() - Date.parse(completionDate)).toBe(
      NINETY_DAYS_ON.getTime() - NOW.getTime(),
    );
  });

  it("saves a failure with its attempt", () => {
    const event = Outbox.createMock();

    event.markAsFailed(new TypeError("boom"));

    expect(event.save).toEqual({
      state: {
        status: OutboxStatus.FAILED,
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
          at: NOW.toISOString(),
          name: "TypeError",
          message: "boom",
          stack: expect.stringContaining("TypeError: boom"),
        },
      ],
    });
  });

  it("has no save until it is marked", () => {
    expect(() => Outbox.createMock().save).toThrow(
      "Outbox event has no pending save",
    );
  });

  it("replaces the save of a completion that could not be written", () => {
    const event = Outbox.createMock();

    event.markAsComplete();
    event.markAsFailed(new Error("mongo is down"));

    expect(event.save.state).toMatchObject({
      status: OutboxStatus.FAILED,
      completionDate: null,
      expireAt: null,
    });
  });
});

describe("Outbox model stamps", () => {
  const stamps = {
    eventType: "case.status.updated",
    refs: ["ref:abc-123"],
  };

  it("carries the stamps it is given onto the document", () => {
    expect(Outbox.createMock(stamps).toDocument()).toMatchObject(stamps);
  });
});
