import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { casesBucket } from "../../cases/buckets/cases.bucket.js";
import { inboxBucket } from "../../cases/buckets/inbox.bucket.js";
import { outboxBucket } from "../../cases/buckets/outbox.bucket.js";
import { workflowsBucket } from "../../cases/buckets/workflows.bucket.js";
import { indexKeysOf } from "../../common/buckets/bucket.js";
import { EXPLORE_COLLECTIONS, exploreCollectionOf } from "./collections.js";

const MIGRATIONS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../migrations",
);

const migrationsText = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".js"))
  .map((name) => readFileSync(join(MIGRATIONS, name), "utf8"))
  .join("\n");

// The migrations build a bucket's every index key with ensureIndexes.
const isBuiltByAMigration = (factory) =>
  migrationsText.includes(`ensureIndexes(db, ${factory.name}())`);

// Each index-read collection's indexes, as the buckets a migration builds
// them from declare them.
const BUILT = {
  cases: casesBucket,
  outbox: outboxBucket,
  inbox: inboxBucket,
  config_versions: workflowsBucket,
};

const DIRECTIONS = new Set([1, -1]);
const FIELD = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

const entries = Object.entries(EXPLORE_COLLECTIONS);

describe("EXPLORE_COLLECTIONS", () => {
  it("lists exactly the collections Explore reads of Caseworking", () => {
    expect(Object.keys(EXPLORE_COLLECTIONS)).toEqual([
      "cases",
      "outbox",
      "inbox",
      "config_versions",
      "workflows",
    ]);
  });

  it("reads cases, the outbox and the inbox only through an index", () => {
    expect(
      entries.filter(([, { scan }]) => !scan).map(([name]) => name),
    ).toEqual(["cases", "outbox", "inbox"]);
  });

  it.each(entries)("gives %s only its own fields", (_, collection) => {
    expect(Object.keys(collection)).toEqual(["indexes", "scan"]);
    expect(typeof collection.scan).toBe("boolean");
    expect(Array.isArray(collection.indexes)).toBe(true);
  });

  it.each(entries)(
    "lists %s's indexes as well-formed keys with numeric directions",
    (_, { indexes }) => {
      indexes.forEach((key) => {
        const fields = Object.entries(key);

        expect(fields.length).toBeGreaterThan(0);
        fields.forEach(([field, direction]) => {
          expect(field).toMatch(FIELD);
          expect(typeof direction).toBe("number");
          expect(DIRECTIONS.has(direction)).toBe(true);
        });
      });
    },
  );

  it.each(entries)(
    "lists no index of %s twice, nor _id's own",
    (_, { indexes }) => {
      const keys = indexes.map((key) => JSON.stringify(key));

      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).not.toContain(JSON.stringify({ _id: 1 }));
    },
  );

  it.each(Object.entries(BUILT))(
    "lists only indexes a migration builds on %s",
    (collection, factory) => {
      const bucket = factory();
      const built = indexKeysOf(bucket).map((key) => JSON.stringify(key));

      expect(bucket.collection).toBe(collection);
      expect(isBuiltByAMigration(factory)).toBe(true);
      expect(
        EXPLORE_COLLECTIONS[collection].indexes.map((key) =>
          JSON.stringify(key),
        ),
      ).toEqual(built);
    },
  );

  it("lists indexes only on collections whose indexes a migration builds", () => {
    expect(
      entries
        .filter(([, { indexes }]) => indexes.length > 0)
        .map(([name]) => name),
    ).toEqual(Object.keys(BUILT));
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(EXPLORE_COLLECTIONS)).toBe(true);
    expect(Object.isFrozen(EXPLORE_COLLECTIONS.cases.indexes[0])).toBe(true);
  });
});

describe("exploreCollectionOf", () => {
  it("finds a listed collection", () => {
    expect(exploreCollectionOf("cases")).toBe(EXPLORE_COLLECTIONS.cases);
  });

  it.each(["users", "constructor", "__proto__", "toString"])(
    "finds nothing for %s",
    (name) => {
      expect(exploreCollectionOf(name)).toBeUndefined();
    },
  );
});
