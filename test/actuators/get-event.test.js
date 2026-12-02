import { MongoClient, ObjectId } from "mongodb";
import { env } from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getInboxEvent,
  getInboxEventStatus,
  getOutboxEvent,
  getOutboxEventStatus,
  seedCaseReaderToken,
} from "../helpers/actuators.js";
import { anAttempt } from "../fixtures/event-history.js";
import { TestUser, getTokenFor } from "../helpers/users.js";

let client;
let inbox;
let outbox;

const FAR_FUTURE = new Date("2099-01-01T00:00:00.000Z");
const UNKNOWN_ID = "665f1c2e9a1b2c3d4e5f6aaa";

const DETAIL_KEYS = [
  "_id",
  "status",
  "completionAttempts",
  "maxAttempts",
  "event",
  "eventType",
  "publicationDate",
  "completionDate",
  "expireAt",
  "purgeDeletionDate",
  "payloadRevision",
  "payloadIsPlainJson",
  "history",
  "case",
];

const anInboxDoc = (overrides = {}) => ({
  _id: new ObjectId(),
  messageId: `msg-${new ObjectId().toHexString()}`,
  type: "cloud.defra.prd.fg-gas-backend.case.create.new",
  source: "GAS",
  segregationRef: "GLD-9B2-BWS-grasslands",
  status: "COMPLETED",
  completionAttempts: 3,
  eventTime: "2026-06-16T10:00:00.000Z",
  publicationDate: "2026-06-16T10:00:01.000Z",
  completionDate: "2026-06-16T10:06:00.000Z",
  traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  eventType: "CaseCreate",
  expireAt: null,
  lastError: { name: "TypeError", message: "boom" },
  history: [anAttempt("boom")],
  claimedBy: "test-holder",
  claimExpiresAt: FAR_FUTURE,
  event: {
    id: "evt-1",
    time: "2026-06-16T10:00:00.000Z",
    data: { clientRef: "CLIENT-REF-1", nested: { deep: true } },
  },
  ...overrides,
});

const anOutboxDoc = (overrides = {}) => ({
  _id: new ObjectId(),
  target: "arn:aws:sns:eu-west-2:000000000000:cw__sns__create_case_fifo.fifo",
  segregationRef: "GLD-9B2-BWS-grasslands",
  status: "COMPLETED",
  completionAttempts: 2,
  publicationDate: new Date("2026-06-16T10:00:00.000Z"),
  completionDate: "2026-06-16T10:06:00.000Z",
  eventType: "CaseStatusUpdated",
  expireAt: null,
  lastError: null,
  claimedBy: "test-holder",
  claimExpiresAt: FAR_FUTURE,
  event: {
    id: "evt-2",
    type: "cloud.defra.prd.fg-cw-backend.case.stage.updated",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    data: { caseRef: "CASE-REF-1" },
  },
  ...overrides,
});

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  inbox = client.db().collection("inbox");
  outbox = client.db().collection("outbox");
  await seedCaseReaderToken(client.db());
});

afterAll(async () => {
  await client?.close(true);
});

describe("GET /actuators/events/inbox/{id}", () => {
  it("rejects a request with no token", async () => {
    await expect(getInboxEvent(UNKNOWN_ID, null)).rejects.toThrow(
      "Response Error: 401 Unauthorized",
    );
  });

  it("rejects a valid Entra user token", async () => {
    const token = await getTokenFor(TestUser.Admin.email);

    await expect(getInboxEvent(UNKNOWN_ID, `Bearer ${token}`)).rejects.toThrow(
      "Response Error: 401 Unauthorized",
    );
  });

  it("rejects an id that is not a 24-hex ObjectId with 400", async () => {
    await expect(getInboxEvent("nope")).rejects.toThrow(
      "Response Error: 400 Bad Request",
    );
  });

  it("404s for an id that does not exist", async () => {
    await expect(getInboxEvent(UNKNOWN_ID)).rejects.toThrow(
      "Response Error: 404 Not Found",
    );
  });

  it("returns the whole document including the event payload", async () => {
    const doc = anInboxDoc();
    await inbox.insertOne(doc);

    const { payload } = await getInboxEvent(doc._id.toHexString());

    expect(payload._id).toBe(doc._id.toHexString());
    expect(payload.messageId).toBe(doc.messageId);
    expect(payload.event).toEqual(doc.event);
    expect(payload.event.data.nested).toEqual({ deep: true });
  });

  it("never returns the claim token", async () => {
    const doc = anInboxDoc();
    await inbox.insertOne(doc);

    const { payload } = await getInboxEvent(doc._id.toHexString());

    expect(payload).not.toHaveProperty("claimedBy");
    expect(JSON.stringify(payload)).not.toContain("test-holder");
  });

  it("returns the dates, the history and maxAttempts", async () => {
    const doc = anInboxDoc();
    await inbox.insertOne(doc);

    const { payload } = await getInboxEvent(doc._id.toHexString());

    expect(payload.maxAttempts).toBe(5);
    expect(payload.completionAttempts).toBe(3);
    expect(payload.completionDate).toBe("2026-06-16T10:06:00.000Z");
    expect(payload.history).toEqual([anAttempt("boom")]);
    expect(payload.traceparent).toBe(doc.traceparent);
  });

  it("never returns a payload kept as it was received", async () => {
    const edit = {
      kind: "payload-edited",
      at: "2026-06-16T10:05:00.000Z",
      by: "Ada",
      note: "typo",
    };
    const doc = anInboxDoc({
      history: [{ ...edit, received: { data: { clientRef: "RECEIVED" } } }],
    });
    await inbox.insertOne(doc);

    const { payload } = await getInboxEvent(doc._id.toHexString());

    expect(payload.history).toEqual([edit]);
  });

  // Response schemas only log, so the mapper is what keeps a field in.
  it("returns only the keys it names", async () => {
    const doc = anInboxDoc();
    await inbox.insertOne(doc);

    const { payload } = await getInboxEvent(doc._id.toHexString());

    expect(Object.keys(payload).sort()).toEqual(
      [...DETAIL_KEYS, "messageId", "traceparent"].sort(),
    );
  });
});

describe("GET /actuators/events/outbox/{id}", () => {
  it("404s for an id that does not exist", async () => {
    await expect(getOutboxEvent(UNKNOWN_ID)).rejects.toThrow(
      "Response Error: 404 Not Found",
    );
  });

  it("returns the whole document including the event payload", async () => {
    const doc = anOutboxDoc();
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(payload.event).toEqual(doc.event);
    expect(payload.event.data).toEqual({ caseRef: "CASE-REF-1" });
  });

  it("never returns a payload kept as it was received", async () => {
    const edit = {
      kind: "payload-edited",
      at: "2026-06-16T10:05:00.000Z",
      by: "Ada",
      note: "typo",
    };
    const doc = anOutboxDoc({
      history: [{ ...edit, received: { data: { clientRef: "RECEIVED" } } }],
    });
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(payload.history).toEqual([edit]);
  });

  it("returns an audit event's own page by id", async () => {
    const doc = anOutboxDoc({
      target: "arn:aws:sns:eu-west-2:000000000000:cw__sns__audit_topic_arn",
      event: { audit: { entities: [{ entity: "CASE" }], status: "success" } },
    });
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(payload.event.audit.entities[0].entity).toBe("CASE");
  });

  it("never returns the claim token", async () => {
    const doc = anOutboxDoc();
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(payload).not.toHaveProperty("claimedBy");
  });

  it("returns only the keys it names", async () => {
    const doc = anOutboxDoc();
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(Object.keys(payload).sort()).toEqual([...DETAIL_KEYS].sort());
  });

  it("renders publicationDate as an ISO string", async () => {
    const doc = anOutboxDoc();
    await outbox.insertOne(doc);

    const { payload } = await getOutboxEvent(doc._id.toHexString());

    expect(payload.publicationDate).toBe("2026-06-16T10:00:00.000Z");
  });
});

describe.each([
  ["inbox", () => inbox, anInboxDoc, getInboxEventStatus],
  ["outbox", () => outbox, anOutboxDoc, getOutboxEventStatus],
])("GET /actuators/events/%s/{id}/status", (_box, collection, aDoc, get) => {
  it("answers the status and the attempts against the cap alone", async () => {
    const doc = aDoc();
    await collection().insertOne(doc);

    const { payload } = await get(doc._id.toHexString());

    expect(payload).toEqual({
      status: "COMPLETED",
      completionAttempts: doc.completionAttempts,
      maxAttempts: 5,
    });
  });

  it("404s for an id that does not exist", async () => {
    await expect(get(UNKNOWN_ID)).rejects.toThrow(
      "Response Error: 404 Not Found",
    );
  });

  it("rejects a request with no token", async () => {
    await expect(get(UNKNOWN_ID, null)).rejects.toThrow(
      "Response Error: 401 Unauthorized",
    );
  });
});
