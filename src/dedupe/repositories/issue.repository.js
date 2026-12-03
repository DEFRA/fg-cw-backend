import { db } from "../../common/mongo-client.js";
import { IssueConflictError } from "../models/dedupe-errors.js";
import { Issue } from "../models/issue.js";

const collection = "dedupe_issues";
const DUPLICATE_KEY = 11000;

const toIssue = (key, journey, doc) =>
  doc
    ? new Issue({
        key,
        journey,
        status: doc.status,
        assignee: doc.assignee,
        resolvedCaseRefs: doc.resolvedCaseRefs,
        history: doc.history,
        version: doc.version,
      })
    : Issue.notStarted(key, journey);

// An issue with no stored record has simply not been touched yet.
export const findIssues = async (keys, journey, session) => {
  if (!keys.length) return [];
  const docs = await db
    .collection(collection)
    .find(
      {
        caseType: keys[0].caseType,
        keyHash: { $in: keys.map((key) => key.hash) },
      },
      { session },
    )
    .toArray();
  return keys.map((key) =>
    toIssue(
      key,
      journey,
      docs.find((doc) => doc.keyHash === key.hash),
    ),
  );
};

export const findIssue = async (key, journey, session) =>
  (await findIssues([key], journey, session))[0];

const fields = (issue) => ({
  status: issue.status,
  assignee: issue.assignee,
  resolvedCaseRefs: issue.resolvedCaseRefs,
  history: issue.history,
  updatedAt: new Date(),
});

// Optimistic concurrency: a save only lands on the version it was read at.
export const saveIssue = async (issue, session) => {
  const identity = { caseType: issue.key.caseType, keyHash: issue.key.hash };
  try {
    if (issue.version === 0) {
      await db.collection(collection).insertOne(
        {
          ...identity,
          key: issue.key.values,
          ...fields(issue),
          createdAt: new Date(),
          version: 1,
        },
        { session },
      );
    } else {
      const result = await db
        .collection(collection)
        .updateOne(
          { ...identity, version: issue.version },
          { $set: fields(issue), $inc: { version: 1 } },
          { session },
        );
      if (result.matchedCount === 0) throw new IssueConflictError();
    }
  } catch (error) {
    if (error.code === DUPLICATE_KEY) throw new IssueConflictError();
    throw error;
  }
  issue.version += 1;
  return issue;
};
