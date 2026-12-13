import {
  auditActions,
  auditEntities,
  buildAuditSecurity,
} from "../../common/audit-constants.js";
import { buildOperatorSecurityContext } from "../../common/audit-security-context.js";
import { auditBeforeRead } from "../../common/audited-read.js";
import { SECONDARY } from "../../common/buckets/engine.js";
import { readCollection } from "../../common/read-only.js";
import { logger } from "../../common/logger.js";
import { QueryRefused } from "../explore/allowlist.js";
import { exploreAuditedQueries } from "../explore/audited-queries.js";
import { MAX_TIME_MS, READ_BATCH_SIZE } from "../explore/limits.js";
import { queryBusy, queryRefused } from "../explore/query-answers.js";
import { checkQuery } from "../explore/query-check.js";
import { exploreReadRooms } from "../explore/read-rooms.js";
import {
  endOfError,
  endedStream,
  recordStream,
} from "../explore/record-stream.js";

// One of Explore's reads of Caseworking's records, run for GAS, which plans
// and evaluates the query (fg-gas-backend's explore-query-contract.md,
// protocol 1): checked, admitted to a room, audited once for its query and
// collection, then run on the read-only view and answered as mongod answered
// it.

const checked = (body) => {
  try {
    return checkQuery(body);
  } catch (error) {
    if (error instanceof QueryRefused) {
      throw queryRefused(error.code);
    }

    throw error;
  }
};

// That a person read one of Caseworking's collections through Explore,
// under the query GAS ran it for; never what it asked.
const exploreQueryAudit = ({ read, operator, queryId }) => ({
  entities: [
    {
      entity: auditEntities.EXPLORE_COLLECTION,
      action: auditActions.EXPLORE_QUERY,
      entityid: read.collection,
    },
  ],
  details: {
    security: buildOperatorSecurityContext(operator),
    collection: read.collection,
    op: read.op,
    queryId,
  },
  security: buildAuditSecurity(auditActions.EXPLORE_QUERY),
  segregationRef: "admin-explore",
});

// Every read of a query's collection waits for its audit, written once, and
// fails with it.
const auditOnce = (args, deadline) =>
  exploreAuditedQueries.auditOf(
    { queryId: args.queryId, collection: args.read.collection },
    deadline,
    () => auditBeforeRead(exploreQueryAudit(args)),
  );

const optionsOf = (read, maxTimeMS) => ({
  ...(read.hint && { hint: read.hint }),
  maxTimeMS,
  readPreference: SECONDARY,
});

// Each op's read on the read-only view, chosen by an explicit case: a name
// GAS sends never selects a property (the request schema already admits only
// these four).
const readOf = (read, options) => {
  const view = readCollection(read.collection);

  switch (read.op) {
    case "countDocuments":
      return view.countDocuments(read.filter, {
        ...options,
        limit: read.limit,
      });
    case "estimatedDocumentCount":
      return view.estimatedDocumentCount({
        maxTimeMS: options.maxTimeMS,
        readPreference: options.readPreference,
      });
    case "find":
      return view.find(read.filter, {
        ...options,
        ...(read.projection && { projection: read.projection }),
        ...(read.sort && { sort: read.sort }),
        ...(read.skip !== undefined && { skip: read.skip }),
        limit: read.limit,
        allowDiskUse: false,
        batchSize: READ_BATCH_SIZE,
        raw: true,
      });
    case "aggregate":
      return view.aggregate(read.pipeline, {
        ...options,
        allowDiskUse: false,
        batchSize: READ_BATCH_SIZE,
        raw: true,
      });
    default:
      throw new Error(`Explore read op not known: ${read.op}`);
  }
};

const named = ({ read, queryId }) =>
  `Explore read ${read.op} on ${read.collection}, query ${queryId}`;

const logEnd = (args, { status, sent }) =>
  logger.info(`Finished: ${named(args)}: ${status}, ${sent} records`);

const counted = async (args, options) => {
  try {
    const count = await readOf(args.read, options);

    return { status: "done", count };
  } catch (error) {
    return endOfError(error);
  }
};

const countAnswer = async (args, options, release) => {
  try {
    const answer = await counted(args, options);

    logEnd(args, { status: answer.status, sent: answer.count ?? 0 });

    return { ...answer, ...(answer.code && { code: Number(answer.code) }) };
  } finally {
    release();
  }
};

const recordsAnswer = (args, options, release, deadline) =>
  recordStream({
    cursor: readOf(args.read, options),
    limit: args.read.limit,
    deadline,
    preview: args.read.preview,
    onEnd: (end) => {
      release();
      logEnd(args, end);
    },
  });

const COUNTS = new Set(["countDocuments", "estimatedDocumentCount"]);

// A read whose time was gone by the time it could start, never started.
const timeAnswer = (read) =>
  COUNTS.has(read.op)
    ? { count: { status: "timeout" } }
    : { records: endedStream({ status: "timeout" }) };

// `{ count }`, an answer to send as JSON, or `{ records }`, a stream of
// frames, which releases its room when it ends or is destroyed.
export const exploreQueryUseCase = async ({
  body,
  operator,
  queryId,
  timeLeftMs,
}) => {
  const arrived = Date.now();
  const read = checked(body);
  const release = exploreReadRooms.enter(queryId);

  if (!release) {
    throw queryBusy();
  }

  const deadline = arrived + Math.min(timeLeftMs, MAX_TIME_MS);
  const args = { read, operator, queryId };

  try {
    await auditOnce(args, deadline);
  } catch (error) {
    release();
    throw error;
  }

  // What is left once the audit is written is all a read may take.
  const timeLeft = deadline - Date.now();

  if (timeLeft <= 0) {
    release();
    logEnd(args, { status: "timeout", sent: 0 });

    return timeAnswer(read);
  }

  logger.info(`${named(args)}`);

  const options = optionsOf(read, timeLeft);

  try {
    return COUNTS.has(read.op)
      ? { count: await countAnswer(args, options, release) }
      : { records: recordsAnswer(args, options, release, deadline) };
  } catch (error) {
    release();
    throw error;
  }
};
