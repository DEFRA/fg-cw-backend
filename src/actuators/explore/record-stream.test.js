import { BSON } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { READ_ANSWER_BYTES } from "./limits.js";
import { endedStream, recordStream } from "./record-stream.js";

const raw = (doc) => BSON.serialize(doc);

// A cursor of raw records, failing with `error` after them if given, that
// counts how far it was read.
const cursorOf = (records, { error } = {}) => {
  let at = 0;

  return {
    taken: () => at,
    close: vi.fn(async () => {}),
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        if (at < records.length) {
          return { value: records[at++], done: false };
        }

        if (error) {
          throw error;
        }

        return { value: undefined, done: true };
      },
    }),
  };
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

const read = async (stream) => {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return framesOf(Buffer.concat(chunks));
};

const statusOf = (frames) =>
  BSON.deserialize(frames.at(-1).doc, { promoteValues: false });

const streamOf = (cursor, options = {}) => {
  const onEnd = vi.fn();
  const stream = recordStream({
    cursor,
    limit: 10,
    deadline: Date.now() + 60_000,
    onEnd,
    ...options,
  });

  return { stream, onEnd };
};

const RECORDS = [1, 2, 3].map((n) => raw({ _id: n, a: `record ${n}` }));

describe("recordStream", () => {
  it("sends each record's own bytes, tagged, then a done status", async () => {
    const cursor = cursorOf(RECORDS);
    const { stream, onEnd } = streamOf(cursor);

    const frames = await read(stream);

    expect(frames.map(({ tag }) => tag)).toEqual([1, 1, 1, 2]);
    expect(frames.slice(0, 3).map(({ doc }) => doc)).toEqual(RECORDS);
    expect(statusOf(frames)).toEqual({
      status: "done",
      sent: new BSON.Int32(3),
    });
    expect(cursor.close).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ status: "done", sent: 3 });
  });

  it("ends with limit once it has sent as many as it may", async () => {
    const cursor = cursorOf(RECORDS);
    const frames = await read(streamOf(cursor, { limit: 2 }).stream);

    expect(frames).toHaveLength(3);
    expect(statusOf(frames)).toEqual({
      status: "limit",
      sent: new BSON.Int32(2),
    });
    expect(cursor.taken()).toBe(2);
  });

  it("ends with limit when the last record is the limit's", async () => {
    const frames = await read(streamOf(cursorOf(RECORDS), { limit: 3 }).stream);

    expect(statusOf(frames).status).toBe("limit");
  });

  it("ends with tooBig, every record sent whole, before passing 32 MiB", async () => {
    const big = raw({ a: "x".repeat(10 * 1024 * 1024) });
    const cursor = cursorOf([big, big, big, big]);

    const frames = await read(streamOf(cursor).stream);
    const sent = frames.slice(0, -1);

    expect(sent).toHaveLength(3);
    expect(sent.every(({ doc }) => doc.equals(big))).toBe(true);
    expect(
      sent.reduce((total, { doc }) => total + 1 + doc.length, 0),
    ).toBeLessThanOrEqual(READ_ANSWER_BYTES);
    expect(statusOf(frames)).toEqual({
      status: "tooBig",
      sent: new BSON.Int32(3),
    });
  });

  it("ends with timeout once its deadline has passed, between records", async () => {
    const frames = await read(
      streamOf(cursorOf(RECORDS), { deadline: Date.now() - 1 }).stream,
    );

    expect(frames).toHaveLength(1);
    expect(statusOf(frames)).toEqual({
      status: "timeout",
      sent: new BSON.Int32(0),
    });
  });

  it("ends with timeout when mongod's maxTimeMS expires mid-stream", async () => {
    const error = Object.assign(new Error("operation exceeded time limit"), {
      code: 50,
      codeName: "MaxTimeMSExpired",
    });
    const frames = await read(streamOf(cursorOf(RECORDS, { error })).stream);

    expect(frames).toHaveLength(4);
    expect(statusOf(frames)).toEqual({
      status: "timeout",
      sent: new BSON.Int32(3),
    });
  });

  it("ends with mongod's code and name, never its message", async () => {
    const error = Object.assign(new Error("bad value Sentinel Farm 4417"), {
      code: 2,
      codeName: "BadValue",
    });
    const frames = await read(
      streamOf(cursorOf(RECORDS.slice(0, 1), { error })).stream,
    );

    expect(statusOf(frames)).toEqual({
      status: "mongoError",
      sent: new BSON.Int32(1),
      code: new BSON.Int32(2),
      codeName: "BadValue",
    });
    expect(frames.at(-1).doc.toString("latin1")).not.toContain("Sentinel");
  });

  it.each([
    [
      "The argument to $size must be an array, but was of type: string",
      { sizeType: "string" },
    ],
    [
      "The argument to $size must be an array, but was of type: missing",
      { sizeType: "missing" },
    ],
    ["PlanExecutor error during aggregation :: caused by :: Sentinel", {}],
    [
      `The argument to $size must be an array, but was of type: ${"a".repeat(25)}`,
      {},
    ],
  ])(
    "names the type $size was given, from %j, only when it reads as one",
    async (message, named) => {
      const error = Object.assign(new Error(message), {
        code: 17124,
        codeName: "Location17124",
      });
      const frames = await read(streamOf(cursorOf([], { error })).stream);

      expect(statusOf(frames)).toEqual({
        status: "mongoError",
        sent: new BSON.Int32(0),
        code: new BSON.Int32(17124),
        codeName: "Location17124",
        ...named,
      });
    },
  );

  it("ends with ownerError on a failure that is not mongod's", async () => {
    const error = Object.assign(new Error("connection reset"), {
      code: "ECONNRESET",
    });
    const frames = await read(streamOf(cursorOf(RECORDS, { error })).stream);

    expect(statusOf(frames)).toEqual({
      status: "ownerError",
      sent: new BSON.Int32(3),
    });
  });

  it("reads no further ahead than the reader takes", async () => {
    const many = Array.from({ length: 1000 }, (_, n) =>
      raw({ _id: n, a: "x".repeat(1000) }),
    );
    const cursor = cursorOf(many);
    const { stream } = streamOf(cursor, { limit: 1000 });

    stream.read(0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(cursor.taken()).toBeLessThan(100);

    const frames = await read(stream);

    expect(frames).toHaveLength(1001);
    expect(cursor.taken()).toBe(1000);
  });

  it("closes the cursor, and says GAS went, when it is destroyed", async () => {
    const cursor = cursorOf(RECORDS);
    const { stream, onEnd } = streamOf(cursor);

    stream.read(0);
    stream.destroy();
    await new Promise((resolve) => stream.once("close", resolve));

    expect(cursor.close).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: "gone" }),
    );
  });

  it("closes the cursor only once a read of it pending when GAS went has returned", async () => {
    const pending = Promise.withResolvers();
    const cursor = {
      close: vi.fn(async () => {}),
      [Symbol.asyncIterator]: () => ({ next: () => pending.promise }),
    };
    const { stream, onEnd } = streamOf(cursor);

    stream.read(0);
    await new Promise((resolve) => setImmediate(resolve));
    stream.destroy();
    await new Promise((resolve) => setImmediate(resolve));

    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ status: "gone", sent: 0 });
    expect(cursor.close).not.toHaveBeenCalled();

    pending.resolve({ value: RECORDS[0], done: false });
    await new Promise((resolve) => stream.once("close", resolve));

    expect(cursor.close).toHaveBeenCalledOnce();
  });

  it("closes the cursor when a read of it pending when GAS went fails", async () => {
    const pending = Promise.withResolvers();
    const cursor = {
      close: vi.fn(async () => {}),
      [Symbol.asyncIterator]: () => ({ next: () => pending.promise }),
    };
    const { stream } = streamOf(cursor);

    stream.read(0);
    await new Promise((resolve) => setImmediate(resolve));
    stream.destroy();
    pending.reject(Object.assign(new Error("interrupted"), { code: 11601 }));
    await new Promise((resolve) => stream.once("close", resolve));

    expect(cursor.close).toHaveBeenCalledOnce();
  });

  it("closes the cursor once, however it ends", async () => {
    const cursor = cursorOf(RECORDS);
    const { stream } = streamOf(cursor, { limit: 1 });

    stream.read(0);
    await new Promise((resolve) => setTimeout(resolve, 10));
    stream.destroy();
    await new Promise((resolve) => stream.once("close", resolve));

    expect(cursor.close).toHaveBeenCalledTimes(1);
  });

  describe("preview", () => {
    it("sends a find's records as their preview envelopes", async () => {
      const record = raw({ _id: 1, a: "x".repeat(500) });
      const frames = await read(
        streamOf(cursorOf([record]), { preview: true }).stream,
      );

      const envelope = BSON.deserialize(frames[0].doc);

      expect(Object.keys(envelope)).toEqual([
        "doc",
        "truncated",
        "quotedKey",
        "size",
        "valueCount",
      ]);
      expect(envelope).toMatchObject({
        truncated: true,
        quotedKey: false,
        size: record.length,
        valueCount: 2,
      });
      expect(envelope.doc._id).toBe(1);
    });

    it("replaces an aggregate's field with its envelope, in place", async () => {
      const inner = { _id: 7, b: [1, 2] };
      const result = raw({ k: "key", d: inner, i0: 3 });
      const frames = await read(
        streamOf(cursorOf([result]), { preview: { field: "d" } }).stream,
      );

      const sent = BSON.deserialize(frames[0].doc);

      expect(Object.keys(sent)).toEqual(["k", "d", "i0"]);
      expect(sent.k).toBe("key");
      expect(sent.i0).toBe(3);
      expect(sent.d).toEqual({
        doc: inner,
        truncated: false,
        quotedKey: false,
        size: raw(inner).length,
        // _id, b, and b's two items.
        valueCount: 4,
      });
    });

    it("ends with ownerError when a result holds no such document", async () => {
      const frames = await read(
        streamOf(cursorOf([raw({ d: "text" })]), { preview: { field: "d" } })
          .stream,
      );

      expect(statusOf(frames)).toEqual({
        status: "ownerError",
        sent: new BSON.Int32(0),
      });
    });

    it("counts the envelopes against the byte cap, not the records", async () => {
      const big = raw({ a: "x".repeat(10 * 1024 * 1024) });
      const frames = await read(
        streamOf(cursorOf([big, big, big, big, big]), { preview: true }).stream,
      );

      expect(statusOf(frames)).toEqual({
        status: "done",
        sent: new BSON.Int32(5),
      });
    });
  });
});

describe("endedStream", () => {
  it("sends its status record alone, with no records", async () => {
    const frames = await read(endedStream({ status: "timeout" }));

    expect(frames.map(({ tag }) => tag)).toEqual([0x02]);
    expect(statusOf(frames)).toEqual({
      status: "timeout",
      sent: new BSON.Int32(0),
    });
  });
});
