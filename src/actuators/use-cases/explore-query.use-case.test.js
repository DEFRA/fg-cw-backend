import { BSON } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATOR_ID, OPERATOR_NAME } from "../../../test/helpers/operator.js";
import { auditBeforeRead } from "../../common/audited-read.js";
import { readCollection } from "../../common/read-only.js";
import { exploreReadRooms } from "../explore/read-rooms.js";
import { exploreQueryUseCase } from "./explore-query.use-case.js";

vi.mock("../../common/audited-read.js");
vi.mock("../../common/read-only.js");
vi.mock("../../common/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const OPERATOR = { id: OPERATOR_ID, name: OPERATOR_NAME };
const SENTINEL = "Sentinel Farm 4417";
const LINE = { workflowCode: 1, createdAt: -1, _id: -1 };

// As the driver is handed it: read from canonical EJSON, so Int32s.
const asRead = (value) => BSON.EJSON.deserialize(value, { relaxed: false });

let queries = 0;

// A query id of its own for each test, so none is remembered as audited.
const nextQueryId = () =>
  `00000000-0000-4000-8000-${String(++queries).padStart(12, "0")}`;

const cursorOf = (records = []) => {
  let at = 0;

  return {
    close: vi.fn(async () => {}),
    [Symbol.asyncIterator]: () => ({
      next: async () =>
        at < records.length
          ? { value: records[at++], done: false }
          : { value: undefined, done: true },
    }),
  };
};

let view;

const readOf = (body, overrides = {}) =>
  exploreQueryUseCase({
    body,
    operator: OPERATOR,
    queryId: nextQueryId(),
    timeLeftMs: 4500,
    ...overrides,
  });

const find = (overrides = {}) => ({
  collection: "cases",
  op: "find",
  filter: { caseRef: SENTINEL },
  hint: LINE,
  limit: 10,
  ...overrides,
});

const count = (overrides = {}) => find({ op: "countDocuments", ...overrides });

const drained = async (stream) => {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

const errorOf = (promise) =>
  promise.then(
    () => null,
    (error) => error,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);

  view = {
    find: vi.fn(() => cursorOf([BSON.serialize({ _id: 1 })])),
    aggregate: vi.fn(() => cursorOf()),
    countDocuments: vi.fn(async () => 3),
    estimatedDocumentCount: vi.fn(async () => 12),
  };
  readCollection.mockReturnValue(view);
  auditBeforeRead.mockResolvedValue();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("exploreQueryUseCase", () => {
  it("counts on the read-only view with the owner's options", async () => {
    const answer = await readOf(count());

    expect(answer).toEqual({ count: { status: "done", count: 3 } });
    expect(readCollection).toHaveBeenCalledWith("cases");
    expect(view.countDocuments).toHaveBeenCalledWith(
      { caseRef: SENTINEL },
      {
        hint: LINE,
        maxTimeMS: 4500,
        readPreference: "secondaryPreferred",
        limit: 10,
      },
    );
  });

  it("never reads for longer than Caseworking's own cap", async () => {
    await readOf(count(), { timeLeftMs: 60_000 });

    expect(view.countDocuments.mock.calls[0][1].maxTimeMS).toBe(10_000);
  });

  it("counts a scan collection at once, with no hint", async () => {
    const answer = await readOf({
      collection: "config_versions",
      op: "estimatedDocumentCount",
    });

    expect(answer).toEqual({ count: { status: "done", count: 12 } });
    expect(view.estimatedDocumentCount).toHaveBeenCalledWith({
      maxTimeMS: 4500,
      readPreference: "secondaryPreferred",
    });
  });

  it.each([
    [{ code: 50, codeName: "MaxTimeMSExpired" }, { status: "timeout" }],
    [
      { code: 2, codeName: "BadValue", message: SENTINEL },
      { status: "mongoError", code: 2, codeName: "BadValue" },
    ],
    [{ message: "connection closed" }, { status: "ownerError" }],
  ])("answers a count that failed with %j as %j", async (failure, answer) => {
    view.countDocuments.mockRejectedValue(
      Object.assign(new Error(failure.message), failure),
    );

    const { count: counted } = await readOf(count());

    expect(counted).toEqual(answer);
    expect(exploreReadRooms.running()).toBe(0);
  });

  it("finds raw records, as asked, with the owner's options", async () => {
    const { records } = await readOf(
      find({
        projection: { caseRef: 1 },
        sort: { createdAt: -1, _id: -1 },
        skip: 2,
      }),
    );

    await drained(records);

    expect(view.find).toHaveBeenCalledWith(
      { caseRef: SENTINEL },
      {
        hint: LINE,
        maxTimeMS: 4500,
        readPreference: "secondaryPreferred",
        projection: asRead({ caseRef: 1 }),
        sort: asRead({ createdAt: -1, _id: -1 }),
        skip: 2,
        limit: 10,
        allowDiskUse: false,
        batchSize: 1000,
        raw: true,
      },
    );
  });

  it("aggregates with its limit as the last stage", async () => {
    const { records } = await readOf({
      collection: "cases",
      op: "aggregate",
      pipeline: [{ $match: { caseRef: SENTINEL } }],
      hint: { _id: 1 },
      limit: 7,
    });

    await drained(records);

    expect(view.aggregate).toHaveBeenCalledWith(
      [{ $match: { caseRef: SENTINEL } }, { $limit: 7 }],
      expect.objectContaining({
        hint: { _id: 1 },
        allowDiskUse: false,
        raw: true,
        readPreference: "secondaryPreferred",
      }),
    );
  });

  it("refuses a read that fails its checks, reading and auditing nothing", async () => {
    const error = await errorOf(readOf(find({ hint: undefined })));

    expect(error.output.statusCode).toBe(400);
    expect(error.output.payload).toEqual({
      statusCode: 400,
      reason: "EXPLORE_QUERY_REFUSED",
      refusal: "HINT",
    });
    expect(auditBeforeRead).not.toHaveBeenCalled();
    expect(readCollection).not.toHaveBeenCalled();
    expect(exploreReadRooms.running()).toBe(0);
  });

  describe("rooms", () => {
    it("answers 429 past 8 reads at once on the instance", async () => {
      const streams = await Promise.all(
        Array.from({ length: 8 }, () => readOf(find())),
      );

      const error = await errorOf(readOf(find()));

      expect(error.output.statusCode).toBe(429);
      expect(error.output.payload).toEqual({
        statusCode: 429,
        reason: "EXPLORE_QUERY_BUSY",
      });

      await Promise.all(streams.map(({ records }) => drained(records)));

      expect(exploreReadRooms.running()).toBe(0);
      expect((await readOf(count())).count.status).toBe("done");
    });

    it("answers 429 past 4 reads at once for one query", async () => {
      const queryId = nextQueryId();
      const streams = await Promise.all(
        Array.from({ length: 4 }, () => readOf(find(), { queryId })),
      );

      expect(
        (await errorOf(readOf(find(), { queryId }))).output.statusCode,
      ).toBe(429);
      expect((await readOf(count())).count.status).toBe("done");

      streams[0].records.destroy();
      await new Promise((resolve) => streams[0].records.once("close", resolve));

      expect((await readOf(count(), { queryId })).count.status).toBe("done");

      await Promise.all(
        streams.slice(1).map(({ records }) => drained(records)),
      );
      expect(exploreReadRooms.running()).toBe(0);
    });

    it("releases a read's room when its audit fails", async () => {
      auditBeforeRead.mockRejectedValue(new Error("audit down"));

      await expect(readOf(count())).rejects.toThrow("audit down");
      expect(exploreReadRooms.running()).toBe(0);
    });
  });

  describe("time", () => {
    it("gives a read only the time left once its audit is written", async () => {
      auditBeforeRead.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 4000);
      });

      await readOf(count());

      expect(view.countDocuments.mock.calls[0][1].maxTimeMS).toBe(500);
    });

    it("answers a count timeout, unread, when its audit took all its time", async () => {
      auditBeforeRead.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 4500);
      });

      expect(await readOf(count())).toEqual({ count: { status: "timeout" } });
      expect(view.countDocuments).not.toHaveBeenCalled();
      expect(exploreReadRooms.running()).toBe(0);
    });

    it("answers records timeout, sent 0, unread, when its audit took all its time", async () => {
      auditBeforeRead.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 5000);
      });

      const { records } = await readOf(find());
      const answer = await drained(records);

      expect(answer[0]).toBe(0x02);
      expect(
        BSON.deserialize(answer.subarray(1), { promoteValues: false }),
      ).toEqual({
        status: "timeout",
        sent: new BSON.Int32(0),
      });
      expect(answer.length).toBe(1 + answer.readInt32LE(1));
      expect(readCollection).not.toHaveBeenCalled();
      expect(exploreReadRooms.running()).toBe(0);
    });
  });

  describe("audit", () => {
    it("audits a query's collection once, at its first read of it, never what it asked", async () => {
      const queryId = nextQueryId();

      await readOf(count(), { queryId });
      await readOf(count(), { queryId });
      await readOf(count(), { queryId: nextQueryId() });

      expect(auditBeforeRead).toHaveBeenCalledTimes(2);
      expect(auditBeforeRead.mock.calls[0][0]).toEqual({
        entities: [
          {
            entity: "EXPLORE_COLLECTION",
            action: "EXPLORE_QUERY",
            entityid: "cases",
          },
        ],
        details: {
          security: { actor: OPERATOR },
          collection: "cases",
          op: "countDocuments",
          queryId,
        },
        security: { pmccode: "0706" },
        segregationRef: "admin-explore",
      });
      expect(JSON.stringify(auditBeforeRead.mock.calls)).not.toContain(
        "Sentinel",
      );
    });

    it("audits each collection a query reads, once each, with its first read's op", async () => {
      const queryId = nextQueryId();
      const scan = (collection) => ({
        collection,
        op: "estimatedDocumentCount",
      });

      await readOf(scan("config_versions"), { queryId });
      await readOf(scan("workflows"), { queryId });
      await readOf(scan("config_versions"), { queryId });
      await readOf(count(), { queryId });
      await drained((await readOf(find(), { queryId })).records);

      expect(auditBeforeRead).toHaveBeenCalledTimes(3);
      expect(
        auditBeforeRead.mock.calls.map(([{ details }]) => [
          details.queryId,
          details.collection,
          details.op,
        ]),
      ).toEqual([
        [queryId, "config_versions", "estimatedDocumentCount"],
        [queryId, "workflows", "estimatedDocumentCount"],
        [queryId, "cases", "countDocuments"],
      ]);
    });

    it("audits a query's collection again at its next read when its audit failed", async () => {
      const queryId = nextQueryId();

      auditBeforeRead.mockRejectedValueOnce(new Error("audit down"));

      await expect(readOf(count(), { queryId })).rejects.toThrow();
      await readOf(count(), { queryId });

      expect(auditBeforeRead).toHaveBeenCalledTimes(2);
    });

    it("has a concurrent read of a query's collection wait for its first read's audit", async () => {
      const queryId = nextQueryId();
      const { promise, resolve } = Promise.withResolvers();

      auditBeforeRead.mockReturnValueOnce(promise);

      const first = readOf(count(), { queryId });
      const second = readOf(count(), { queryId });

      await new Promise((resolve) => setImmediate(resolve));

      expect(view.countDocuments).not.toHaveBeenCalled();

      resolve();
      await Promise.all([first, second]);

      expect(auditBeforeRead).toHaveBeenCalledOnce();
      expect(view.countDocuments).toHaveBeenCalledTimes(2);
    });

    it("fails a concurrent read of a query's collection, unread, when its first read's audit fails", async () => {
      const queryId = nextQueryId();
      const { promise, reject } = Promise.withResolvers();

      auditBeforeRead.mockReturnValueOnce(promise);

      const first = readOf(count(), { queryId });
      const second = readOf(find(), { queryId });

      reject(new Error("audit down"));

      await expect(first).rejects.toThrow("audit down");
      await expect(second).rejects.toThrow("audit down");
      expect(view.countDocuments).not.toHaveBeenCalled();
      expect(view.find).not.toHaveBeenCalled();
      expect(auditBeforeRead).toHaveBeenCalledOnce();
      expect(exploreReadRooms.running()).toBe(0);
    });

    it("audits before reading", async () => {
      auditBeforeRead.mockImplementation(async () => {
        expect(view.countDocuments).not.toHaveBeenCalled();
      });

      await readOf(count());

      expect(view.countDocuments).toHaveBeenCalled();
    });
  });
});
