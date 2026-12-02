import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../common/mongo-client.js";
import { append, appendEdit } from "../../events/event-history.js";
import { nextRevision } from "../../events/payload-revision.js";
import { actuatorBoxQueries } from "./actuator-box.repository.js";

vi.mock("../../common/mongo-client.js");

const ID = "665f1c2e9a1b2c3d4e5f6a7b";
// The configured default: every actuator read is bounded by it.
const MAX_TIME_MS = 3000;

const queriesFor = (overrides = {}) =>
  actuatorBoxQueries({
    collection: "some-box",
    box: "outbox",
    maxRetries: 7,
    resubmittedStatus: "AGAIN",
    ...overrides,
  });

describe("actuatorBoxQueries detail and status", () => {
  it("reads the detail from the primary, without the claim fields, with the box's retry cap", async () => {
    const findOne = vi.fn().mockResolvedValue({
      _id: new ObjectId(ID),
      status: "DEAD_LETTER",
      event: {},
    });
    db.collection.mockReturnValue({ findOne });

    const detail = await queriesFor().findDetailById(ID);

    expect(findOne).toHaveBeenCalledWith(
      { _id: new ObjectId(ID) },
      {
        projection: {
          claimedBy: 0,
          claimExpiresAt: 0,
          "history.received": 0,
        },
        readPreference: "primary",
        maxTimeMS: MAX_TIME_MS,
      },
    );
    expect(detail.maxAttempts).toBe(7);
  });

  it("returns a null detail when there is no such row", async () => {
    db.collection.mockReturnValue({ findOne: vi.fn().mockResolvedValue(null) });

    expect(await queriesFor().findDetailById(ID)).toBeNull();
  });

  it("reads only the status for the 404-vs-409 decision", async () => {
    const findOne = vi.fn().mockResolvedValue({ status: "COMPLETED" });
    db.collection.mockReturnValue({ findOne });

    expect(await queriesFor().findStatusById(ID, "session")).toBe("COMPLETED");
    expect(findOne).toHaveBeenCalledWith(
      { _id: new ObjectId(ID) },
      { projection: { status: 1 }, session: "session", maxTimeMS: MAX_TIME_MS },
    );
  });

  it("returns a null status for an unknown id", async () => {
    db.collection.mockReturnValue({ findOne: vi.fn().mockResolvedValue(null) });

    expect(await queriesFor().findStatusById(ID)).toBeNull();
  });
});

describe("actuatorBoxQueries findAttemptStatusById", () => {
  it("reads the status and the count alone from the primary, with the box's retry cap", async () => {
    const findOne = vi
      .fn()
      .mockResolvedValue({ status: "FAILED", completionAttempts: 2 });
    db.collection.mockReturnValue({ findOne });

    expect(await queriesFor().findAttemptStatusById(ID)).toEqual({
      status: "FAILED",
      completionAttempts: 2,
      maxAttempts: 7,
    });
    expect(findOne).toHaveBeenCalledWith(
      { _id: new ObjectId(ID) },
      {
        projection: { _id: 0, status: 1, completionAttempts: 1 },
        readPreference: "primary",
        maxTimeMS: MAX_TIME_MS,
      },
    );
  });

  it("answers null for an unknown id", async () => {
    db.collection.mockReturnValue({ findOne: vi.fn().mockResolvedValue(null) });

    expect(await queriesFor().findAttemptStatusById(ID)).toBeNull();
  });
});

describe("actuatorBoxQueries redriveById", () => {
  it("redrives with one conditional update filtered on the redrivable statuses", async () => {
    const _id = new ObjectId(ID);
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    expect(await queriesFor().redriveById(ID, { by: "ada" })).toBe(true);
    expect(updateOne).toHaveBeenCalledWith(
      { _id, status: { $in: ["DEAD_LETTER", "PURGED"] } },
      [
        {
          $set: {
            status: "AGAIN",
            completionAttempts: 0,
            expireAt: null,
            claimedBy: null,
            claimExpiresAt: null,
            errorKey: {
              $cond: [
                { $eq: ["$errorKey", "No error recorded"] },
                null,
                "$errorKey",
              ],
            },
            payloadRevision: nextRevision,
            history: append({
              kind: "redriven",
              at: expect.any(String),
              by: "ada",
            }),
          },
        },
      ],
      { session: undefined },
    );
  });

  it("answers false when the conditional update matched nothing", async () => {
    db.collection.mockReturnValue({
      updateOne: vi.fn().mockResolvedValue({ matchedCount: 0 }),
    });

    expect(await queriesFor().redriveById(ID, { by: null })).toBe(false);
  });

  it("accepts a PURGED row as well as a DEAD_LETTER one", async () => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    await queriesFor().redriveById(ID, { by: null });

    const [filter] = updateOne.mock.calls.at(-1);

    expect(filter.status.$in).toContain("PURGED");
    expect(filter.status.$in).toContain("DEAD_LETTER");
  });
});

describe("actuatorBoxQueries purgeById", () => {
  const purgeCall = async (command) => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    await queriesFor().purgeById(ID, command);

    return updateOne.mock.calls.at(-1);
  };

  it("purges with one conditional update fenced on DEAD_LETTER alone", async () => {
    const [filter] = await purgeCall({
      by: "ada",
      reasonCode: "BROKEN_PAYLOAD",
      note: null,
    });

    expect(filter).toEqual({ _id: new ObjectId(ID), status: "DEAD_LETTER" });
  });

  it("leaves the row PURGED with the reason, the operator and a deletion date", async () => {
    const [, update] = await purgeCall({
      by: "ada",
      reasonCode: "SENT_IN_ERROR",
      note: "duplicate",
    });

    expect(update).toEqual([
      {
        $set: {
          status: "PURGED",
          expireAt: expect.any(Date),
          payloadRevision: nextRevision,
          history: append({
            kind: "purged",
            at: expect.any(String),
            by: "ada",
            reasonCode: "SENT_IN_ERROR",
            note: "duplicate",
          }),
        },
      },
    ]);
  });

  // The update joins the caller's transaction, so it commits with the audit
  // event the use case writes beside it.
  it("passes the caller's session to the update", async () => {
    const session = { id: "the-transaction" };

    const [, , options] = await purgeCall({
      reasonCode: "OTHER",
      note: "why",
      session,
    });

    expect(options).toEqual({ session });
  });

  it("answers false when the conditional update matched nothing", async () => {
    db.collection.mockReturnValue({
      updateOne: vi.fn().mockResolvedValue({ matchedCount: 0 }),
    });

    expect(
      await queriesFor().purgeById(ID, { reasonCode: "BROKEN_PAYLOAD" }),
    ).toBe(false);
  });
});

describe("actuatorBoxQueries findEditableById", () => {
  it("reads what an edit is checked against, bounded and inside the caller's session", async () => {
    const doc = { _id: new ObjectId(ID), event: { id: "evt-1" } };
    const findOne = vi.fn().mockResolvedValue(doc);
    db.collection.mockReturnValue({ findOne });

    expect(await queriesFor().findEditableById(ID, "session")).toBe(doc);
    expect(db.collection).toHaveBeenCalledWith("some-box");
    expect(findOne).toHaveBeenCalledWith(
      { _id: new ObjectId(ID) },
      {
        projection: {
          status: 1,
          payloadRevision: 1,
          event: 1,
        },
        session: "session",
        maxTimeMS: MAX_TIME_MS,
      },
    );
  });

  it("answers null for an unknown id", async () => {
    db.collection.mockReturnValue({ findOne: vi.fn().mockResolvedValue(null) });

    expect(await queriesFor().findEditableById(ID)).toBeNull();
  });
});

describe("actuatorBoxQueries editPayloadById", () => {
  const EDITED = { id: "evt-1", type: "t.new", data: { amount: 12 } };

  const editCall = async (command, overrides) => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    await queriesFor(overrides).editPayloadById(ID, {
      event: EDITED,
      by: "ada",
      note: "why",
      ...command,
    });

    return updateOne.mock.calls.at(-1);
  };

  it("fences a first edit on the redrivable statuses and a missing counter", async () => {
    const [filter] = await editCall({ revision: 0 });

    expect(filter).toEqual({
      _id: new ObjectId(ID),
      status: { $in: ["DEAD_LETTER", "PURGED"] },
      payloadRevision: { $exists: false },
    });
  });

  it("fences a later edit on the exact counter", async () => {
    const [filter] = await editCall({ revision: 2 });

    expect(filter.payloadRevision).toBe(2);
  });

  it("replaces the payload, counts the edit and records who made it and why", async () => {
    const [, [{ $set }]] = await editCall({ revision: 1 });

    expect($set).toEqual({
      event: { $literal: EDITED },
      payloadRevision: 2,
      history: appendEdit({
        kind: "payload-edited",
        at: expect.any(String),
        by: "ada",
        note: "why",
      }),
    });
  });

  it("sets the columns the box derives from the new payload", async () => {
    const [, update] = await editCall(
      { revision: 1 },
      { editColumns: (event) => ({ type: event.type }) },
    );

    expect(update[0].$set.type).toEqual({ $literal: "t.new" });
  });

  it("passes the caller's session to the update", async () => {
    const session = { id: "the-transaction" };

    const [, , options] = await editCall({ revision: 0, session });

    expect(options).toEqual({ session });
  });

  it("answers false when the fenced update matched nothing", async () => {
    db.collection.mockReturnValue({
      updateOne: vi.fn().mockResolvedValue({ matchedCount: 0 }),
    });

    expect(
      await queriesFor().editPayloadById(ID, { event: EDITED, revision: 0 }),
    ).toBe(false);
  });
});
