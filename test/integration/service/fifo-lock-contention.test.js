import { MongoClient } from "mongodb";
import { env } from "node:process";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// FGP-1666: competing INBOX and OUTBOX workers on the same segregation reference.
// Its own database, so the running service's poller cannot claim the fixtures.
const DATABASE = "fg-cw-backend-fifo-lock-contention-test";
vi.stubEnv("MONGO_DATABASE", DATABASE);

const { Inbox } = await import("../../../src/cases/models/inbox.js");
const { Outbox } = await import("../../../src/cases/models/outbox.js");
const { cleanupStaleLocks, freeFifoLock, setFifoLock } =
  await import("../../../src/cases/repositories/fifo-lock.repository.js");
const { InboxSubscriber } =
  await import("../../../src/cases/subscribers/inbox.subscriber.js");
const { OutboxSubscriber } =
  await import("../../../src/cases/subscribers/outbox.subscriber.js");
const { config } = await import("../../../src/common/config.js");
const { logger } = await import("../../../src/common/logger.js");
const { mongoClient } = await import("../../../src/common/mongo-client.js");

const REF = "ref_1";

let client;
let db;
let fifo;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db(DATABASE);
  fifo = db.collection("fifo_locks");
  // The index that turns a held lock into E11000, as created by
  // migrations/20260203151300-fifo.js.
  await fifo.createIndex({ segregationRef: 1, actor: 1 }, { unique: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db?.dropDatabase();
  await client?.close();
  await mongoClient.close();
  vi.unstubAllEnvs();
});

const createEvent = {
  INBOX: (id, publicationDate) =>
    Inbox.createMock({
      _id: id,
      messageId: `message-${id}`,
      segregationRef: REF,
      event: { time: publicationDate.toISOString() },
    }).toDocument(),
  OUTBOX: (id, publicationDate) => ({
    ...Outbox.createMock({ _id: id, segregationRef: REF }).toDocument(),
    publicationDate,
  }),
};

describe.each([
  {
    Subscriber: InboxSubscriber,
    box: "inbox",
    pollError: "Error polling inbox",
  },
  {
    Subscriber: OutboxSubscriber,
    box: "outbox",
    pollError: "Error polling outbox",
  },
])(
  "$Subscriber.ACTOR FIFO lock contention",
  ({ Subscriber, box, pollError }) => {
    const ACTOR = Subscriber.ACTOR;
    let events;

    const lockDoc = () => fifo.findOne({ segregationRef: REF, actor: ACTOR });

    const insertPendingEvents = async (ids) => {
      const start = Date.now() - 10_000;
      await events.insertMany(
        ids.map((id, i) => createEvent[ACTOR](id, new Date(start + i * 1000))),
      );
    };

    // Records what a subscriber would process, in order, without handling it.
    const recordProcessing = () => {
      const processed = [];
      vi.spyOn(Subscriber.prototype, "processEvents").mockImplementation(
        async (claimed) => {
          processed.push(...claimed.map((e) => e._id));
        },
      );
      return processed;
    };

    beforeEach(async () => {
      events = db.collection(box);
      await fifo.deleteMany({});
      await events.deleteMany({});
    });

    it("lets exactly one of two competing claimants acquire the lock", async () => {
      const results = await Promise.all([
        setFifoLock(ACTOR, REF),
        setFifoLock(ACTOR, REF),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(
        await fifo.countDocuments({ segregationRef: REF, actor: ACTOR }),
      ).toBe(1);
      expect((await lockDoc()).locked).toBe(true);
    });

    it("does not acquire, throw or release when another worker holds the lock", async () => {
      expect(await setFifoLock(ACTOR, REF)).toBe(true);
      const held = await lockDoc();

      await expect(setFifoLock(ACTOR, REF)).resolves.toBe(false);

      expect(await lockDoc()).toEqual(held);
    });

    it("leaves the holder's lock and pending events alone when the loser skips the reference", async () => {
      await insertPendingEvents(["1", "2"]);
      const before = await events.find({}).sort({ _id: 1 }).toArray();
      expect(await setFifoLock(ACTOR, REF)).toBe(true);
      const held = await lockDoc();
      const processed = recordProcessing();

      await new Subscriber().processWithLock("loser-token", REF);

      expect(processed).toEqual([]);
      expect(await lockDoc()).toEqual(held);
      expect(await events.find({}).sort({ _id: 1 }).toArray()).toEqual(before);
    });

    it("processes pending events in order once the holder releases the lock", async () => {
      await insertPendingEvents(["1", "2"]);
      expect(await setFifoLock(ACTOR, REF)).toBe(true);
      const processed = recordProcessing();
      const subscriber = new Subscriber();

      await subscriber.processWithLock("loser-token", REF);
      expect(processed).toEqual([]);

      await freeFifoLock(ACTOR, REF);
      await subscriber.processWithLock("later-token", REF);

      expect(processed).toEqual(["1", "2"]);
      expect((await lockDoc()).locked).toBe(false);
    });

    it("reclaims a lock left by a crashed holder once it is stale", async () => {
      await fifo.insertOne({
        segregationRef: REF,
        actor: ACTOR,
        locked: true,
        lockedAt: new Date(
          Date.now() - Number(config.get("fifoLock.ttlMs")) - 1000,
        ),
      });
      await insertPendingEvents(["1"]);
      const processed = recordProcessing();
      const subscriber = new Subscriber();

      await subscriber.processWithLock("token-before-cleanup", REF);
      expect(processed).toEqual([]);

      await cleanupStaleLocks(ACTOR);
      await subscriber.processWithLock("token-after-cleanup", REF);

      expect(processed).toEqual(["1"]);
    });

    it("keeps polling, with housekeeping, and logs no polling error under contention", async () => {
      await insertPendingEvents(["1"]);
      // Held by another worker but not yet visible to this one's lock list, so
      // the poller picks the reference and loses the race to acquire it.
      await fifo.insertOne({
        segregationRef: REF,
        actor: ACTOR,
        locked: true,
        lockedAt: new Date(),
      });
      vi.spyOn(Subscriber.prototype, "getNextAvailable").mockResolvedValue(REF);
      const processWithLock = vi.spyOn(Subscriber.prototype, "processWithLock");
      const housekeeping = vi.spyOn(
        Subscriber.prototype,
        "processExpiredEvents",
      );
      vi.spyOn(logger, "error");
      const processed = recordProcessing();

      const subscriber = new Subscriber();
      subscriber.start();
      try {
        await vi.waitFor(() => expect(housekeeping).toHaveBeenCalledTimes(2), {
          timeout: 5000,
          interval: 20,
        });
      } finally {
        subscriber.stop();
      }

      expect(processWithLock).toHaveBeenCalledWith(expect.any(String), REF);
      expect(logger.error).not.toHaveBeenCalledWith(
        expect.anything(),
        pollError,
      );
      expect(processed).toEqual([]);
      expect((await lockDoc()).locked).toBe(true);
    });
  },
);
