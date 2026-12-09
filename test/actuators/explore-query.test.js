import { BSON, Decimal128, Long, MongoClient, ObjectId } from "mongodb";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { env } from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordStream } from "../../src/actuators/explore/record-stream.js";
import { startOf } from "../../src/common/raw-bson/document-start.js";
import { seedCaseReaderToken } from "../helpers/actuators.js";
import { operatorHeaders } from "../helpers/operator.js";
import { CASE_READER_TOKEN } from "../helpers/service-token.js";

let client;
let db;

const NOW = Date.UTC(2026, 9, 9, 12);
const TIME_LINE = { createdAt: -1, _id: -1 };
const ejson = (value) => BSON.EJSON.serialize(value, { relaxed: false });

const aCase = (n, overrides = {}) => ({
  _id: new ObjectId(),
  caseRef: `case-${n}`,
  workflowCode: "example-workflow",
  currentConfigVersion: "1.0.0",
  createdAt: new Date(NOW - n * 60_000),
  payload: { identifiers: { sbi: `90000000${n}` } },
  refs: [`ref:case-${n}`],
  ...overrides,
});

const headersOf = (headers = {}) => ({
  authorization: `Bearer ${CASE_READER_TOKEN}`,
  "content-type": "application/json",
  "accept-encoding": "identity",
  "x-explore-protocol": "1",
  "x-explore-query-id": randomUUID(),
  "x-explore-time-left-ms": "5000",
  ...operatorHeaders,
  ...headers,
});

// POST /actuators/explore/query, answered as the response itself.
const send = (body, headers = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      `${env.API_URL}/actuators/explore/query`,
      { method: "POST", headers: headersOf(headers) },
      (response) => resolve({ request, response }),
    );

    request.on("error", reject);
    request.end(JSON.stringify(body));
  });

const bodyOf = async (response) => {
  const chunks = [];

  for await (const chunk of response) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

const framesOf = (buf) => {
  const frames = [];

  for (let at = 0; at < buf.length;) {
    const length = buf.readInt32LE(at + 1);

    frames.push({ tag: buf[at], doc: buf.subarray(at + 1, at + 1 + length) });
    at += 1 + length;
  }

  return frames;
};

const records = async (body, headers) => {
  const { response } = await send(body, headers);
  const frames = framesOf(await bodyOf(response));

  return {
    response,
    records: frames.slice(0, -1).map(({ doc }) => doc),
    tags: frames.map(({ tag }) => tag),
    status: BSON.deserialize(frames.at(-1).doc, { promoteValues: false }),
  };
};

const json = async (body, headers) => {
  const { response } = await send(body, headers);

  return {
    statusCode: response.statusCode,
    body: JSON.parse((await bodyOf(response)).toString()),
  };
};

const find = (overrides = {}) => ({
  collection: "cases",
  op: "find",
  filter: {},
  hint: TIME_LINE,
  sort: TIME_LINE,
  limit: 100,
  ...overrides,
});

const storedRaw = (filter = {}) =>
  db.collection("cases").find(filter, { raw: true, sort: TIME_LINE }).toArray();

const audits = () =>
  db.collection("outbox").find({ segregationRef: "admin-explore" }).toArray();

const idleCursorsOn = async (collection) =>
  (
    await client
      .db("admin")
      .aggregate([
        { $currentOp: { idleCursors: true, allUsers: true } },
        {
          $match: {
            type: "idleCursor",
            ns: `${db.databaseName}.${collection}`,
          },
        },
      ])
      .toArray()
  ).length;

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;

  while (!(await check()) && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  return check();
};

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db();
  await seedCaseReaderToken(db);
});

afterAll(async () => {
  await client?.close(true);
});

describe("POST /actuators/explore/query", () => {
  it("streams each record as mongod stores it, in order, then done", async () => {
    await db.collection("cases").insertMany([1, 2, 3].map((n) => aCase(n)));

    const answer = await records(find());

    expect(answer.response.statusCode).toBe(200);
    expect(answer.response.headers["content-type"]).toBe(
      "application/octet-stream",
    );
    expect(answer.response.headers["cache-control"]).toBe("no-store");
    expect(answer.response.headers["content-encoding"]).toBeUndefined();
    expect(answer.tags).toEqual([1, 1, 1, 2]);
    expect(answer.records).toEqual(await storedRaw());
    expect(answer.status).toEqual({ status: "done", sent: new BSON.Int32(3) });
  });

  it("matches an Int64, a Decimal128, an ObjectId and a Date exactly", async () => {
    const target = aCase(1, {
      big: Long.fromString("9007199254740993"),
      price: Decimal128.fromString("1.10"),
    });

    await db.collection("cases").insertMany([
      target,
      aCase(2, {
        big: Long.fromString("9007199254740992"),
        price: Decimal128.fromString("1.11"),
      }),
    ]);

    for (const filter of [
      { _id: target._id },
      { createdAt: target.createdAt },
      { big: target.big },
      { price: target.price },
    ]) {
      const answer = await records(find({ filter: ejson(filter) }));
      const counted = await json({
        ...find({ filter: ejson(filter), op: "countDocuments" }),
        sort: undefined,
      });

      expect(answer.records).toEqual(await storedRaw(filter));
      expect(answer.records).toEqual(await storedRaw({ _id: target._id }));
      expect(counted.body).toEqual({ status: "done", count: 1 });
    }
  });

  it("ends with tooBig before passing 32 MiB, every record sent whole", async () => {
    const big = "x".repeat(10 * 1024 * 1024);

    await db
      .collection("cases")
      .insertMany([1, 2, 3, 4].map((n) => aCase(n, { blob: big })));

    const answer = await records(find({ limit: 10 }), {
      "x-explore-time-left-ms": "10000",
    });

    expect(answer.records).toHaveLength(3);
    expect(answer.records).toEqual((await storedRaw()).slice(0, 3));
    expect(answer.status).toEqual({
      status: "tooBig",
      sent: new BSON.Int32(3),
    });
  }, 60_000);

  it("closes the cursor on mongod when GAS goes before the end", async () => {
    await db
      .collection("cases")
      .insertMany(
        Array.from({ length: 3000 }, (_, n) =>
          aCase(n, { blob: "y".repeat(2000) }),
        ),
      );

    const { request, response } = await send(find({ limit: 20_001 }));

    await new Promise((resolve) => response.once("data", resolve));
    response.pause();

    expect(await until(async () => (await idleCursorsOn("cases")) > 0)).toBe(
      true,
    );

    request.destroy();
    expect(await until(async () => (await idleCursorsOn("cases")) === 0)).toBe(
      true,
    );
  });

  it("closes the cursor on mongod when GAS goes before its first batch returns", async () => {
    await db
      .collection("cases")
      .insertMany(Array.from({ length: 20 }, (_, n) => aCase(n)));

    const watched = await MongoClient.connect(env.MONGO_URI, {
      monitorCommands: true,
    });
    const commands = [];

    watched.on("commandStarted", ({ commandName }) =>
      commands.push(commandName),
    );
    watched.on("commandSucceeded", ({ commandName, reply }) =>
      commands.push(`${commandName} ${reply.cursor?.id ?? ""}`),
    );

    try {
      // Each record takes mongod 50ms, so its first batch of 5 takes 250ms.
      const cursor = watched
        .db()
        .collection("cases")
        .find(
          { $where: "sleep(50) || true" },
          { batchSize: 5, raw: true, maxTimeMS: 10_000 },
        );
      const ended = [];
      const stream = recordStream({
        cursor,
        limit: 20,
        deadline: Date.now() + 10_000,
        preview: undefined,
        onEnd: (end) => ended.push(end),
      });

      stream.once("data", () => {});
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(commands).toEqual(["find"]);

      stream.destroy();

      expect(await until(async () => commands.includes("killCursors"))).toBe(
        true,
      );
      expect(commands[1]).toMatch(/^find [1-9]/);
      expect(
        await until(async () => (await idleCursorsOn("cases")) === 0),
      ).toBe(true);
      expect(ended).toEqual([{ status: "gone", sent: 0 }]);
    } finally {
      await watched.close(true);
    }
  });

  it("ends with timeout when GAS reads past the deadline, mid-stream", async () => {
    await db
      .collection("cases")
      .insertMany(
        Array.from({ length: 2000 }, (_, n) =>
          aCase(n, { blob: "z".repeat(10_000) }),
        ),
      );

    const { response } = await send(find({ limit: 20_001 }), {
      "x-explore-time-left-ms": "1000",
    });

    const first = await new Promise((resolve) =>
      response.once("data", resolve),
    );

    response.pause();
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const frames = framesOf(
      Buffer.concat([first, await bodyOf(response.resume())]),
    );
    const status = BSON.deserialize(frames.at(-1).doc);

    expect(status.status).toBe("timeout");
    expect(status.sent).toBeGreaterThan(0);
    expect(status.sent).toBeLessThan(2000);
  });

  it("cuts an aggregate's documents to their previews at source", async () => {
    const target = aCase(1, { blob: "s".repeat(5000) });

    await db.collection("cases").insertOne(target);

    const answer = await records({
      collection: "cases",
      op: "aggregate",
      pipeline: [
        { $match: ejson({ _id: { $in: [target._id] } }) },
        { $replaceWith: { d: "$$ROOT" } },
      ],
      hint: { _id: 1 },
      limit: 1,
      preview: { field: "d" },
    });

    const [stored] = await storedRaw();
    const sent = BSON.deserialize(answer.records[0], { raw: true });
    const envelope = BSON.deserialize(Buffer.from(sent.d), { raw: true });

    expect(Buffer.from(envelope.doc)).toEqual(startOf(stored).doc);
    expect(BSON.deserialize(Buffer.from(sent.d))).toMatchObject({
      truncated: true,
      size: stored.length,
    });
    expect(answer.status.status.toString()).toBe("limit");
  });

  it("names the type $size was given when mongod refuses it", async () => {
    await db.collection("cases").insertOne(aCase(1));

    const answer = await records({
      collection: "cases",
      op: "aggregate",
      pipeline: [
        { $match: {} },
        { $replaceWith: { d: "$$ROOT" } },
        { $project: { n: { $size: "$d.caseRef" } } },
      ],
      hint: { _id: 1 },
      limit: 1,
    });

    expect(answer.status).toEqual({
      status: "mongoError",
      sent: new BSON.Int32(0),
      code: new BSON.Int32(17124),
      codeName: expect.any(String),
      sizeType: "string",
    });
  });

  it("audits a query once, at its first read, and a refused read not at all", async () => {
    const queryId = randomUUID();
    const headers = { "x-explore-query-id": queryId };

    await records(find(), headers);
    await json({ ...find({ op: "countDocuments" }), sort: undefined }, headers);

    const refused = await json(find({ filter: { $where: "1" } }), {
      "x-explore-query-id": randomUUID(),
    });

    expect(refused).toEqual({
      statusCode: 400,
      body: {
        statusCode: 400,
        reason: "EXPLORE_QUERY_REFUSED",
        refusal: "OPERATOR",
      },
    });

    const written = await audits();

    expect(written).toHaveLength(1);
    expect(written[0].event.audit.details).toMatchObject({
      collection: "cases",
      op: "find",
      queryId,
    });
  });

  it("reads the distinct values of one path through its index", async () => {
    await db
      .collection("cases")
      .insertMany([
        aCase(1),
        aCase(2, { workflowCode: "other-workflow" }),
        aCase(3),
      ]);

    const answer = await records({
      collection: "cases",
      op: "aggregate",
      pipeline: [{ $group: { _id: "$workflowCode" } }],
      hint: { workflowCode: 1, createdAt: -1, _id: -1 },
      limit: 10,
    });

    expect(
      answer.records.map((record) => BSON.deserialize(record)._id).sort(),
    ).toEqual(["example-workflow", "other-workflow"]);
    expect(answer.status).toEqual({ status: "done", sent: new BSON.Int32(2) });
  });

  it("counts a scan collection at once", async () => {
    const counted = await json({
      collection: "workflows",
      op: "estimatedDocumentCount",
    });

    expect(counted.statusCode).toBe(200);
    expect(counted.body).toEqual({
      status: "done",
      count: expect.any(Number),
    });
  });

  it("refuses a read of another protocol, auditing nothing", async () => {
    const refused = await json(find(), { "x-explore-protocol": "2" });

    expect(refused).toEqual({
      statusCode: 400,
      body: {
        statusCode: 400,
        reason: "EXPLORE_QUERY_REFUSED",
        refusal: "PROTOCOL",
      },
    });
    expect(await audits()).toHaveLength(0);
  });

  it("refuses a collection Explore may not read", async () => {
    const refused = await json(find({ collection: "access_tokens" }));

    expect(refused.body.refusal).toBe("COLLECTION");
  });

  it("refuses a caller without the service token", async () => {
    const { response } = await send(find(), { authorization: "Bearer nope" });

    expect(response.statusCode).toBe(401);
  });
});
