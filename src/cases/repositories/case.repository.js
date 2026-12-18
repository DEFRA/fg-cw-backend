import Boom from "@hapi/boom";
import { ObjectId } from "mongodb";
import { actuatorReadMaxTimeMs } from "../../common/actuator-read.js";
import {
  RAW_CAP_BYTES,
  readStoredDocuments,
} from "../../common/stored-document.js";
import { db } from "../../common/mongo-client.js";
import {
  dateCodec,
  objectIdCodec,
  paginate,
  stringCodec,
} from "../../common/paginate.js";
import { CasePhase } from "../models/case-phase.js";
import { CaseStage } from "../models/case-stage.js";
import { CaseTaskGroup } from "../models/case-task-group.js";
import { CaseTask } from "../models/case-task.js";
import { Case } from "../models/case.js";
import { Position } from "../models/position.js";
import {
  CASE_RAW_UNSET,
  seriesMembersCursor,
  storedCasePipeline,
} from "./case/admin-case-query.js";
import { CaseDocument, seriesRefs } from "./case/case-document.js";

const collection = "cases";

const toCaseTask = (t) =>
  new CaseTask({
    code: t.code,
    value: t.value,
    completed: t.completed,
    commentRefs: t.commentRefs || [],
    updatedAt: t.updatedAt,
    updatedBy: t.updatedBy,
    requiredRoles: t.requiredRoles,
  });

const toCaseTaskGroup = (tg) =>
  new CaseTaskGroup({
    code: tg.code,
    tasks: tg.tasks.map(toCaseTask),
  });

const toCaseStage = (s) =>
  new CaseStage({
    code: s.code,
    taskGroups: s.taskGroups.map(toCaseTaskGroup),
  });

const toCasePhase = (p) =>
  new CasePhase({
    code: p.code,
    stages: p.stages.map(toCaseStage),
  });

const toAssignedUser = (id) => (id ? { id } : null);

const toCase = (doc) => {
  const legacy = doc.configVersion ?? null;
  return new Case({
    _id: doc._id.toHexString(),
    caseRef: doc.caseRef,
    workflowCode: doc.workflowCode,
    payload: doc.payload,
    closed: doc.closed,
    closedAt: doc.closedAt,
    position: new Position({
      phaseCode: doc.currentPhase,
      stageCode: doc.currentStage,
      statusCode: doc.currentStatus,
    }),
    createdAt: doc.createdAt.toISOString(),
    phases: doc.phases.map(toCasePhase),
    comments: doc.comments,
    timeline: doc.timeline,
    assignedUser: toAssignedUser(doc.assignedUserId),
    supplementaryData: doc.supplementaryData,
    originalConfigVersion: doc.originalConfigVersion ?? legacy,
    currentConfigVersion: doc.currentConfigVersion ?? legacy,
  });
};

export const save = async (kase, session) => {
  const caseDocument = new CaseDocument(kase);

  let result;

  try {
    result = await db
      .collection(collection)
      .insertOne(caseDocument, { session });
  } catch (error) {
    if (error.code === 11000) {
      throw Boom.conflict(
        `Case with caseRef "${kase.caseRef}" and workflowCode "${kase.workflowCode}" already exists`,
      );
    }
    throw error;
  }

  if (!result.acknowledged) {
    throw Boom.internal(
      `Case with caseRef "${kase.caseRef}" and workflowCode "${kase.workflowCode}" could not be created, the operation was not acknowledged`,
    );
  }

  return result;
};

const supplementaryDataFields = (kase) =>
  Object.fromEntries(
    Object.entries(kase.getSupplementaryDataUpdates()).map(([node, data]) => [
      `supplementaryData.${node}`,
      data,
    ]),
  );

export const SUPPLEMENTARY_DATA_CONFLICT = "SUPPLEMENTARY_DATA_CONFLICT";

const caseWriteFilter = (kase) => ({
  _id: kase.objectId,
  ...Object.fromEntries(
    Object.entries(kase.getOriginalSupplementaryData()).map(([node, data]) => [
      `supplementaryData.${node}`,
      data === undefined ? { $exists: false } : { $exists: true, $eq: data },
    ]),
  ),
});

const assertCaseUpdated = async (kase, result) => {
  if (!result.acknowledged) {
    throw Boom.internal(
      `Case with caseRef "${kase.caseRef}" could not be updated, the operation was not acknowledged`,
    );
  }
  if (result.matchedCount !== 0) {
    return;
  }
  const exists = await db
    .collection(collection)
    .findOne({ _id: kase.objectId }, { projection: { _id: 1 } });
  if (!exists) {
    throw Boom.notFound(`Case with id "${kase._id}" not found`);
  }
  throw Boom.conflict(
    "Case supplementary data changed; reload the case and try again",
    SUPPLEMENTARY_DATA_CONFLICT,
  );
};

// Compare the original node values so a late writer cannot erase newer data.
export const updateSupplementaryData = async (kase) => {
  const result = await db
    .collection(collection)
    .updateOne(caseWriteFilter(kase), { $set: supplementaryDataFields(kase) });
  await assertCaseUpdated(kase, result);
  kase.clearSupplementaryDataUpdates();
};

export const update = async (kase) => {
  const { _id, refs, supplementaryData, ...caseDocument } = new CaseDocument(
    kase,
  );

  const result = await db
    .collection(collection)
    .updateOne(caseWriteFilter(kase), {
      $set: { ...caseDocument, ...supplementaryDataFields(kase) },
      $addToSet: { refs: { $each: refs } },
    });
  await assertCaseUpdated(kase, result);
  kase.clearSupplementaryDataUpdates();
  return kase;
};

// Every member is found by any member's reference.
export const linkSeries = async ({ workflowCode, caseRefs }, session) => {
  await db
    .collection(collection)
    .updateMany(
      { workflowCode, caseRef: { $in: caseRefs } },
      { $addToSet: { refs: { $each: seriesRefs(caseRefs) } } },
      { session },
    );
};

const cursorCodecs = {
  caseRef: stringCodec,
  workflowCode: stringCodec,
  createdAt: dateCodec,
  closedAt: dateCodec,
  _id: objectIdCodec,
};

const toDir = (d) => (d === "asc" ? 1 : -1);

const ascDescToFlags = (sort) =>
  Object.fromEntries(
    Object.entries(sort)
      .filter(([_, v]) => !!v)
      .map(([k, v]) => [k, toDir(v)]),
  );

const toMongoFilter = ({ workflowCodes, search, assignedUserId }) => {
  const filter = {
    workflowCode: { $in: workflowCodes },
  };

  if (assignedUserId) {
    filter.assignedUserId = assignedUserId;
  }

  if (search && typeof search === "string") {
    const searchValue = search.trim().toLowerCase();
    filter.$or = [
      { caseRef: searchValue },
      { "payload.identifiers.sbi": searchValue },
    ];
  }

  return filter;
};

export const findAll = ({
  workflowCodes,
  search,
  assignedUserId,
  cursor,
  direction,
  sort,
  pageSize,
}) => {
  const cases = db.collection(collection);

  return paginate(cases, {
    filter: toMongoFilter({ workflowCodes, search, assignedUserId }),
    cursor,
    direction,
    sort: ascDescToFlags(sort),
    pageSize,
    codecs: cursorCodecs,
    project: {
      _id: 1,
      caseRef: 1,
      workflowCode: 1,
      currentPhase: 1,
      currentStage: 1,
      currentStatus: 1,
      assignedUserId: 1,
      createdAt: 1,
      payload: 1,
      originalConfigVersion: 1,
      currentConfigVersion: 1,
      configVersion: 1,
    },
    mapDocument: (doc) => {
      const legacy = doc.configVersion ?? null;
      return {
        _id: doc._id,
        caseRef: doc.caseRef,
        workflowCode: doc.workflowCode,
        position: new Position({
          phaseCode: doc.currentPhase,
          stageCode: doc.currentStage,
          statusCode: doc.currentStatus,
        }),
        assignedUserId: doc.assignedUserId,
        payload: doc.payload,
        createdAt: doc.createdAt,
        originalConfigVersion: doc.originalConfigVersion ?? legacy,
        currentConfigVersion: doc.currentConfigVersion ?? legacy,
      };
    },
  });
};

export const countByPosition = async (workflowCodes) => {
  const results = await db
    .collection(collection)
    .aggregate([
      { $match: { workflowCode: { $in: workflowCodes } } },
      {
        $group: {
          _id: {
            workflowCode: "$workflowCode",
            phaseCode: "$currentPhase",
            stageCode: "$currentStage",
            statusCode: "$currentStatus",
          },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  return results.map((r) => ({
    workflowCode: r._id.workflowCode,
    phaseCode: r._id.phaseCode,
    stageCode: r._id.stageCode,
    statusCode: r._id.statusCode,
    count: r.count,
  }));
};

export const findCasesAtStage = async ({
  workflowCode,
  phaseCode,
  stageCode,
  excludeStatuses = [],
}) => {
  const docs = await db
    .collection(collection)
    .find(
      {
        workflowCode,
        currentPhase: phaseCode,
        currentStage: stageCode,
        currentStatus: { $nin: excludeStatuses },
      },
      {
        projection: {
          _id: 1,
          caseRef: 1,
          payload: 1,
          createdAt: 1,
          currentPhase: 1,
          currentStage: 1,
          currentStatus: 1,
        },
      },
    )
    .toArray();

  return docs.map((doc) => ({
    _id: doc._id.toHexString(),
    caseRef: doc.caseRef,
    payload: doc.payload,
    createdAt: doc.createdAt.toISOString(),
    position: new Position({
      phaseCode: doc.currentPhase,
      stageCode: doc.currentStage,
      statusCode: doc.currentStatus,
    }),
  }));
};

export const findCasesByCaseRefsAndWorkflowCode = async (
  caseRefs,
  workflowCode,
) => {
  const docs = await db
    .collection(collection)
    .find({
      caseRef: { $in: caseRefs },
      workflowCode,
    })
    .toArray();

  return docs.map(toCase);
};

export const findByCaseRefAndWorkflowCode = async (
  caseRef,
  workflowCode,
  session,
) => {
  const caseDocument = await db.collection(collection).findOne(
    {
      caseRef,
      workflowCode,
    },
    { session },
  );
  return caseDocument && toCase(caseDocument);
};

export const findById = async (caseId, session) => {
  const caseDocument = await db.collection(collection).findOne(
    {
      _id: ObjectId.createFromHexString(caseId),
    },
    { session },
  );

  return caseDocument && toCase(caseDocument);
};

export const updateStage = async (caseId, nextStage, timelineEvent) => {
  const result = await db.collection(collection).updateOne(
    { _id: ObjectId.createFromHexString(caseId) },
    {
      $set: { currentStage: nextStage },
      $push: {
        timeline: {
          $each: [timelineEvent],
          $position: 0,
        },
      },
    },
  );

  if (result.matchedCount === 0) {
    throw Boom.notFound(`Case with id "${caseId}" not found`);
  }
};

export const updateCurrentConfigVersion = async (caseId, version) => {
  const _id =
    typeof caseId === "string" ? ObjectId.createFromHexString(caseId) : caseId;
  await db
    .collection(collection)
    .updateOne({ _id }, { $set: { currentConfigVersion: version } });
};

// The admin read model: stored documents as plain data, never a `Case`, and
// nothing here writes.
export const findSeriesMembers = (key) =>
  seriesMembersCursor(db.collection(collection), key, {
    maxTimeMS: actuatorReadMaxTimeMs(),
  }).toArray();

export const findStoredCase = async (key) => {
  const [doc] = await db
    .collection(collection)
    .aggregate(storedCasePipeline(key), {
      maxTimeMS: actuatorReadMaxTimeMs(),
    })
    .toArray();

  return doc ?? null;
};

// The case's stored size and its document as stored, as base64 of its own
// bytes, or null when it is stored in more than RAW_CAP_BYTES; null for no
// such case.
export const findStoredCaseDocument = async ({ workflowCode, caseRef }) => {
  const [stored] = await readStoredDocuments(collection, {
    match: { workflowCode, caseRef },
    unset: CASE_RAW_UNSET,
    maxBytes: RAW_CAP_BYTES,
    limit: 1,
    maxTimeMS: actuatorReadMaxTimeMs(),
  });

  return stored
    ? {
        storedBytes: stored.storedBytes,
        document: stored.document?.toString("base64") ?? null,
      }
    : null;
};

export const caseExists = async ({ workflowCode, caseRef }) =>
  (await db
    .collection(collection)
    .findOne(
      { workflowCode, caseRef },
      { projection: { _id: 1 }, maxTimeMS: actuatorReadMaxTimeMs() },
    )) !== null;
