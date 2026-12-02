import { ObjectId } from "mongodb";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { config } from "../../common/config.js";
import { db } from "../../common/mongo-client.js";
import { append, TERMINAL_STATUSES } from "../../events/event-history.js";
import { Inbox, InboxStatus } from "../models/inbox.js";
import {
  claimEvents,
  countDeadLetters,
  editPayloadById,
  findByMessageId,
  findDetailById,
  findNextMessage,
  insertOne,
  processExpiredEvents,
  redriveById,
  update,
  updateDeadEvents,
  updateFailedEvents,
  updateResubmittedEvents,
} from "./inbox.repository.js";

vi.mock("../../common/mongo-client.js");

const createMockInbox = (id, time) => {
  return Inbox.createMock({
    _id: id,
    event: {
      time,
    },
  });
};

describe("inbox.repository", () => {
  it("should count dead letters by status", async () => {
    const countDocuments = vi.fn().mockResolvedValue(3);
    db.collection.mockReturnValue({ countDocuments });

    expect(await countDeadLetters()).toBe(3);

    expect(countDocuments).toHaveBeenCalledWith({ status: "DEAD_LETTER" });
  });

  it("should find next message excluding locked segregationRefs", async () => {
    const lockIds = ["ref-1", "ref-2"];
    const mockDoc = { segregationRef: "ref-3" };
    const findOne = vi.fn().mockResolvedValue(mockDoc);

    db.collection.mockReturnValue({ findOne });

    const result = await findNextMessage(lockIds);

    expect(findOne).toHaveBeenCalledWith(
      {
        status: { $eq: InboxStatus.PUBLISHED },
        claimedBy: { $eq: null },
        completionAttempts: {
          $lt: parseInt(config.get("inbox.inboxMaxRetries")),
        },
        segregationRef: { $nin: lockIds },
      },
      {
        sort: { eventTime: 1 },
        projection: { _id: 0, segregationRef: 1 },
      },
    );
    expect(result).toBe(mockDoc);
  });

  it("should claim events", async () => {
    const claimedBy = randomUUID();
    const mockDocuments = [
      createMockInbox("1", new Date(Date.now() - 1000).toISOString()),
      createMockInbox("3", new Date(Date.now() - 2000).toISOString()),
    ];

    const findOneAndUpdate = vi.fn();
    findOneAndUpdate
      .mockResolvedValueOnce(mockDocuments[0])
      .mockResolvedValueOnce(mockDocuments[1]);

    db.collection.mockReturnValue({
      findOneAndUpdate,
    });

    const results = await claimEvents(claimedBy);
    expect(results).toHaveLength(2);
    expect(results[0]).toBeInstanceOf(Inbox);
    expect(results[1]).toBeInstanceOf(Inbox);
    expect(results[0]._id).toBe("1");
    expect(results[1]._id).toBe("3");
  });

  it("claims in the sender's eventTime order, not publicationDate", async () => {
    const findOneAndUpdate = vi.fn().mockResolvedValue(null);
    db.collection.mockReturnValue({ findOneAndUpdate });

    await claimEvents(randomUUID(), "ref-1");

    expect(findOneAndUpdate.mock.calls[0][2]).toEqual({
      sort: { eventTime: 1 },
      returnDocument: "after",
      projection: { history: 0, lastError: 0 },
    });
  });

  it("should process expired events", async () => {
    const updateMany = vi.fn().mockResolvedValue({});
    db.collection.mockReturnValue({
      updateMany,
    });

    await processExpiredEvents();

    expect(updateMany).toHaveBeenCalledWith(
      {
        claimExpiresAt: {
          $lt: expect.any(Date),
        },
        status: {
          $nin: TERMINAL_STATUSES,
        },
      },
      {
        $set: {
          status: InboxStatus.FAILED,
          lastError: {
            name: "ClaimExpired",
            message: "claim expired before completion",
          },
          errorKey: "ClaimExpired: claim expired before completion",
          completionDate: null,
          claimedBy: null,
          claimExpiresAt: null,
        },
        $inc: { completionAttempts: 1 },
        $push: {
          history: {
            kind: "attempt",
            at: expect.any(String),
            name: "ClaimExpired",
            message: "claim expired before completion",
            stack: null,
          },
        },
      },
    );
  });

  it("should update dead events", async () => {
    const updateMany = vi.fn().mockResolvedValue({});
    db.collection.mockReturnValue({ updateMany });

    await updateDeadEvents();

    expect(updateMany).toHaveBeenCalledWith(
      {
        completionAttempts: {
          $gte: parseInt(config.get("inbox.inboxMaxRetries")),
        },
        status: {
          $nin: TERMINAL_STATUSES,
        },
      },
      [
        {
          $set: {
            status: InboxStatus.DEAD_LETTER,
            errorKey: { $ifNull: ["$errorKey", "No error recorded"] },
            history: append({ kind: "dead-lettered", at: expect.any(String) }),
            claimExpiresAt: null,
            claimedBy: null,
          },
        },
      ],
    );
  });

  it("should update resubmitted events", async () => {
    const updateMany = vi.fn().mockResolvedValue({});
    db.collection.mockReturnValue({ updateMany });

    await updateResubmittedEvents();

    expect(updateMany).toHaveBeenCalledWith(
      {
        status: InboxStatus.RESUBMITTED,
      },
      {
        $set: {
          status: InboxStatus.PUBLISHED,
          claimExpiresAt: null,
          claimedBy: null,
        },
      },
    );
  });

  it("should update failed events", async () => {
    const updateMany = vi.fn().mockResolvedValue({});
    db.collection.mockReturnValue({ updateMany });

    await updateFailedEvents();

    expect(updateMany).toHaveBeenCalledWith(
      {
        status: InboxStatus.FAILED,
      },
      {
        $set: {
          status: InboxStatus.RESUBMITTED,
          claimExpiresAt: null,
          claimedBy: null,
        },
      },
    );
  });

  it("should findByMessageId", async () => {
    const id = randomUUID();
    const mockDoc = { _id: id };
    const findOneMock = vi.fn().mockResolvedValue(mockDoc);
    db.collection.mockReturnValue({ findOne: findOneMock });
    const doc = await findByMessageId(id);
    expect(findOneMock).toHaveBeenCalledWith({ messageId: id });
    expect(mockDoc).toEqual(doc);
  });

  it("should insertOne", async () => {
    const id = randomUUID();
    const insertOneMock = vi.fn();
    db.collection.mockReturnValue({ insertOne: insertOneMock });
    const session = {};
    const doc = Inbox.createMock({
      _id: id,
    });
    await insertOne(doc, session);
    expect(insertOneMock).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: id,
      }),
      { session },
    );
  });

  it("should update a document", async () => {
    const id = randomUUID();
    const inbox = Inbox.createMock({ _id: id });
    const updateOne = vi.fn();
    db.collection.mockReturnValue({ updateOne });

    inbox.markAsComplete();
    await update(inbox, "claim");

    expect(updateOne).toHaveBeenCalledWith(
      { _id: id, claimedBy: "claim" },
      { $set: inbox.save.state },
    );
  });

  it("should update a failed document with its attempt", async () => {
    const id = randomUUID();
    const inbox = Inbox.createMock({ _id: id });
    const updateOne = vi.fn();
    db.collection.mockReturnValue({ updateOne });

    inbox.markAsFailed(new Error("boom"));
    await update(inbox, "claim");

    expect(updateOne).toHaveBeenCalledWith(
      { _id: id, claimedBy: "claim" },
      {
        $set: inbox.save.state,
        $push: { history: { $each: inbox.save.entries } },
        $inc: { completionAttempts: 1 },
      },
    );
  });
});

// Only the inbox's own wiring: the shared queries are tested once, in
// actuator-box.repository.test.js.
describe("inbox.repository actuator wiring", () => {
  const ID = "665f1c2e9a1b2c3d4e5f6a7b";

  const aDoc = (overrides = {}) => ({
    _id: new ObjectId(ID),
    messageId: "msg-1",
    type: "cloud.defra.prd.fg-gas-backend.case.create.new",
    source: "GAS",
    segregationRef: "GLD-9B2",
    status: InboxStatus.DEAD_LETTER,
    completionAttempts: 5,
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    eventTime: "2026-06-16T09:59:00.000Z",
    publicationDate: "2026-06-16T10:00:00.000Z",
    completionDate: null,
    lastError: { name: "TypeError", message: "boom" },
    event: { id: "evt-1" },
    ...overrides,
  });

  it("stamps the inbox retry cap on the detail", async () => {
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(aDoc()),
    });

    expect((await findDetailById(ID)).maxAttempts).toBe(
      parseInt(config.get("inbox.inboxMaxRetries")),
    );
  });

  it("redrives into the inbox's RESUBMITTED status", async () => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    expect(await redriveById(ID, { by: null })).toBe(true);
    expect(updateOne.mock.calls[0][1][0].$set.status).toBe(
      InboxStatus.RESUBMITTED,
    );
  });
});

// The claim order reads `eventTime` and the list reads `type`, so an edited
// envelope moves both at once rather than at the next poller save.
describe("inbox.repository editPayloadById", () => {
  it("re-derives type and eventTime from the new envelope", async () => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    await editPayloadById("665f1c2e9a1b2c3d4e5f6a7b", {
      event: { id: "evt-1", type: "t.new", time: "2026-06-17T09:00:00.000Z" },
      by: "ada",
      note: "why",
      revision: 1,
    });

    const [, [{ $set }]] = updateOne.mock.calls.at(-1);

    expect($set.type).toEqual({ $literal: "t.new" });
    expect($set.eventTime).toEqual({ $literal: "2026-06-17T09:00:00.000Z" });
  });

  it("clears them when the new envelope has none", async () => {
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });

    await editPayloadById("665f1c2e9a1b2c3d4e5f6a7b", {
      event: { id: "evt-1" },
      revision: 1,
    });

    const [, [{ $set }]] = updateOne.mock.calls.at(-1);

    expect($set).toMatchObject({
      type: { $literal: null },
      eventTime: { $literal: null },
    });
  });
});
