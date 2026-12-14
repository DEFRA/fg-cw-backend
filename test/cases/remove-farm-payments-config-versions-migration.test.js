import { MongoClient } from "mongodb";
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
import { up } from "../../migrations/20261204120000-remove-farm-payments-config-versions.js";
import { logger } from "../../src/common/logger.js";

vi.mock("../../src/common/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// A database of its own, so the service's own versions are never touched.
const DATABASE = "remove-farm-payments-config-versions";

let client;
let db;
let configVersions;
let cases;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  db = client.db(DATABASE);
  configVersions = db.collection("config_versions");
  cases = db.collection("cases");
});

beforeEach(async () => {
  await configVersions.deleteMany({});
  await cases.deleteMany({});
  vi.clearAllMocks();
});

afterAll(async () => {
  await db.dropDatabase();
  await client?.close(true);
});

const aVersion = (grantCode, version) => ({
  grantCode,
  version,
  status: "active",
  s3Key: `farm-payments/${version}/cw/cw.json`,
});

const versionsLeft = async () =>
  (await configVersions.find().toArray())
    .map(({ grantCode, version }) => `${grantCode}@${version}`)
    .sort((a, b) => a.localeCompare(b));

describe("20261204120000-remove-farm-payments-config-versions", () => {
  it("removes every farm-payments version and keeps every other", async () => {
    await configVersions.insertMany([
      aVersion("farm-payments", "1.2.5"),
      aVersion("farm-payments", "1.2.6"),
      aVersion("frps-private-beta", "1.2.5"),
      aVersion("frps-private-beta", "1.2.6"),
      aVersion("woodland", "1.0.0"),
    ]);

    await up(db);

    await expect(versionsLeft()).resolves.toEqual([
      "frps-private-beta@1.2.5",
      "frps-private-beta@1.2.6",
      "woodland@1.0.0",
    ]);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      "Removed 2 farm-payments config versions",
    );
  });

  it("removes nothing and fails when a case is on farm-payments", async () => {
    await configVersions.insertOne(aVersion("farm-payments", "1.2.6"));
    await cases.insertOne({ caseRef: "FPTT-1", workflowCode: "farm-payments" });

    await expect(up(db)).rejects.toThrow(
      "Cases on workflowCode farm-payments: 1",
    );

    await expect(versionsLeft()).resolves.toEqual(["farm-payments@1.2.6"]);
  });

  it("changes nothing when run again", async () => {
    await configVersions.insertOne(aVersion("frps-private-beta", "1.2.6"));

    await up(db);
    await up(db);

    await expect(versionsLeft()).resolves.toEqual(["frps-private-beta@1.2.6"]);
  });
});
