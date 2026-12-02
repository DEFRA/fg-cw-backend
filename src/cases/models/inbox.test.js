import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markPermanentFailure } from "../../events/retryable.js";
import { Inbox, InboxStatus } from "./inbox.js";

describe("inbox model", () => {
  it("creates an inbox model", () => {
    const messageId = randomUUID();
    const obj = new Inbox({
      event: { time: new Date().toISOString() },
      messageId,
      type: "io.onsite.some.value.or.another",
      source: "source-system",
      segregationRef: "some-segregation-ref",
    });

    expect(obj).toBeInstanceOf(Inbox);
  });

  it("inserts a row nothing has happened to", () => {
    expect(
      new Inbox({
        traceparent: "trace",
        event: { time: "2026-06-16T09:59:00.000Z" },
        messageId: "message-1",
        type: "io.onsite.some.value.or.another",
        source: "AS",
        segregationRef: "1234",
        eventType: "t",
        refs: ["id:1"],
      }).toDocument(),
    ).toEqual({
      _id: undefined,
      traceparent: "trace",
      publicationDate: expect.any(String),
      source: "AS",
      type: "io.onsite.some.value.or.another",
      messageId: "message-1",
      event: { time: "2026-06-16T09:59:00.000Z" },
      eventTime: "2026-06-16T09:59:00.000Z",
      lastError: null,
      errorKey: null,
      completionAttempts: 0,
      status: InboxStatus.PUBLISHED,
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
    expect(() => new Inbox({ event: null })).toThrow("Invalid Inbox");
  });

  it("should throw with all validation errors", () => {
    expect(() => new Inbox({})).toThrow(/source/);
  });

  it("should create model from doc", () => {
    const doc = {
      _id: "09909-popopo",
      claimExpiresAt: new Date("2025-10-27T13:46:58.876Z"),
      claimedBy: "9216e9d3-611d-41e3-bc60-a0793964e30c",
      completionAttempts: 1,
      completionDate: null,
      event: {
        data: {
          foo: "barr",
        },
        messageGroupId: "mgid",
      },
      messageId: "d2868709-7232-4f08-8375-d367901cdadf",
      publicationDate: "2025-10-27T13:46:53.876Z",
      status: "PUBLISHED",
      type: "io.onsite.some.value.or.another",
      segregationRef: "ppp",
      source: "AS",
    };

    const model = Inbox.fromDocument(doc);
    expect(model).toBeInstanceOf(Inbox);
    expect(model._id).toBe(doc._id);
  });
});

describe("Inbox saves", () => {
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
    const event = Inbox.createMock();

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

    const event = Inbox.createMock();
    event.markAsComplete();

    const { completionDate, expireAt } = event.save.state;

    expect(expireAt.getTime() - Date.parse(completionDate)).toBe(
      NINETY_DAYS_ON.getTime() - NOW.getTime(),
    );
  });

  it("saves a failure with its attempt", () => {
    const event = Inbox.createMock();

    event.markAsFailed(new TypeError("boom"));

    expect(event.save).toEqual({
      state: {
        status: InboxStatus.FAILED,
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
    expect(() => Inbox.createMock().save).toThrow(
      "Inbox event has no pending save",
    );
  });

  it("replaces the save of a completion that could not be written", () => {
    const event = Inbox.createMock();

    event.markAsComplete();
    event.markAsFailed(new Error("mongo is down"));

    expect(event.save.state).toMatchObject({
      status: InboxStatus.FAILED,
      completionDate: null,
      expireAt: null,
    });
  });
});

describe("inbox model stamps", () => {
  const stamps = {
    eventType: "case.create",
    refs: ["ref:abc-123"],
  };

  it("carries the stamps it is given onto the document", () => {
    expect(Inbox.createMock(stamps).toDocument()).toMatchObject(stamps);
  });

  it("holds no kind, audit entity or audit action", () => {
    const document = Inbox.createMock(stamps).toDocument();

    expect(document).not.toHaveProperty("kind");
    expect(document).not.toHaveProperty("auditEntity");
    expect(document).not.toHaveProperty("auditAction");
  });
});

describe("inbox model dead letter facts", () => {
  it("is a dead letter after a failure retrying cannot fix", () => {
    const inbox = Inbox.createMock();

    inbox.markAsFailed(markPermanentFailure(new Error("bad definition")));

    expect(inbox.isDeadLetter()).toBe(true);
    expect(inbox.save.state.status).toBe(InboxStatus.DEAD_LETTER);
    expect(inbox.save.entries.map(({ kind }) => kind)).toEqual([
      "attempt",
      "dead-lettered",
    ]);
  });

  it("is not a dead letter after a retryable failure", () => {
    const inbox = Inbox.createMock();

    inbox.markAsFailed(new Error("mongo is down"));

    expect(inbox.isDeadLetter()).toBe(false);
  });
});
