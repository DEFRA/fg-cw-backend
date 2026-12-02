import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { env } from "node:process";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Its own database, so the running service's poller cannot claim the fixtures.
const DATABASE = "fg-cw-backend-inbox-service-test";
vi.stubEnv("MONGO_DATABASE", DATABASE);

const { Inbox } = await import("../../src/cases/models/inbox.js");
const { claimEvents } =
  await import("../../src/cases/repositories/inbox.repository.js");
const { InboxSubscriber } =
  await import("../../src/cases/subscribers/inbox.subscriber.js");
const { mongoClient } = await import("../../src/common/mongo-client.js");

let client;
let db;
let inbox, fifo;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db(DATABASE);
  inbox = db.collection("inbox");
  fifo = db.collection("fifo_locks");
  await inbox.deleteMany({});
  await fifo.deleteMany({});
});

afterAll(async () => {
  await db?.dropDatabase();
  await client?.close();
  await mongoClient.close();
  vi.unstubAllEnvs();
});

const createMockInbox = (id, time, segregationRef) => {
  return Inbox.createMock({
    _id: id,
    segregationRef,
    event: {
      time,
    },
  }).toDocument();
};

describe("inbox", () => {
  beforeEach(async () => {
    await fifo.deleteMany({});
    await inbox.deleteMany({});
  });

  it("should claim events in order", async () => {
    const segregationRef = "ref_claim_in_order";
    await fifo.insertOne({
      segregationRef,
      actor: "INBOX",
      locked: true,
      lockedAt: new Date(Date.now()),
    });

    await inbox.insertMany([
      createMockInbox(
        "2",
        new Date(Date.now() - 3000).toISOString(),
        segregationRef,
      ),
      createMockInbox(
        "3",
        new Date(Date.now() - 2000).toISOString(),
        segregationRef,
      ),
      createMockInbox(
        "4",
        new Date(Date.now() - 1000).toISOString(),
        segregationRef,
      ),
      createMockInbox(
        "1",
        new Date(Date.now() - 4000).toISOString(),
        segregationRef,
      ),
    ]);

    const records = [
      ...(await claimEvents(randomUUID(), segregationRef)),
      ...(await claimEvents(randomUUID(), segregationRef)),
    ];
    expect(records).toHaveLength(4);
    expect(records[0]._id).toBe("1");
    expect(records[1]._id).toBe("2");
    expect(records[2]._id).toBe("3");
    expect(records[3]._id).toBe("4");
  });
});

describe("inbox fifo", () => {
  beforeEach(async () => {
    await fifo.deleteMany({});
    await inbox.deleteMany({});
    await fifo.insertOne({
      segregationRef: "ref_1",
      actor: "INBOX",
      locked: true,
      lockedAt: new Date(Date.now()),
    });

    await inbox.insertMany([
      createMockInbox("2", new Date(Date.now() - 3000).toISOString(), "ref_1"),
      createMockInbox("4", new Date(Date.now() - 1000).toISOString(), "ref_1"),
      createMockInbox("1", new Date(Date.now() - 4000).toISOString(), "ref_2"),
      createMockInbox("3", new Date(Date.now() - 2000).toISOString(), "ref_2"),
      createMockInbox("5", new Date(Date.now() - 4000).toISOString(), "ref_3"),
      createMockInbox("6", new Date(Date.now() - 6000).toISOString(), "ref_4"), // should select this one. Oldest record with no lock.
    ]);
  });

  it("should claim unlocked events", async () => {
    const processEventsSpy = vi
      .spyOn(InboxSubscriber.prototype, "processEvents")
      .mockResolvedValue(true);

    vi.spyOn(
      InboxSubscriber.prototype,
      "processResubmittedEvents",
    ).mockResolvedValue(true);

    vi.spyOn(
      InboxSubscriber.prototype,
      "processFailedEvents",
    ).mockResolvedValue(true);

    vi.spyOn(InboxSubscriber.prototype, "processDeadEvents").mockResolvedValue(
      true,
    );

    const subscriber = new InboxSubscriber(1000);
    subscriber.start();
    try {
      await vi.waitFor(() => expect(processEventsSpy).toHaveBeenCalled(), {
        timeout: 5000,
        interval: 20,
      });
    } finally {
      subscriber.stop();
    }
    expect(processEventsSpy).toHaveBeenCalledTimes(1);
    const [events] = processEventsSpy.mock.calls[0];
    expect(events).toHaveLength(1);
    expect(events[0]._id).toBe("6");
    expect(events[0].segregationRef).toBe("ref_4");
  });
});
