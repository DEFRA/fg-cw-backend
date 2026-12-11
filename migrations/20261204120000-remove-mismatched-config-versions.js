import { Workflow } from "../src/cases/models/workflow.js";
import { logger } from "../src/common/logger.js";
import { fetchConfigFile } from "../src/common/s3-client.js";

// CW now records a config version only when its grant code is its definition's
// code. The versions recorded before that whose cw.json carries another code
// can never load, so they are removed. The workflow is built from the cw.json
// each version points at, once per file. A version whose workflow is stored
// under its own code has that code and is not read. A cw.json that cannot be
// read or built leaves its versions as they are, counted in a warning.
const unstoredVersions = (configVersions) =>
  configVersions.aggregate([
    { $match: { s3Key: { $type: "string" } } },
    {
      $lookup: {
        from: "workflows",
        let: { code: "$grantCode", version: "$version" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$code", "$$code"] },
                  { $eq: ["$version", "$$version"] },
                ],
              },
            },
          },
          { $project: { _id: 1 } },
        ],
        as: "stored",
      },
    },
    { $match: { stored: { $size: 0 } } },
    {
      $group: {
        _id: { s3Bucket: "$s3Bucket", s3Key: "$s3Key" },
        versions: {
          $push: { _id: "$_id", grantCode: "$grantCode", version: "$version" },
        },
      },
    },
  ]);

const workflowOf = async ({ s3Bucket, s3Key }, version) => {
  try {
    return Workflow.fromDefinition(
      await fetchConfigFile(s3Bucket, s3Key),
      version,
    );
  } catch (error) {
    logger.warn(`Could not read ${s3Bucket}/${s3Key}: ${error.message}`);
    return null;
  }
};

export const up = async (db) => {
  const configVersions = db.collection("config_versions");
  const mismatched = [];
  let unread = 0;

  for await (const { _id: file, versions } of unstoredVersions(
    configVersions,
  )) {
    const workflow = await workflowOf(file, versions[0].version);

    if (!workflow) {
      unread += versions.length;
      continue;
    }

    mismatched.push(
      ...versions.filter(({ grantCode }) => !workflow.isFor(grantCode)),
    );
  }

  const { deletedCount } = await configVersions.deleteMany({
    _id: { $in: mismatched.map(({ _id }) => _id) },
  });

  const removed = mismatched
    .map(({ grantCode, version }) => `${grantCode}@${version}`)
    .sort((a, b) => a.localeCompare(b));

  logger.info(
    `Removed ${deletedCount} config versions whose definition is for another code: ${removed.join(", ") || "none"}`,
  );
  if (unread > 0) {
    logger.warn(
      `${unread} config versions were left as stored: their definition could not be read or built`,
    );
  }
};
