import { MongoClient } from "mongodb";
import { env } from "node:process";
import { afterEach, beforeEach } from "vitest";
import { purgeQueues } from "./helpers/sqs.js";

let client;

beforeEach(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  const db = client.db();

  await Promise.all([
    db.collection("cases").deleteMany({}),
    db.collection("workflows").deleteMany({}),
    db.collection("users").deleteMany({}),
    db.collection("roles").deleteMany({}),
    db.collection("fifo_locks").deleteMany({}),
    db.collection("inbox").deleteMany({}),
    db.collection("outbox").deleteMany({}),
    db.collection("case_series").deleteMany({}),
    db.collection("notifications").deleteMany({}),
  ]);

  await purgeQueues([
    env.CW__SQS__CREATE_NEW_CASE_URL,
    env.CW__SQS__UPDATE_STATUS_URL,
    env.GAS__SQS__UPDATE_STATUS,
    env.COMMS_REQUEST_TAP_QUEUE_URL,
  ]);
});

afterEach(async () => {
  await client?.close();
});
