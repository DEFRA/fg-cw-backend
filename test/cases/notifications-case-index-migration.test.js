import { MongoClient } from "mongodb";
import { env } from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { up } from "../../migrations/20261222120000-add-notifications-case-index.js";

const INDEX_NAME = "subject.caseRef_1_subject.workflowCode_1_createdAt_-1";
const KEY_PATTERN = {
  "subject.caseRef": 1,
  "subject.workflowCode": 1,
  createdAt: -1,
};

let client;
let db;
let notifications;

const aNotification = (index, caseRef) => ({
  _id: `notification-${index}`,
  channel: "EMAIL",
  provider: "GRANTS_COMMS",
  status: "PENDING",
  subject: { type: "CASE", caseRef, workflowCode: "pigs-might-fly" },
  createdAt: new Date(Date.UTC(2026, 11, 22, 12, index)).toISOString(),
});

const keyPatterns = async () =>
  (await notifications.indexes()).map(({ key }) => key);

const ixscanOf = (plan) =>
  plan.stage === "IXSCAN"
    ? plan
    : [plan.inputStage, ...(plan.inputStages ?? [])]
        .filter(Boolean)
        .map(ixscanOf)
        .find(Boolean);

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db();
  notifications = db.collection("notifications");
});

afterAll(async () => {
  await client?.close(true);
});

describe("20261222120000-add-notifications-case-index", () => {
  it("indexes notifications by case, newest first", async () => {
    await notifications.dropIndex(INDEX_NAME).catch(() => {});

    await up(db);

    expect(await keyPatterns()).toContainEqual(KEY_PATTERN);
  });

  it("can run again", async () => {
    await up(db);

    expect(await keyPatterns()).toContainEqual(KEY_PATTERN);
  });

  it("serves a case's notifications from the index", async () => {
    await notifications.insertMany([
      ...Array.from({ length: 20 }, (_, i) => aNotification(i, "CASE-A")),
      ...Array.from({ length: 20 }, (_, i) => aNotification(20 + i, "CASE-B")),
    ]);
    await up(db);

    const explained = await notifications
      .find({
        "subject.caseRef": "CASE-A",
        "subject.workflowCode": "pigs-might-fly",
      })
      .sort({ createdAt: -1 })
      .explain("queryPlanner");

    expect(ixscanOf(explained.queryPlanner.winningPlan).keyPattern).toEqual(
      KEY_PATTERN,
    );
  });
});
