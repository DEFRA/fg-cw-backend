import { db } from "../../common/mongo-client.js";
import { IssueKey } from "../models/issue-key.js";
import { IssueMembership } from "../models/issue-membership.js";

// Reads Clean the list membership straight from the cases collection: only
// the fields a definition needs are projected, never a whole payload.

const scope = (caseType, definition) => ({
  workflowCode: caseType,
  currentPhase: definition.scope.phase,
  currentStage: definition.scope.stage,
});

const sourceFields = (definition) =>
  Object.fromEntries(
    definition.sources.map(({ slot, path }) => [slot, "$" + path]),
  );

const memberProjection = (definition) => ({
  _id: 0,
  id: { $toString: "$_id" },
  caseRef: 1,
  createdAt: 1,
  statusCode: "$currentStatus",
  source: definition.sources.length
    ? sourceFields(definition)
    : { $literal: {} },
});

const memberFields = (definition) => ({
  id: { $toString: "$_id" },
  caseRef: "$caseRef",
  createdAt: "$createdAt",
  statusCode: "$currentStatus",
  source: sourceFields(definition),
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
      new IssueMembership(new IssueKey(caseType, _id), members, definition),
  );
};

export const findMembership = async (key, definition, session) => {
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
      { projection: memberProjection(definition), sort: byCreated, session },
    )
    .toArray();

  return new IssueMembership(key, members, definition);
};
