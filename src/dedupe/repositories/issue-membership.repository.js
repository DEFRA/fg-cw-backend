import { db } from "../../common/mongo-client.js";
import { IssueKey } from "../models/issue-key.js";
import { IssueMembership } from "../models/issue-membership.js";

// Reads Clean the list membership straight from the cases collection: only
// the payload fields a definition reads are projected, never a whole payload.

// Only live cases count: excluded statuses (withdrawn, rejected) are not part
// of any issue and do not count towards the minimum of two.
const scope = (caseType, definition) => ({
  workflowCode: caseType,
  currentPhase: definition.scope.phase,
  currentStage: definition.scope.stage,
  currentStatus: { $nin: definition.scope.excludeStatuses },
});

// A path inside another one adds nothing, and Mongo refuses overlapping paths.
const payloadPaths = (definition) =>
  [...definition.payloadPaths]
    .sort((left, right) => left.length - right.length)
    .filter((path, index, sorted) =>
      sorted.slice(0, index).every((other) => !path.startsWith(`${other}.`)),
    );

const payloadExpression = (definition) => {
  const tree = {};
  for (const path of payloadPaths(definition)) {
    const parts = path.split(".").slice(1);
    const leaf = parts.pop();
    let node = tree;
    for (const part of parts) {
      node[part] = node[part] ?? {};
      node = node[part];
    }
    node[leaf] = `$${path}`;
  }
  return Object.keys(tree).length ? tree : { $literal: {} };
};

// Compare reads any answer, so it takes the whole payload.
const memberProjection = (definition, { fullPayload = false } = {}) => ({
  _id: 0,
  id: { $toString: "$_id" },
  caseRef: 1,
  createdAt: 1,
  statusCode: "$currentStatus",
  ...(fullPayload
    ? { payload: 1 }
    : Object.fromEntries(payloadPaths(definition).map((path) => [path, 1]))),
});

const memberFields = (definition) => ({
  id: { $toString: "$_id" },
  caseRef: "$caseRef",
  createdAt: "$createdAt",
  statusCode: "$currentStatus",
  payload: payloadExpression(definition),
});

// A missing, blank or structured key value means the case cannot be grouped.
const groupable = ({ path }) => {
  const value = "$" + path;
  return {
    $and: [
      { $in: [{ $type: value }, ["string", "int", "long", "double"]] },
      {
        $cond: [
          { $eq: [{ $type: value }, "string"] },
          { $ne: [{ $trim: { input: value } }, ""] },
          true,
        ],
      },
    ],
  };
};

const byCreated = { createdAt: 1, caseRef: 1 };

export const findMemberships = async (caseType, definition) => {
  const groups = await db
    .collection("cases")
    .aggregate([
      { $match: scope(caseType, definition) },
      { $match: { $expr: { $and: definition.keys.map(groupable) } } },
      { $sort: byCreated },
      {
        $group: {
          _id: Object.fromEntries(
            definition.keys.map(({ name, path }) => [name, "$" + path]),
          ),
          members: { $push: memberFields(definition) },
        },
      },
      { $match: { "members.1": { $exists: true } } },
    ])
    .toArray();

  return groups.map(
    ({ _id, members }) =>
      new IssueMembership(new IssueKey(caseType, _id), members),
  );
};

export const findMembership = async (key, definition, session, options) => {
  const members = await db
    .collection("cases")
    .find(
      {
        ...scope(key.caseType, definition),
        ...Object.fromEntries(
          definition.keys.map(({ name, path }) => [
            path,
            { $eq: key.values[name] },
          ]),
        ),
      },
      {
        projection: memberProjection(definition, options),
        sort: byCreated,
        session,
      },
    )
    .toArray();

  return new IssueMembership(key, members);
};

// The scope, then each grouping key: serves the membership aggregation's
// match and an issue's lookup by its key.
export const groupingIndexFor = (definition) => ({
  workflowCode: 1,
  currentPhase: 1,
  currentStage: 1,
  ...Object.fromEntries(definition.keys.map(({ path }) => [path, 1])),
});

export const ensureGroupingIndex = (definition) =>
  db.collection("cases").createIndex(groupingIndexFor(definition));
