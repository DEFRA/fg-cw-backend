import { actuatorBoxQueries } from "./actuator-box.repository.js";
import { config } from "../../common/config.js";
import {
  claimExpiredUpdate,
  deadLetterUpdate,
  saveUpdate,
  TERMINAL_STATUSES,
} from "../../events/event-history.js";
import { logger } from "../../common/logger.js";
import { db } from "../../common/mongo-client.js";
import { Outbox, OutboxStatus } from "../models/outbox.js";

const collection = "outbox";

const MAX_RETRIES = parseInt(config.get("outbox.outboxMaxRetries"));
const EXPIRES_IN_MS = parseInt(config.get("outbox.outboxExpiresMs"));
const NUMBER_OF_RECORDS = parseInt(config.get("outbox.outboxClaimMaxRecords"));

const CLAIM_PROJECTION = { history: 0, lastError: 0 };

export const findNextMessage = async (lockIds) => {
  const doc = await db.collection(collection).findOne(
    {
      status: { $eq: OutboxStatus.PUBLISHED },
      claimedBy: { $eq: null },
      completionAttempts: { $lt: MAX_RETRIES },
      segregationRef: { $nin: lockIds },
    },
    {
      sort: { publicationDate: 1 },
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
        status: {
          $eq: OutboxStatus.PUBLISHED,
        },
        claimedBy: {
          $eq: null,
        },
        completionAttempts: {
          $lt: MAX_RETRIES,
        },
        segregationRef,
      },
      {
        $set: {
          status: OutboxStatus.PROCESSING,
          claimedBy,
          claimExpiresAt: new Date(Date.now() + EXPIRES_IN_MS),
        },
      },
      {
        sort: { publicationDate: 1 },
        returnDocument: "after",
        projection: CLAIM_PROJECTION,
      },
    );
    docs.push(document);
  }
  const documents = docs.filter((d) => d !== null);

  documents?.length &&
    logger.info(`Found "${documents.length}" outbox documents to process.`);

  return documents.map((doc) => Outbox.fromDocument(doc));
};

export const update = async (event, claimedBy) =>
  db
    .collection(collection)
    .updateOne({ _id: event._id, claimedBy }, saveUpdate(event.save));

export const insertMany = async (events, session) => {
  return db.collection(collection).insertMany(
    events.map((event) => event.toDocument()),
    { session },
  );
};

export const updateExpiredEvents = async () => {
  const results = await db.collection(collection).updateMany(
    {
      claimExpiresAt: { $lt: new Date() },
      status: { $nin: TERMINAL_STATUSES },
    },
    claimExpiredUpdate(OutboxStatus.FAILED, new Date().toISOString()),
  );
  return results;
};

export const updateFailedEvents = async () => {
  const results = await db.collection(collection).updateMany(
    {
      status: OutboxStatus.FAILED,
    },
    {
      $set: {
        status: OutboxStatus.RESUBMITTED,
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
      status: OutboxStatus.RESUBMITTED,
    },
    {
      $set: {
        status: OutboxStatus.PUBLISHED,
        claimExpiresAt: null,
        claimedBy: null,
      },
    },
  );
  return results;
};

export const countDeadLetters = () =>
  db
    .collection(collection)
    .countDocuments({ status: OutboxStatus.DEAD_LETTER });

export const updateDeadEvents = async () => {
  const results = await db.collection(collection).updateMany(
    {
      completionAttempts: { $gte: MAX_RETRIES },
      // COMPLETED is excluded for the same reason as in `updateExpiredEvents`:
      // a success is terminal. The counter counts failures, so a row that
      // succeeded normally sits below the cap and never matches - but lowering
      // `OUTBOX_MAX_RETRIES` puts already-succeeded rows at or above it.
      // PURGED is terminal too, and it always sits at the cap - it got there
      // by dying - so without it here the sweep would undo every purge.
      status: { $nin: TERMINAL_STATUSES },
    },
    deadLetterUpdate(new Date().toISOString()),
  );
  return results;
};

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
  box: "outbox",
  maxRetries: MAX_RETRIES,
  resubmittedStatus: OutboxStatus.RESUBMITTED,
  // No editColumns: segregationRef is the FIFO lane the row was queued in, so
  // an edit deliberately leaves it as stored.
});
