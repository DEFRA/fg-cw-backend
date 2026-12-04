import { MongoClient, ObjectId } from "mongodb";
import { env } from "node:process";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { up } from "../../migrations/20261204120000-remove-mismatched-config-versions.js";
import { logger } from "../../src/common/logger.js";
import {
  aGrantCode,
  CONFIG_BUCKET,
  cwKey,
  putConfigFile,
  workflowDefinition,
} from "../helpers/config-broker.js";

vi.mock("../../src/common/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// A database of its own, so the service's own versions are never touched.
const DATABASE = "remove-mismatched-config-versions";

let client;
let db;
let folder;
let grantCode;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db(DATABASE);
});

afterAll(async () => {
  await db.dropDatabase();
  await client?.close(true);
});

// The farm-payments folder holds the frps-private-beta definition, and the
// broker publishes it under both codes.
beforeEach(async () => {
  vi.clearAllMocks();
  folder = aGrantCode("farm-payments");
  grantCode = aGrantCode("frps-private-beta");
  await Promise.all(
    ["config_versions", "workflows"].map((name) =>
      db.collection(name).deleteMany({}),
    ),
  );
});

const aVersion = (code, version, s3Key) => ({
  _id: new ObjectId(),
  grantCode: code,
  version,
  status: "active",
  s3Bucket: s3Key && CONFIG_BUCKET,
  s3Key,
  fetchStatus: "pending",
});

const publish = async (version) => {
  const s3Key = cwKey(folder, version);
  await putConfigFile(s3Key, workflowDefinition(grantCode));

  return [
    aVersion(folder, version, s3Key),
    aVersion(grantCode, version, s3Key),
  ];
};

const versionsLeft = async () =>
  (await db.collection("config_versions").find().toArray())
    .map(({ grantCode: code, version }) => `${code}@${version}`)
    .sort();

describe("20261204120000-remove-mismatched-config-versions", () => {
  it("removes the versions whose definition is for another code, and keeps the definition's own", async () => {
    await db
      .collection("config_versions")
      .insertMany([...(await publish("1.2.6")), ...(await publish("1.3.0"))]);

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([
      `${grantCode}@1.2.6`,
      `${grantCode}@1.3.0`,
    ]);
    expect(logger.info).toHaveBeenCalledWith(
      `Removed 2 config versions whose definition is for another code: ${folder}@1.2.6, ${folder}@1.3.0`,
    );
  });

  it("keeps a version whose workflow is stored under its own code without reading its definition", async () => {
    await db
      .collection("config_versions")
      .insertOne(aVersion(grantCode, "2.0.0", cwKey(folder, "2.0.0")));
    await db
      .collection("workflows")
      .insertOne({ code: grantCode, version: "2.0.0" });

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([`${grantCode}@2.0.0`]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("keeps a version with no definition file, as the legacy versions have", async () => {
    await db
      .collection("config_versions")
      .insertOne(aVersion(grantCode, "0.0.0", null));

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([`${grantCode}@0.0.0`]);
  });

  it("keeps and counts the versions whose definition cannot be read", async () => {
    await db
      .collection("config_versions")
      .insertOne(aVersion(folder, "3.0.0", cwKey(folder, "3.0.0")));

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([`${folder}@3.0.0`]);
    expect(logger.warn).toHaveBeenCalledWith(
      "1 config versions were left as stored: their definition could not be read or built",
    );
  });

  it("changes nothing when run again", async () => {
    await db.collection("config_versions").insertMany(await publish("1.2.6"));
    await up(db);

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([`${grantCode}@1.2.6`]);
    expect(logger.info).toHaveBeenLastCalledWith(
      "Removed 0 config versions whose definition is for another code: none",
    );
  });
});
