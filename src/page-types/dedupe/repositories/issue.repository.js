import { db } from "../../../common/mongo-client.js";
import { IssueConflictError } from "../models/dedupe-errors.js";
import { Issue } from "../models/issue.js";

const collection = "dedupe_issues";
const DUPLICATE_KEY = 11000;

// Statuses from before contacting the customer stopped being a status.
const legacyStatuses = {
  CONTACTED_CUSTOMER: "IN_PROGRESS",
  COMPLETED: "RESOLVED",
};

// Documents saved before contacts and the starting applications were kept
// load with none.
const toIssue = (key, doc) =>
  doc
    ? new Issue({
        key,
        status: legacyStatuses[doc.status] ?? doc.status,
        assignee: doc.assignee,
        contacts: doc.contacts ?? [],
        casesAtStart: doc.casesAtStart ?? null,
        history: doc.history,
        version: doc.version,
      })
    : Issue.notStarted(key);

// An issue's progress belongs to one page: two pages grouping the same
// cases keep their own.
const identity = (page, key) => ({
  caseType: key.caseType,
  pageKey: page.pageKey,
  keyHash: key.hash,
});

// An issue with no stored record has simply not been touched yet.
export const findIssues = async (keys, page, session) => {
  if (!keys.length) return [];
  const docs = await db
    .collection(collection)
    .find(
      {
        caseType: keys[0].caseType,
        pageKey: page.pageKey,
        keyHash: { $in: keys.map((key) => key.hash) },
      },
      { session },
    )
    .toArray();
  return keys.map((key) =>
    toIssue(
      key,
      docs.find((doc) => doc.keyHash === key.hash),
    ),
  );
};

export const findIssue = async (key, page, session) =>
  (await findIssues([key], page, session))[0];

const fields = (issue) => ({
  status: issue.status,
  assignee: issue.assignee,
  contacts: issue.contacts,
  casesAtStart: issue.casesAtStart,
  history: issue.history,
  updatedAt: new Date(),
});

// Optimistic concurrency: a save only lands on the version it was read at.
// Each record keeps the grouping it was made under, which locks the page's
// groupBy once any issue has progress.
export const saveIssue = async (issue, page, session) => {
  const id = identity(page, issue.key);
  try {
    if (issue.version === 0) {
      await db.collection(collection).insertOne(
        {
          ...id,
          key: issue.key.values,
          grouping: page.definition.grouping,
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
          { ...id, version: issue.version },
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

// A stored issue on the page made under a different grouping, if any.
export const findIssueGroupedOtherwise = (caseType, pageKey, grouping) =>
  db
    .collection(collection)
    .findOne(
      { caseType, pageKey, grouping: { $ne: grouping } },
      { projection: { grouping: 1 } },
    );
