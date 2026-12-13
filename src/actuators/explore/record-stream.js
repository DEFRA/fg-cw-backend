import { BSON } from "mongodb";
import { Readable } from "node:stream";
import { MAX_TIME_MS_EXPIRED } from "../../common/buckets/engine.js";
import { logger } from "../../common/logger.js";
import { READ_ANSWER_BYTES } from "./limits.js";
import { previewOf } from "./preview-envelope.js";

// A find or aggregate's answer: each record as mongod returned it (or its
// preview), framed by a tag byte, then one status record. Records are read
// only as GAS takes them, so a slow reader holds back the cursor, not memory.
// (fg-gas-backend's explore-query-contract.md, "Records".)

const RECORD = 0x01;
const STATUS = 0x02;

const SIZE_NOT_ARRAY = 17124;
const SIZE_TYPE =
  /The argument to \$size must be an array, but was of type: ([A-Za-z]+)$/;
const TYPE_NAME = /^[A-Za-z]{1,24}$/;

const tag = (value) => Buffer.of(value);

// mongod's own code and name for why it failed, never its message, which
// may quote a value; for `$size` of a non-array, the type it was given.
const sizeTypeOf = (error) => {
  const type = SIZE_TYPE.exec(String(error.message ?? ""))?.[1];

  return TYPE_NAME.test(type ?? "") ? { sizeType: type } : {};
};

export const endOfError = (error) => {
  if (error?.code === MAX_TIME_MS_EXPIRED) {
    return { status: "timeout" };
  }

  if (typeof error?.code !== "number") {
    return { status: "ownerError" };
  }

  return {
    status: "mongoError",
    code: new BSON.Int32(error.code),
    codeName: String(error.codeName ?? ""),
    ...(error.code === SIZE_NOT_ARRAY && sizeTypeOf(error)),
  };
};

const statusFrame = (end, sent) =>
  Buffer.concat([
    tag(STATUS),
    BSON.serialize({ status: end.status, sent: new BSON.Int32(sent), ...end }),
  ]);

// An answer that ended before any read was started: its status record alone.
export const endedStream = (end) =>
  Readable.from([statusFrame(end, 0)], { objectMode: false });

// Until the reader wants more: Node asks again by calling read().
const wanted = (state) =>
  new Promise((resolve) => {
    state.resume = resolve;
  });

const nextRecord = async (state) => {
  state.reading = state.records.next();

  const { value, done } = await state.reading;

  return done ? null : state.cut(value);
};

// How the answer ends, or null if GAS went first.
const pump = async (state) => {
  const { stream, limit, deadline } = state;

  while (!stream.destroyed) {
    if (state.sent >= limit) {
      return { status: "limit" };
    }

    if (Date.now() >= deadline) {
      return { status: "timeout" };
    }

    const record = await nextRecord(state);

    if (record === null) {
      return { status: "done" };
    }

    if (state.bytes + 1 + record.length > READ_ANSWER_BYTES) {
      return { status: "tooBig" };
    }

    state.bytes += 1 + record.length;
    state.sent += 1;

    if (
      !stream.destroyed &&
      !stream.push(Buffer.concat([tag(RECORD), record]))
    ) {
      await wanted(state);
    }
  }

  return null;
};

// `cursor` is a read-only view's: its records as raw BSON. `onEnd` is told
// once how the answer ended, or that GAS went before it did (`gone`).
export const recordStream = ({ cursor, limit, deadline, preview, onEnd }) => {
  const state = {
    sent: 0,
    bytes: 0,
    started: false,
    resume: null,
    reading: null,
    ended: false,
    limit,
    deadline,
    cut: previewOf(preview),
    records: cursor[Symbol.asyncIterator](),
  };

  // Closed once, and only once no read of it is pending: the driver kills
  // the cursor on mongod only if no other close of it has ended its session
  // first, and a close while its first batch is pending ends the session
  // before the cursor has an id to kill. One left open there times out only
  // in ten minutes.
  let closing = null;
  const close = () => {
    closing ??= Promise.allSettled([state.reading])
      .then(() => cursor.close())
      .catch((error) =>
        logger.warn(
          `Explore read's cursor not closed: ${error?.name} ${error?.code ?? ""}`,
        ),
      );

    return closing;
  };

  const endWith = (end) => {
    if (!state.ended) {
      state.ended = true;
      onEnd(end);
    }
  };

  const run = async () => {
    const end = await pump(state).catch(endOfError);

    await close();

    if (!state.stream.destroyed) {
      state.stream.push(statusFrame(end, state.sent));
      state.stream.push(null);
      endWith({ ...end, sent: state.sent });
    }
  };

  state.stream = new Readable({
    read() {
      if (state.resume) {
        const resume = state.resume;

        state.resume = null;
        resume();
        return;
      }

      if (!state.started) {
        state.started = true;
        // run answers every failure with a status frame, so this only
        // catches what that could not send.
        run().catch((error) =>
          logger.warn(`Explore read not answered: ${error?.name}`),
        );
      }
    },
    destroy(error, callback) {
      endWith({ status: "gone", sent: state.sent });
      state.resume?.();
      close().then(() => callback(error));
    },
  });

  return state.stream;
};
