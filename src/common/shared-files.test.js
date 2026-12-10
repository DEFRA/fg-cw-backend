import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SHARED,
  pinnedHashes,
  presentHashes,
} from "../../scripts/shared-files.js";

const SHARED_WITH =
  "These files are shared with fg-gas-backend and must change in both: make " +
  "the change in both, run npm run shared:hash in each, and check the " +
  "SHARED.sha256 files match.";

const BUCKETS_DIR = SHARED.buckets.dir;
const SHARED_FILES = SHARED.buckets.files;

// Each service's own infrastructure, which a shared file may import as it
// has it.
const OWN_INFRASTRUCTURE = [
  "../logger.js",
  "../mongo-client.js",
  "../read-timeout.js",
];

const RELATIVE_IMPORT = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

const relativeImportsOf = (name) =>
  [
    ...readFileSync(join(BUCKETS_DIR, name), "utf8").matchAll(RELATIVE_IMPORT),
  ].map(([, specifier]) =>
    relative(BUCKETS_DIR, resolve(dirname(join(BUCKETS_DIR, name)), specifier)),
  );

describe.each(Object.entries(SHARED))("the shared %s files", (_, group) => {
  it("match SHARED.sha256, file by file", () => {
    expect(Object.fromEntries(presentHashes(group)), SHARED_WITH).toEqual(
      Object.fromEntries(pinnedHashes(group)),
    );
  });
});

describe("the shared buckets code", () => {
  it("imports only pinned files, beside each service's own infrastructure", () => {
    const own = OWN_INFRASTRUCTURE.map((path) =>
      relative(BUCKETS_DIR, resolve(BUCKETS_DIR, path)),
    );
    const unpinned = SHARED_FILES.flatMap((name) =>
      relativeImportsOf(name)
        .filter((path) => !SHARED_FILES.includes(path) && !own.includes(path))
        .map((path) => `${name} imports ${path}`),
    );

    expect(unpinned).toEqual([]);
    expect(SHARED_FILES.flatMap(relativeImportsOf)).toEqual(
      expect.arrayContaining(["plan.js", ...own]),
    );
  });
});
