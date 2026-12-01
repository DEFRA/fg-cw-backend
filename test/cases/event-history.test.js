import { Decimal128, MongoClient, ObjectId } from "mongodb";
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
const DATABASE = "fg-cw-backend-event-history-test";
vi.stubEnv("MONGO_DATABASE", DATABASE);

const inboxRepository =
  await import("../../src/cases/repositories/inbox.repository.js");
const outboxRepository =
  await import("../../src/cases/repositories/outbox.repository.js");
const { Inbox } = await import("../../src/cases/models/inbox.js");
const { Outbox } = await import("../../src/cases/models/outbox.js");
const { mongoClient } = await import("../../src/common/mongo-client.js");

const MAX_RETRIES = 5;
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const AT = expect.stringMatching(ISO_MS);
const COMPLETED_AT = "2026-06-16T10:06:00.000Z";
const LANE = "LANE-1";
const CLAIM = "worker";

let client;
let db;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db(DATABASE);
  await Promise.all(
    ["inbox", "outbox"].map((name) =>
      db.createCollection(name, {
        changeStreamPreAndPostImages: { enabled: true },
      }),
    ),
  );
  await mongoClient.connect();
});

beforeEach(async () => {
  await db.collection("inbox").deleteMany({});
  await db.collection("outbox").deleteMany({});
});

afterAll(async () => {
  await db?.dropDatabase();
  await client?.close();
  await mongoClient.close();
  vi.unstubAllEnvs();
});

const EVENT = { id: "evt-1", type: "t", time: COMPLETED_AT, data: { n: 0 } };

const anEvent = (n) => ({ ...EVENT, data: { n } });

const permanent = (message) =>
  Object.assign(new Error(message), { retryable: false });

const BOXES = [
  [
    "inbox",
    {
      repository: inboxRepository,
      insert: inboxRepository.insertOne,
      aNewEvent: () =>
        new Inbox({
          event: EVENT,
          messageId: "msg-1",
          type: "t",
          source: "GAS",
          traceparent: "trace",
          segregationRef: LANE,
          eventType: "T",
          refs: ["id:evt-1"],
        }),
      expire: inboxRepository.processExpiredEvents,
      boxFields: {
        messageId: "msg-1",
        type: "t",
        source: "GAS",
        traceparent: "trace",
        eventTime: COMPLETED_AT,
        publicationDate: expect.any(String),
      },
    },
  ],
  [
    "outbox",
    {
      repository: outboxRepository,
      insert: (event) => outboxRepository.insertMany([event]),
      aNewEvent: () =>
        new Outbox({
          event: EVENT,
          target: "arn:some:topic",
          segregationRef: LANE,
          eventType: "T",
          refs: ["id:evt-1"],
        }),
      expire: outboxRepository.updateExpiredEvents,
      boxFields: {
        target: "arn:some:topic",
        publicationDate: expect.any(Date),
      },
    },
  ],
];

describe.each(BOXES)("the %s", (name, box) => {
  const { repository } = box;

  const collection = () => db.collection(name);

  const stored = () => collection().findOne({});

  const idOf = ({ _id }) => _id.toHexString();

  const aRow = async (overrides = {}) => {
    await box.insert(box.aNewEvent());
    await collection().updateOne({}, { $set: overrides });

    return stored();
  };

  const aDeadRow = (overrides = {}) =>
    aRow({
      status: "DEAD_LETTER",
      completionAttempts: MAX_RETRIES,
      ...overrides,
    });

  const claim = async () => (await repository.claimEvents(CLAIM, LANE)).at(0);

  // What each update left, and the fields it named.
  const updatesDuring = async (write) => {
    const stream = collection().watch([], {
      fullDocument: "required",
      maxAwaitTimeMS: 200,
    });

    try {
      await stream.tryNext();
      const result = await write();
      const changes = [];

      for (
        let change = await stream.tryNext();
        change;
        change = await stream.tryNext()
      ) {
        changes.push(change);
      }

      return { result, changes };
    } finally {
      await stream.close();
    }
  };

  // Status and history land in one change, never two.
  const rowAfterOneUpdate = async (write) => {
    const { changes } = await updatesDuring(write);

    expect(changes.map(({ operationType }) => operationType)).toEqual([
      "update",
    ]);

    return changes[0].fullDocument;
  };

  const fieldsWritten = ({ updateDescription }) => [
    ...Object.keys(updateDescription.updatedFields),
    ...updateDescription.removedFields,
  ];

  const editAt = (id, revision, n) =>
    repository.editPayloadById(id, {
      event: anEvent(n),
      by: "ada",
      note: `edit ${n}`,
      revision,
    });

  describe("insert", () => {
    it("stores exactly the row's shape, with no history", async () => {
      expect(await aRow()).toEqual({
        _id: expect.any(ObjectId),
        event: EVENT,
        ...box.boxFields,
        segregationRef: LANE,
        eventType: "T",
        refs: ["id:evt-1"],
        status: "PUBLISHED",
        completionAttempts: 0,
        claimedBy: null,
        claimExpiresAt: null,
        completionDate: null,
        expireAt: null,
        lastError: null,
        errorKey: null,
      });
    });
  });

  describe("finding the next message", () => {
    it("reads its lane alone", async () => {
      await aRow({
        history: [{ kind: "redriven", at: COMPLETED_AT, by: "a" }],
      });

      expect(await repository.findNextMessage([])).toEqual({
        segregationRef: LANE,
      });
    });

    it("finds none when its lane is locked", async () => {
      await aRow();

      expect(await repository.findNextMessage([LANE])).toBeNull();
    });
  });

  describe("claim", () => {
    it("records nothing, and names only the claim", async () => {
      await aRow();

      const { changes } = await updatesDuring(() =>
        repository.claimEvents(CLAIM, LANE),
      );
      const claims = changes.map(fieldsWritten);

      expect(claims).toHaveLength(1);
      expect(claims[0].sort()).toEqual([
        "claimExpiresAt",
        "claimedBy",
        "status",
      ]);
    });
  });

  describe("a completing save", () => {
    it("names no error, stamp, event or history", async () => {
      const history = [{ kind: "redriven", at: COMPLETED_AT, by: "ada" }];
      const lastError = { name: "Error", message: "before" };
      await aRow({ history, lastError, errorKey: "Error: before" });
      const claimed = await claim();
      claimed.markAsComplete();

      const { changes } = await updatesDuring(() =>
        repository.update(claimed, CLAIM),
      );

      expect(changes).toHaveLength(1);
      expect(fieldsWritten(changes[0]).sort()).toEqual([
        "claimExpiresAt",
        "claimedBy",
        "completionDate",
        "expireAt",
        "status",
      ]);
      expect(changes[0].fullDocument).toMatchObject({
        status: "COMPLETED",
        completionDate: AT,
        expireAt: expect.any(Date),
        completionAttempts: 0,
        history,
        lastError,
        errorKey: "Error: before",
      });
    });

    it("keeps an entry and an edit written while the handler held its copy", async () => {
      await aRow();
      const claimed = await claim();
      const entry = { kind: "redriven", at: COMPLETED_AT, by: "ada" };
      await collection().updateOne(
        {},
        { $push: { history: entry }, $set: { event: anEvent(9) } },
      );

      claimed.markAsComplete();
      await repository.update(claimed, CLAIM);

      expect(await stored()).toMatchObject({
        status: "COMPLETED",
        event: anEvent(9),
        history: [entry],
      });
    });
  });

  describe("a failing save", () => {
    it("records the error, the attempt and the count in one update", async () => {
      await aRow();
      const claimed = await claim();
      claimed.markAsFailed(new TypeError("boom"));

      const { changes } = await updatesDuring(() =>
        repository.update(claimed, CLAIM),
      );

      expect(changes).toHaveLength(1);
      expect(fieldsWritten(changes[0]).sort()).toEqual([
        "claimExpiresAt",
        "claimedBy",
        "completionAttempts",
        "errorKey",
        "history",
        "lastError",
        "status",
      ]);
      expect(changes[0].fullDocument).toMatchObject({
        status: "FAILED",
        completionAttempts: 1,
        lastError: { name: "TypeError", message: "boom" },
        errorKey: "TypeError: boom",
        history: [
          {
            kind: "attempt",
            at: AT,
            name: "TypeError",
            message: "boom",
            stack: expect.stringContaining("TypeError: boom"),
          },
        ],
      });
    });

    it("clears a completion date left by a completion that threw", async () => {
      await aRow({ completionDate: COMPLETED_AT, expireAt: new Date() });
      const claimed = await claim();
      claimed.markAsComplete();
      claimed.markAsFailed(new Error("mongo is down"));

      await repository.update(claimed, CLAIM);

      expect(await stored()).toMatchObject({
        status: "FAILED",
        completionDate: null,
        expireAt: null,
      });
    });

    it("records a falsy error as an attempt", async () => {
      await aRow();
      const claimed = await claim();
      claimed.markAsFailed(undefined);

      await repository.update(claimed, CLAIM);

      expect(await stored()).toMatchObject({
        completionAttempts: 1,
        errorKey: "Error",
        history: [{ kind: "attempt", name: "Error", message: "", stack: null }],
      });
    });

    it("writes nothing once its claim is gone", async () => {
      await aRow();
      const claimed = await claim();
      await collection().updateOne({}, { $set: { claimedBy: "other" } });
      const before = await stored();
      claimed.markAsFailed(new Error("late"));

      const { matchedCount } = await repository.update(claimed, CLAIM);

      expect(matchedCount).toBe(0);
      expect(await stored()).toEqual(before);
    });

    it("refuses to save an event nothing marked", async () => {
      await aRow();
      const claimed = await claim();
      const before = await stored();

      await expect(repository.update(claimed, CLAIM)).rejects.toThrow(
        "has no pending save",
      );
      expect(await stored()).toEqual(before);
    });
  });

  describe("claim expiry", () => {
    const expired = { claimExpiresAt: new Date(0), claimedBy: CLAIM };

    it("records the attempt, the count and the error in one update", async () => {
      await aRow({
        status: "PROCESSING",
        completionDate: COMPLETED_AT,
        ...expired,
      });

      const row = await rowAfterOneUpdate(box.expire);

      expect(row).toMatchObject({
        status: "FAILED",
        claimedBy: null,
        claimExpiresAt: null,
        completionDate: null,
        completionAttempts: 1,
        lastError: {
          name: "ClaimExpired",
          message: "claim expired before completion",
        },
        errorKey: "ClaimExpired: claim expired before completion",
        history: [
          {
            kind: "attempt",
            at: AT,
            name: "ClaimExpired",
            message: "claim expired before completion",
            stack: null,
          },
        ],
      });
    });

    it.each(["DEAD_LETTER", "COMPLETED", "PURGED"])(
      "leaves a %s row alone",
      async (status) => {
        const before = await aRow({ status, ...expired });

        await box.expire();

        expect(await stored()).toEqual(before);
      },
    );
  });

  describe("the dead-letter sweep", () => {
    it("appends the death in the update that kills the row", async () => {
      const attempt = { kind: "attempt", at: COMPLETED_AT };
      await aDeadRow({ status: "FAILED", history: [attempt] });

      const row = await rowAfterOneUpdate(repository.updateDeadEvents);

      expect(row).toMatchObject({
        status: "DEAD_LETTER",
        errorKey: "No error recorded",
        claimedBy: null,
        claimExpiresAt: null,
      });
      expect(row.history).toEqual([attempt, { kind: "dead-lettered", at: AT }]);
    });

    it("starts the history of a row that has none, and keeps its error key", async () => {
      await aDeadRow({ status: "FAILED", errorKey: "Error: boom" });

      await repository.updateDeadEvents();

      expect(await stored()).toMatchObject({
        errorKey: "Error: boom",
        history: [{ kind: "dead-lettered", at: AT }],
      });
    });

    it("kills a row once when several sweeps run together", async () => {
      await aDeadRow({ status: "FAILED" });

      await Promise.all(
        Array.from({ length: 5 }, () => repository.updateDeadEvents()),
      );

      expect((await stored()).history).toHaveLength(1);
    });
  });

  describe("a redrive", () => {
    it("appends who redrove it, resetting the count and keeping the rest", async () => {
      const history = [
        { kind: "attempt", at: COMPLETED_AT },
        { kind: "dead-lettered", at: COMPLETED_AT },
      ];
      const lastError = { name: "Error", message: "boom" };
      const row = await aDeadRow({ history, lastError, errorKey: "Error" });

      const after = await rowAfterOneUpdate(() =>
        repository.redriveById(idOf(row), { by: "$status" }),
      );

      expect(after).toEqual({
        ...row,
        status: "RESUBMITTED",
        completionAttempts: 0,
        payloadRevision: 1,
        history: [...history, { kind: "redriven", at: AT, by: "$status" }],
      });
    });

    it("drops the key of a death with no error", async () => {
      const row = await aDeadRow({ errorKey: "No error recorded" });

      await repository.redriveById(idOf(row), { by: null });

      expect(await stored()).toMatchObject({
        errorKey: null,
        history: [{ kind: "redriven", at: AT, by: null }],
      });
    });

    it.each(["PUBLISHED", "PROCESSING", "FAILED", "RESUBMITTED", "COMPLETED"])(
      "changes nothing on a %s row",
      async (status) => {
        const row = await aRow({ status });

        expect(await repository.redriveById(idOf(row), { by: "ada" })).toBe(
          false,
        );
        expect(await stored()).toEqual(row);
      },
    );
  });

  describe("a purge", () => {
    it("appends who purged it, why and when, as given", async () => {
      const row = await aDeadRow();

      const after = await rowAfterOneUpdate(() =>
        repository.purgeById(idOf(row), {
          by: "$status",
          reasonCode: "OTHER",
          note: "$$ROOT",
        }),
      );

      expect(after).toEqual({
        ...row,
        status: "PURGED",
        expireAt: expect.any(Date),
        payloadRevision: 1,
        history: [
          {
            kind: "purged",
            at: AT,
            by: "$status",
            reasonCode: "OTHER",
            note: "$$ROOT",
          },
        ],
      });
    });

    it.each(["PURGED", "COMPLETED", "FAILED"])(
      "changes nothing on a %s row",
      async (status) => {
        const row = await aRow({ status });

        expect(
          await repository.purgeById(idOf(row), {
            by: "ada",
            reasonCode: "OTHER",
            note: "why",
          }),
        ).toBe(false);
        expect(await stored()).toEqual(row);
      },
    );
  });

  describe("a payload edit", () => {
    it("appends the edit with the payload it replaced", async () => {
      const row = await aDeadRow();

      const after = await rowAfterOneUpdate(() => editAt(idOf(row), 0, 1));

      expect(after).toMatchObject({
        status: "DEAD_LETTER",
        event: anEvent(1),
        payloadRevision: 1,
      });
      expect(after.history).toEqual([
        {
          kind: "payload-edited",
          at: AT,
          by: "ada",
          note: "edit 1",
          before: EVENT,
        },
      ]);
    });

    it("stores strings that look like field paths as written", async () => {
      const row = await aDeadRow();
      const event = {
        id: "$event",
        type: "$status",
        time: "$$ROOT",
        data: { cost: "$10", list: ["$a", { b: "$$NOW" }] },
      };

      await repository.editPayloadById(idOf(row), {
        event,
        by: "$by",
        note: "$note",
        revision: 0,
      });

      const after = await stored();

      expect(after.event).toEqual(event);
      expect(after.history[0]).toMatchObject({ by: "$by", note: "$note" });
      expect(after).toMatchObject(
        name === "inbox" ? { type: "$status", eventTime: "$$ROOT" } : {},
      );
    });

    it("keeps BSON types in the payload it replaced", async () => {
      const amount = Decimal128.fromString("1.10");
      const row = await aDeadRow({ event: { id: "evt-1", amount } });

      await editAt(idOf(row), 0, 1);

      expect((await stored()).history[0].before.amount).toEqual(amount);
    });

    it("keeps the payload received and the five newest replaced", async () => {
      const row = await aDeadRow();

      for (let n = 1; n <= 8; n++) {
        expect(await editAt(idOf(row), n - 1, n)).toBe(true);
      }

      const { history } = await stored();

      expect(history.map(({ note }) => note)).toEqual(
        Array.from({ length: 8 }, (_, i) => `edit ${i + 1}`),
      );
      expect(history.map(({ before }) => before?.data.n)).toEqual([
        0,
        undefined,
        undefined,
        3,
        4,
        5,
        6,
        7,
      ]);
      expect(history[1]).toEqual({
        kind: "payload-edited",
        at: AT,
        by: "ada",
        note: "edit 2",
      });
    });

    it("ages only edits, leaving the other entries whole", async () => {
      const row = await aDeadRow();
      const id = idOf(row);

      for (let n = 1; n <= 3; n++) {
        await editAt(id, n - 1, n);
      }

      await repository.purgeById(id, {
        by: "ada",
        reasonCode: "OTHER",
        note: "why",
      });

      for (let n = 4; n <= 7; n++) {
        await editAt(id, n, n);
      }

      const { history } = await stored();

      expect(history.map(({ kind }) => kind).indexOf("purged")).toBe(3);
      expect(history[3]).toEqual({
        kind: "purged",
        at: AT,
        by: "ada",
        reasonCode: "OTHER",
        note: "why",
      });
      expect(
        history.filter(({ before }) => before).map(({ note }) => note),
      ).toEqual(["edit 1", "edit 3", "edit 4", "edit 5", "edit 6", "edit 7"]);
    });

    it.each([
      ["a revision the row has passed", { payloadRevision: 2 }],
      ["a live row", { status: "PUBLISHED" }],
      ["a completed row", { status: "COMPLETED" }],
    ])("changes nothing on %s", async (_, overrides) => {
      const row = await aDeadRow(overrides);

      expect(await editAt(idOf(row), 0, 1)).toBe(false);
      expect(await stored()).toEqual(row);
    });
  });

  describe.each([null, {}, "x"])("a history stored as %o", (history) => {
    it.each([
      ["a redrive", (id) => repository.redriveById(id, { by: "ada" }), {}],
      [
        "a purge",
        (id) =>
          repository.purgeById(id, {
            by: "ada",
            reasonCode: "OTHER",
            note: "why",
          }),
        {},
      ],
      ["an edit", (id) => editAt(id, 0, 1), {}],
      [
        "the dead-letter sweep",
        () => repository.updateDeadEvents(),
        { status: "FAILED" },
      ],
      [
        "claim expiry",
        () => box.expire(),
        { status: "PROCESSING", claimExpiresAt: new Date(0) },
      ],
    ])("fails %s, changing nothing", async (_, write, overrides) => {
      const row = await aDeadRow({ history, ...overrides });

      await expect(write(idOf(row))).rejects.toThrow(
        /\$switch|must be an array/,
      );
      expect(await stored()).toEqual(row);
    });
  });

  describe.each([null, "1", {}])(
    "a payload revision stored as %o",
    (payloadRevision) => {
      it.each([
        ["a redrive", (id) => repository.redriveById(id, { by: "ada" })],
        [
          "a purge",
          (id) =>
            repository.purgeById(id, {
              by: "ada",
              reasonCode: "OTHER",
              note: "why",
            }),
        ],
      ])("fails %s, changing nothing", async (_, write) => {
        const row = await aDeadRow({ payloadRevision });

        await expect(write(idOf(row))).rejects.toThrow("$switch");
        expect(await stored()).toEqual(row);
      });

      it("is matched by no edit", async () => {
        const row = await aDeadRow({ payloadRevision });

        expect(await editAt(idOf(row), 0, 1)).toBe(false);
        expect(await editAt(idOf(row), 1, 1)).toBe(false);
        expect(await stored()).toEqual(row);
      });

      it("fails the detail", async () => {
        const row = await aDeadRow({ payloadRevision });

        await expect(repository.findDetailById(idOf(row))).rejects.toThrow(
          "Payload revision is not an integer",
        );
      });
    },
  );

  it("moves a stored payload revision on by one", async () => {
    const row = await aDeadRow({ payloadRevision: 3 });

    await repository.purgeById(idOf(row), {
      by: "ada",
      reasonCode: "OTHER",
      note: "why",
    });
    await repository.redriveById(idOf(row), { by: "ada" });

    expect((await stored()).payloadRevision).toBe(5);
  });

  describe("the sweeps back to PUBLISHED", () => {
    it("record nothing", async () => {
      const row = await aRow({ status: "FAILED" });

      await repository.updateFailedEvents();
      await repository.updateResubmittedEvents();

      expect(await stored()).toEqual({ ...row, status: "PUBLISHED" });
    });
  });

  it("lists a whole life in the order it was written", async () => {
    const row = await aRow();
    const id = idOf(row);
    const fail = async (message) => {
      const claimed = await claim();
      claimed.markAsFailed(new Error(message));
      await repository.update(claimed, CLAIM);
      await repository.updateFailedEvents();
      await repository.updateResubmittedEvents();
    };

    for (let n = 1; n <= MAX_RETRIES; n++) {
      await fail(`first ${n}`);
    }
    await repository.updateDeadEvents();
    await editAt(id, 0, 1);
    await repository.purgeById(id, {
      by: "ada",
      reasonCode: "OTHER",
      note: "why",
    });
    await repository.redriveById(id, { by: "ada" });
    await repository.updateResubmittedEvents();
    await fail("second 1");
    const claimed = await claim();
    claimed.markAsComplete();
    await repository.update(claimed, CLAIM);

    const detail = await repository.findDetailById(id);

    expect(detail.history.map(({ kind, message }) => message ?? kind)).toEqual([
      "first 1",
      "first 2",
      "first 3",
      "first 4",
      "first 5",
      "dead-lettered",
      "payload-edited",
      "purged",
      "redriven",
      "second 1",
    ]);
    expect(detail).toMatchObject({
      status: "COMPLETED",
      completionAttempts: 1,
    });
  });

  it("loses no entry when operators race on one row", async () => {
    const row = await aDeadRow();
    const id = idOf(row);

    const landed = await Promise.all([
      editAt(id, 0, 1).then((ok) => ok && "payload-edited"),
      repository
        .purgeById(id, { by: "ada", reasonCode: "OTHER", note: "why" })
        .then((ok) => ok && "purged"),
      repository.redriveById(id, { by: "ada" }).then((ok) => ok && "redriven"),
    ]);

    expect((await stored()).history.map(({ kind }) => kind).sort()).toEqual(
      landed.filter(Boolean).sort(),
    );
  });

  it("claims neither the history nor the last error", async () => {
    await aRow({ history: [{ kind: "redriven", at: COMPLETED_AT, by: "a" }] });
    const fromDocument = vi.spyOn(
      name === "inbox" ? Inbox : Outbox,
      "fromDocument",
    );

    await claim();
    const [[document]] = fromDocument.mock.calls;
    fromDocument.mockRestore();

    expect(document).not.toHaveProperty("history");
    expect(document).not.toHaveProperty("lastError");
  });
});

describe("a failure retrying cannot fix", () => {
  it("records the attempt and the death at one instant, in one save", async () => {
    await inboxRepository.insertOne(BOXES[0][1].aNewEvent());
    const [claimed] = await inboxRepository.claimEvents(CLAIM, LANE);
    claimed.markAsFailed(permanent("bad"));
    await inboxRepository.update(claimed, CLAIM);

    const row = await db.collection("inbox").findOne({});

    expect(row).toMatchObject({
      status: "DEAD_LETTER",
      completionAttempts: 1,
      errorKey: "Error: bad",
    });
    expect(row.history).toEqual([
      {
        kind: "attempt",
        at: AT,
        name: "Error",
        message: "bad",
        stack: expect.any(String),
      },
      { kind: "dead-lettered", at: row.history[0].at },
    ]);
  });
});
