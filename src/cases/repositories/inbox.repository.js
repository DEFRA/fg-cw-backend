import { actuatorBoxQueries } from "./actuator-box.repository.js";
import { config } from "../../common/config.js";
import { db } from "../../common/mongo-client.js";
import {
  claimExpiredUpdate,
  deadLetterUpdate,
  saveUpdate,
  TERMINAL_STATUSES,
} from "../../events/event-history.js";
import { Inbox, InboxStatus } from "../models/inbox.js";

const collection = "inbox";
const MAX_RETRIES = parseInt(config.get("inbox.inboxMaxRetries"));
const NUMBER_OF_RECORDS = parseInt(config.get("inbox.inboxClaimMaxRecords"));
const EXPIRES_IN_MS = parseInt(config.get("inbox.inboxExpiresMs"));

const CLAIM_PROJECTION = { history: 0, lastError: 0 };

export const findNextMessage = async (lockIds) => {
  const doc = await db.collection(collection).findOne(
    {
      status: { $eq: InboxStatus.PUBLISHED },
      claimedBy: { $eq: null },
      completionAttempts: { $lt: MAX_RETRIES },
      segregationRef: { $nin: lockIds },
    },
    {
      sort: { eventTime: 1 },
      projection: { _id: 0, segregationRef: 1 },
    },
  );
  return doc;
};

export const claimEvents = async (claimedBy, segregationRef) => {
  const docs = [];

  for (let i = 0; i < NUMBER_OF_RECORDS; i++) {
    const document = await db.collection(collection).findOneAndUpdate(
      {
        status: { $eq: InboxStatus.PUBLISHED },
        claimedBy: { $eq: null },
        completionAttempts: { $lt: MAX_RETRIES },
        segregationRef,
      },
      {
        $set: {
          status: InboxStatus.PROCESSING,
          claimedBy,
          claimExpiresAt: new Date(Date.now() + EXPIRES_IN_MS),
        },
      },
      {
        sort: { eventTime: 1 },
        returnDocument: "after",
        projection: CLAIM_PROJECTION,
      },
    );
    docs.push(document);
  }

  const documents = docs.filter((d) => d !== null);
  return documents.map((doc) => Inbox.fromDocument(doc));
};

export const processExpiredEvents = async () => {
  await db.collection(collection).updateMany(
    {
      claimExpiresAt: { $lt: new Date() },
      status: { $nin: TERMINAL_STATUSES },
    },
    claimExpiredUpdate(InboxStatus.FAILED, new Date().toISOString()),
  );
};

export const countDeadLetters = () =>
  db.collection(collection).countDocuments({ status: InboxStatus.DEAD_LETTER });

export const updateDeadEvents = async () => {
  const results = await db.collection(collection).updateMany(
    {
      completionAttempts: { $gte: MAX_RETRIES },
      // COMPLETED is excluded for the same reason as in `processExpiredEvents`:
      // a success is terminal. The counter counts failures, so a row that
      // succeeded normally sits below the cap and never matches - but lowering
      // `INBOX_MAX_RETRIES` puts already-succeeded rows at or above it.
      // PURGED is terminal too, and it always sits at the cap - it got there
      // by dying - so without it here the sweep would undo every purge.
      status: { $nin: TERMINAL_STATUSES },
    },
    deadLetterUpdate(new Date().toISOString()),
  );
  return results;
};

export const updateFailedEvents = async () => {
  const results = await db.collection(collection).updateMany(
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
  return results;
};

export const updateResubmittedEvents = async () => {
  const results = await db.collection(collection).updateMany(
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
  return results;
};

export const findByMessageId = async (messageId) => {
  const doc = await db.collection(collection).findOne({ messageId });
  return doc;
};

export const insertOne = async (inbox, session) => {
  return db.collection(collection).insertOne(inbox.toDocument(), { session });
};

// Matching on `claimedBy` stops a handler that outlived its claim from
// overwriting the expiry sweep's attempt count and history.
export const update = async (inbox, claimedBy) =>
  db
    .collection(collection)
    .updateOne({ _id: inbox._id, claimedBy }, saveUpdate(inbox.save));

export const {
  findDetailById,
  findStatusById,
  findAttemptStatusById,
  redriveById,
  purgeById,
  findEditableById,
  editPayloadById,
} = actuatorBoxQueries({
  collection,
  box: "inbox",
  maxRetries: MAX_RETRIES,
  resubmittedStatus: InboxStatus.RESUBMITTED,
  // So an edited envelope is handled as its new type, in its new order.
  editColumns: (event) => ({
    type: event.type ?? null,
    eventTime: event.time ?? null,
  }),
});
