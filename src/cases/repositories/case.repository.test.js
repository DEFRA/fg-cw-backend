import Boom from "@hapi/boom";
import { MongoServerError, ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import {
  RAW_CAP_BYTES,
  readStoredDocuments,
} from "../../common/stored-document.js";
import { db } from "../../common/mongo-client.js";
import { paginate } from "../../common/paginate.js";
import { Case } from "../models/case.js";
import { Position } from "../models/position.js";
import { TimelineEvent } from "../models/timeline-event.js";
import {
  caseExists,
  countByPosition,
  findAll,
  findCasesAtStage,
  findSeriesMembers,
  findStoredCase,
  findStoredCaseDocument,
  linkSeries,
  findByCaseRefAndWorkflowCode,
  findById,
  findCasesByCaseRefsAndWorkflowCode,
  save,
  update,
  updateSupplementaryData,
  updateStage,
} from "./case.repository.js";
import {
  CASE_ROW_PROJECTION,
  storedCasePipeline,
} from "./case/admin-case-query.js";
import { CaseDocument } from "./case/case-document.js";

vi.mock("../../common/mongo-client.js");
vi.mock("../../common/stored-document.js", async (importOriginal) => ({
  ...(await importOriginal()),
  readStoredDocuments: vi.fn(),
}));
// Only `paginate` is mocked. The cursor codecs beside it are the real ones on
// purpose: they are what a tampered cursor is refused by, so a test asserting
// their behaviour against an auto-mocked stub would assert nothing.
vi.mock("../../common/paginate.js", async (importOriginal) => ({
  ...(await importOriginal()),
  paginate: vi.fn(),
}));

describe("save", () => {
  it("creates a case and returns it", async () => {
    const insertOne = vi.fn().mockResolvedValue({
      acknowledged: true,
    });

    db.collection.mockReturnValue({
      insertOne,
    });

    const caseMock = Case.createMock();

    await save(caseMock);

    expect(db.collection).toHaveBeenCalledWith("cases");

    expect(insertOne.mock.calls[0][0]).toEqual(new CaseDocument(caseMock));
  });

  it("gives a new case its refs", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });

    await save(
      Case.createMock({
        caseRef: "ABC-123",
        payload: { identifiers: { sbi: "900000001" } },
      }),
    );

    expect(insertOne.mock.calls[0][0].refs).toEqual([
      "ref:abc-123",
      "sbi:900000001",
    ]);
  });

  it("throws Boom.conflict when case with caseRef and workflowCode exists", async () => {
    const error = new MongoServerError("E11000 duplicate key error collection");
    error.code = 11000;

    db.collection.mockReturnValue({
      insertOne: vi.fn().mockRejectedValue(error),
    });

    const caseMock = Case.createMock();

    await expect(save(caseMock)).rejects.toThrow(
      Boom.conflict(
        `Case with caseRef "${caseMock.caseRef}" and workflowCode "${caseMock.workflowCode}" already exists`,
      ),
    );
  });

  it("throws when an error occurs", async () => {
    const error = new Error("Unexpected error");

    const insertOne = vi.fn().mockRejectedValue(error);

    db.collection.mockReturnValue({
      insertOne,
    });

    const caseMock = Case.createMock();

    await expect(save(caseMock)).rejects.toThrow(error);
  });

  it("throws when write is unacknowledged", async () => {
    const insertOne = vi.fn().mockResolvedValue({
      acknowledged: false,
    });

    db.collection.mockReturnValue({
      insertOne,
    });

    const caseMock = Case.createMock();

    await expect(save(caseMock)).rejects.toThrow(
      Boom.internal(
        'Case with caseRef "case-ref" and workflowCode "workflow-code" could not be created, the operation was not acknowledged',
      ),
    );
  });
});

describe("update", () => {
  it("preserves incompatible historical context after loading and saving another change", async () => {
    const historicalContext = {
      taskName: "Original historical name",
      futureField: "Keep me",
    };
    const document = CaseDocument.createMock();
    document.timeline.push({
      eventType: "TASK_COMPLETED",
      createdBy: "System",
      createdAt: "2025-01-01T00:00:00.000Z",
      description: "Task completed",
      data: {
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        taskGroupCode: "REMOVED",
        taskCode: "OLD_TASK",
      },
      recordedContext: historicalContext,
    });
    const updateOne = vi
      .fn()
      .mockResolvedValue({ acknowledged: true, matchedCount: 1 });
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(document),
      updateOne,
    });
    const kase = await findById(document._id.toHexString());
    kase.addNote({ text: "Another change", createdBy: "System" });
    await update(kase);
    const savedTimeline = updateOne.mock.calls[0][1].$set.timeline;
    expect(
      savedTimeline.find((event) => event.eventType === "TASK_COMPLETED")
        .recordedContext,
    ).toEqual(historicalContext);
  });

  it("updates a case and returns it", async () => {
    const updateOne = vi.fn().mockResolvedValue({
      acknowledged: true,
      matchedCount: 1,
    });

    db.collection.mockReturnValue({
      updateOne,
    });

    const caseMock = Case.createMock({
      closed: true,
      closedAt: new Date(),
      supplementaryData: {
        agreements: [{ agreementRef: "updated" }],
        other: [{ id: "unchanged" }],
      },
    });

    caseMock.updateSupplementaryData({
      targetNode: "agreements",
      dataType: "ARRAY",
      key: "agreementRef",
      data: { agreementRef: "updated" },
    });
    const result = await update(caseMock);

    const { _id, refs, supplementaryData, ...document } = new CaseDocument(
      caseMock,
    );

    expect(db.collection).toHaveBeenCalledWith("cases");

    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: caseMock.objectId,
        "supplementaryData.agreements": {
          $exists: true,
          $eq: [{ agreementRef: "updated" }],
        },
      },
      {
        $set: {
          ...document,
          "supplementaryData.agreements": supplementaryData.agreements,
        },
        $addToSet: { refs: { $each: refs } },
      },
    );

    expect(result).toBe(caseMock);
  });

  it("sends no whole refs array, so series refs survive", async () => {
    const updateOne = vi.fn().mockResolvedValue({
      acknowledged: true,
      matchedCount: 1,
    });
    db.collection.mockReturnValue({ updateOne });

    await update(Case.createMock());

    const [, { $set: document }] = updateOne.mock.calls[0];

    expect(document).not.toHaveProperty("refs");
    expect(document).not.toHaveProperty("_id");
  });

  it("throws bad request when case is not found", async () => {
    const updateOne = vi.fn().mockResolvedValue({
      acknowledged: true,
      matchedCount: 0,
    });

    db.collection.mockReturnValue({
      updateOne,
      findOne: vi.fn().mockResolvedValue(null),
    });

    const caseMock = Case.createMock();

    await expect(update(caseMock)).rejects.toThrow(
      `Case with id "${caseMock._id}" not found`,
    );
  });

  it("throws bad request when write is unacknowledged", async () => {
    const updateOne = vi.fn().mockResolvedValue({
      acknowledged: false,
      matchedCount: 1,
    });

    db.collection.mockReturnValue({
      updateOne,
    });

    const caseMock = Case.createMock();

    await expect(update(caseMock)).rejects.toThrow(
      `Case with caseRef "${caseMock.caseRef}" could not be updated, the operation was not acknowledged`,
    );
  });
});

describe("linkSeries", () => {
  it("gives every member every member's ref, in one write", async () => {
    const updateMany = vi.fn().mockResolvedValue({});
    db.collection.mockReturnValue({ updateMany });

    await linkSeries(
      {
        workflowCode: "example-workflow",
        caseRefs: ["ABC-1", "ABC-2", "ABC-3"],
      },
      "session",
    );

    expect(db.collection).toHaveBeenCalledWith("cases");
    expect(updateMany.mock.calls).toEqual([
      [
        {
          workflowCode: "example-workflow",
          caseRef: { $in: ["ABC-1", "ABC-2", "ABC-3"] },
        },
        {
          $addToSet: {
            refs: { $each: ["ref:abc-1", "ref:abc-2", "ref:abc-3"] },
          },
        },
        { session: "session" },
      ],
    ]);
  });
});

describe("findCasesAtStage", () => {
  it("finds the cases at a stage, leaving out the excluded statuses", async () => {
    const _id = new ObjectId();
    const createdAt = new Date("2026-01-02T03:04:05.000Z");
    const payload = { identifiers: { sbi: "900000001" } };
    const toArray = vi.fn().mockResolvedValue([
      {
        _id,
        caseRef: "CASE-1",
        payload,
        createdAt,
        currentPhase: "PHASE_PRE_AWARD",
        currentStage: "STAGE_REVIEW_APPLICATION",
        currentStatus: "APPLICATION_RECEIVED",
      },
    ]);
    const find = vi.fn().mockReturnValue({ toArray });
    db.collection.mockReturnValue({ find });

    const cases = await findCasesAtStage({
      workflowCode: "water-management",
      phaseCode: "PHASE_PRE_AWARD",
      stageCode: "STAGE_REVIEW_APPLICATION",
      excludeStatuses: ["APPLICATION_WITHDRAWN"],
    });

    expect(db.collection).toHaveBeenCalledWith("cases");
    expect(find).toHaveBeenCalledWith(
      {
        workflowCode: "water-management",
        currentPhase: "PHASE_PRE_AWARD",
        currentStage: "STAGE_REVIEW_APPLICATION",
        currentStatus: { $nin: ["APPLICATION_WITHDRAWN"] },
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
    );
    expect(cases).toEqual([
      {
        _id: _id.toHexString(),
        caseRef: "CASE-1",
        payload,
        createdAt: "2026-01-02T03:04:05.000Z",
        position: new Position({
          phaseCode: "PHASE_PRE_AWARD",
          stageCode: "STAGE_REVIEW_APPLICATION",
          statusCode: "APPLICATION_RECEIVED",
        }),
      },
    ]);
  });

  it("excludes no statuses when none are given", async () => {
    const find = vi
      .fn()
      .mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) });
    db.collection.mockReturnValue({ find });

    await findCasesAtStage({
      workflowCode: "water-management",
      phaseCode: "PHASE_PRE_AWARD",
      stageCode: "STAGE_REVIEW_APPLICATION",
    });

    expect(find.mock.calls[0][0].currentStatus).toEqual({ $nin: [] });
  });
});

describe("findAll", () => {
  it("calls paginate with correct options", async () => {
    const mockCollection = {};
    db.collection.mockReturnValue(mockCollection);

    const paginateResult = { data: [], pagination: { totalCount: 0 } };
    paginate.mockResolvedValue(paginateResult);

    const result = await findAll({
      workflowCodes: ["WORKFLOW_1"],
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 20,
    });

    expect(db.collection).toHaveBeenCalledWith("cases");
    expect(paginate).toHaveBeenCalledWith(
      mockCollection,
      expect.objectContaining({
        filter: { workflowCode: { $in: ["WORKFLOW_1"] } },
        cursor: undefined,
        direction: "forward",
        pageSize: 20,
      }),
    );
    expect(result).toEqual(paginateResult);
  });

  it("passes codecs that correctly encode and decode cursor values", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { codecs } = paginate.mock.calls[0][1];

    // caseRef codec is identity
    expect(codecs.caseRef.encode("REF-001")).toBe("REF-001");
    expect(codecs.caseRef.decode("REF-001")).toBe("REF-001");

    // createdAt codec converts Date <-> ISO string
    const date = new Date("2025-06-01T12:00:00.000Z");
    expect(codecs.createdAt.encode(date)).toBe("2025-06-01T12:00:00.000Z");
    expect(codecs.createdAt.decode("2025-06-01T12:00:00.000Z")).toEqual(date);

    // _id codec converts ObjectId <-> hex string
    const oid = ObjectId.createFromHexString("6800c9feb76f8f854ebf901a");
    expect(codecs._id.encode(oid)).toBe("6800c9feb76f8f854ebf901a");
    expect(codecs._id.decode("6800c9feb76f8f854ebf901a")).toEqual(oid);
  });

  it("passes mapDocument that maps case documents correctly", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { mapDocument } = paginate.mock.calls[0][1];

    const oid = new ObjectId();
    const createdAt = new Date("2025-01-01T00:00:00.000Z");
    const doc = {
      _id: oid,
      caseRef: "REF-001",
      workflowCode: "WF",
      currentPhase: "PHASE_1",
      currentStage: "STAGE_1",
      currentStatus: "STATUS_1",
      assignedUserId: "user-123",
      payload: { foo: "bar" },
      createdAt,
    };

    const mapped = mapDocument(doc);

    expect(mapped).toEqual({
      _id: oid,
      caseRef: "REF-001",
      workflowCode: "WF",
      position: expect.objectContaining({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "STATUS_1",
      }),
      assignedUserId: "user-123",
      payload: { foo: "bar" },
      createdAt,
      originalConfigVersion: null,
      currentConfigVersion: null,
    });
  });

  it("converts sort directions to MongoDB sort flags", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { workflowCode: "asc", createdAt: "desc", caseRef: "asc" },
      pageSize: 10,
    });

    const { sort } = paginate.mock.calls[0][1];
    expect(sort).toEqual({ workflowCode: 1, createdAt: -1, caseRef: 1 });
  });

  it("provides cursor codecs for workflowCode sorting", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { workflowCode: "asc" },
      pageSize: 10,
    });

    const { codecs } = paginate.mock.calls[0][1];
    expect(codecs.workflowCode.encode("wf-001")).toBe("wf-001");
    expect(codecs.workflowCode.decode("wf-001")).toBe("wf-001");
  });

  it("filters out undefined sort values", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { workflowCode: undefined, createdAt: "desc", caseRef: undefined },
      pageSize: 10,
    });

    const { sort } = paginate.mock.calls[0][1];
    expect(sort).toEqual({ createdAt: -1 });
  });

  it("builds search filter for caseRef and SBI when search is provided", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      search: "12345",
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
      $or: [{ caseRef: "12345" }, { "payload.identifiers.sbi": "12345" }],
    });
  });

  it("lowercases search input to match stored caseRefs", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      search: "WMP-F42-WDE",
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
      $or: [
        { caseRef: "wmp-f42-wde" },
        { "payload.identifiers.sbi": "wmp-f42-wde" },
      ],
    });
  });

  it("does not add $or filter when search is not provided", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      search: undefined,
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
    });
    expect(filter.$or).toBeUndefined();
  });

  it("filters by assignedUserId when provided", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      assignedUserId: "60c72b2f9b1e8d001c8e4f5a",
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
      assignedUserId: "60c72b2f9b1e8d001c8e4f5a",
    });
  });

  it("combines assignedUserId with search", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      search: "12345",
      assignedUserId: "60c72b2f9b1e8d001c8e4f5a",
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
      assignedUserId: "60c72b2f9b1e8d001c8e4f5a",
      $or: [{ caseRef: "12345" }, { "payload.identifiers.sbi": "12345" }],
    });
  });

  it("does not filter by assignedUserId when not provided", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).not.toHaveProperty("assignedUserId");
  });

  it("does not add $or filter when search is empty string", async () => {
    db.collection.mockReturnValue({});
    paginate.mockResolvedValue({ data: [], pagination: {} });

    await findAll({
      workflowCodes: ["WF"],
      search: "",
      cursor: undefined,
      direction: "forward",
      sort: { createdAt: "desc" },
      pageSize: 10,
    });

    const { filter } = paginate.mock.calls[0][1];
    expect(filter).toEqual({
      workflowCode: { $in: ["WF"] },
    });
    expect(filter.$or).toBeUndefined();
  });
});

describe("findCasesByCaseRefsAndWorkflowCode", () => {
  it("finds case in a list of caseRefs", async () => {
    const doc = CaseDocument.createMock();
    const ref = doc.caseRef;
    const find = vi.fn().mockReturnValueOnce({ toArray: () => [doc] });

    db.collection.mockReturnValue({
      find,
    });
    const result = await findCasesByCaseRefsAndWorkflowCode(
      ["case-ref-1", ref],
      "workflow-code",
    );
    expect(find).toHaveBeenCalledTimes(1);
    expect(result[0].caseRef).toBe(ref);
  });
});

describe("findByCaseRefAndWorkflowCode", () => {
  it("finds case", async () => {
    const doc = CaseDocument.createMock();
    const ref = doc.caseRef;
    const findOne = vi.fn().mockReturnValue(doc);

    db.collection.mockReturnValue({
      findOne,
    });
    const result = await findByCaseRefAndWorkflowCode(ref, "workflow-code");
    expect(result.caseRef).toBe(ref);
  });
});

describe("findById", () => {
  it("returns a case by id", async () => {
    const doc = CaseDocument.createMock();
    const caseId = doc._id.toString();

    const findOne = vi.fn().mockReturnValue(doc);

    db.collection.mockReturnValue({
      findOne,
    });

    const result = await findById(caseId);

    expect(db.collection).toHaveBeenCalledWith("cases");

    expect(findOne).toHaveBeenCalledWith(
      {
        _id: doc._id,
      },
      { session: undefined },
    );

    expect(result).toEqual(
      Case.createMock({
        _id: caseId,
        closed: false,
        assignedUser: { id: "64c88faac1f56f71e1b89a33" },
        requiredRoles: undefined,
      }),
    );
  });

  it("returns null when no case is found", async () => {
    const caseId = "6800c9feb76f8f854ebf901a";

    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(null),
    });

    const result = await findById(caseId);

    expect(result).toEqual(null);
  });

  it("maps task commentRefs from database document", async () => {
    const doc = CaseDocument.createMock();
    const caseId = doc._id.toString();

    // Add commentRefs to the task in the document
    doc.phases[0].stages[0].taskGroups[0].tasks[0].commentRefs = [
      { value: "ACCEPTED", ref: "abc123def456" },
    ];

    const findOne = vi.fn().mockReturnValue(doc);

    db.collection.mockReturnValue({
      findOne,
    });

    const result = await findById(caseId);

    const task = result.phases[0].stages[0].taskGroups[0].tasks[0];
    expect(task.commentRefs).toEqual([
      { value: "ACCEPTED", ref: "abc123def456" },
    ]);
  });
});

describe("updateStage", () => {
  it("updates the stage of a case", async () => {
    const caseId = "6800c9feb76f8f854ebf901a";
    const timelineEvent = TimelineEvent.createMock();

    const updateOne = vi.fn().mockResolvedValue({
      acknowledged: true,
      matchedCount: 1,
    });

    db.collection.mockReturnValue({
      updateOne,
    });

    await updateStage(caseId, "APPLICATION_RECEIPT", timelineEvent);

    expect(db.collection).toHaveBeenCalledWith("cases");

    expect(updateOne).toHaveBeenCalledWith(
      { _id: ObjectId.createFromHexString(caseId) },
      {
        $set: { currentStage: "APPLICATION_RECEIPT" },
        $push: {
          timeline: {
            $each: [timelineEvent],
            $position: 0,
          },
        },
      },
    );
  });

  it("throws Boom.notFound when case is not found", async () => {
    const caseId = "6800c9feb76f8f854ebf901a";

    db.collection.mockReturnValue({
      updateOne: vi.fn().mockResolvedValue({
        acknowledged: true,
        matchedCount: 0,
      }),
    });

    await expect(updateStage(caseId, "APPLICATION_RECEIPT")).rejects.toThrow(
      Boom.notFound(`Case with id "${caseId}" not found`),
    );
  });
});

describe("countByPosition", () => {
  // Given cases exist for the requested workflow codes
  // When counting by lifecycle position
  // Then they are grouped by phase/stage/status and summed
  it("groups cases by phase, stage and status and sums each group", async () => {
    const aggregate = vi.fn().mockReturnValue({
      toArray: () => [
        {
          _id: {
            workflowCode: "woodland",
            phaseCode: "PRE_AWARD",
            stageCode: "REVIEW",
            statusCode: "IN_PROGRESS",
          },
          count: 40,
        },
        {
          _id: {
            workflowCode: "woodland",
            phaseCode: "CLOSED",
            stageCode: "CLOSED",
            statusCode: "WITHDRAWN",
          },
          count: 10,
        },
      ],
    });

    db.collection.mockReturnValue({ aggregate });

    const result = await countByPosition(["woodland"]);

    expect(db.collection).toHaveBeenCalledWith("cases");
    expect(aggregate).toHaveBeenCalledWith([
      { $match: { workflowCode: { $in: ["woodland"] } } },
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
    ]);

    // And the grouped _id is flattened into a plain count row
    expect(result).toEqual([
      {
        workflowCode: "woodland",
        phaseCode: "PRE_AWARD",
        stageCode: "REVIEW",
        statusCode: "IN_PROGRESS",
        count: 40,
      },
      {
        workflowCode: "woodland",
        phaseCode: "CLOSED",
        stageCode: "CLOSED",
        statusCode: "WITHDRAWN",
        count: 10,
      },
    ]);
  });

  // Given no cases match the requested workflow codes
  // When counting by lifecycle position
  // Then an empty list is returned (not an error)
  it("returns an empty list when no cases match", async () => {
    const aggregate = vi.fn().mockReturnValue({ toArray: () => [] });
    db.collection.mockReturnValue({ aggregate });

    const result = await countByPosition(["unknown"]);

    expect(result).toEqual([]);
  });
});

describe("updateSupplementaryData", () => {
  it("sets only changed supplementary nodes, preserving unrelated case edits", async () => {
    const kase = Case.createMock();
    kase.updateSupplementaryData({
      targetNode: "results",
      dataType: "ARRAY",
      key: "id",
      data: { id: "id-1" },
    });
    const updateOne = vi
      .fn()
      .mockResolvedValue({ acknowledged: true, matchedCount: 1 });
    db.collection.mockReturnValue({ updateOne });
    await updateSupplementaryData(kase);
    expect(updateOne).toHaveBeenCalledWith(
      { _id: kase.objectId, "supplementaryData.results": { $exists: false } },
      {
        $set: {
          "supplementaryData.results": kase.supplementaryData.toJSON().results,
        },
      },
    );
  });
  it.each([
    { acknowledged: true, matchedCount: 0 },
    { acknowledged: false, matchedCount: 1 },
  ])("rejects failed write %j", async (result) => {
    db.collection.mockReturnValue({
      updateOne: vi.fn().mockResolvedValue(result),
      findOne: vi.fn().mockResolvedValue(null),
    });
    await expect(updateSupplementaryData(Case.createMock())).rejects.toThrow();
  });
});

describe("admin read model", () => {
  const MAX_TIME_MS = 3000;

  it("reads a series' members once, on the unique key", async () => {
    const rows = [{ caseRef: "ref-1" }];
    const find = vi
      .fn()
      .mockReturnValue({ toArray: vi.fn().mockResolvedValue(rows) });
    db.collection.mockReturnValue({ find });

    expect(
      await findSeriesMembers({
        workflowCode: "frps",
        caseRefs: ["ref-0", "ref-1"],
      }),
    ).toBe(rows);
    expect(db.collection).toHaveBeenCalledWith("cases");
    expect(find).toHaveBeenCalledWith(
      { workflowCode: "frps", caseRef: { $in: ["ref-0", "ref-1"] } },
      {
        projection: CASE_ROW_PROJECTION,
        hint: { workflowCode: 1, caseRef: 1 },
        maxTimeMS: MAX_TIME_MS,
      },
    );
  });

  it("reads a stored case's summary through its pipeline", async () => {
    const doc = { caseRef: "ref-1", storedBytes: 9 };
    const aggregate = vi
      .fn()
      .mockReturnValue({ toArray: vi.fn().mockResolvedValue([doc]) });
    db.collection.mockReturnValue({ aggregate });
    const key = { workflowCode: "frps", caseRef: "ref-1" };

    expect(await findStoredCase(key)).toBe(doc);
    expect(aggregate).toHaveBeenCalledWith(storedCasePipeline(key), {
      maxTimeMS: MAX_TIME_MS,
    });
  });

  it("reads a case's document as stored, whole, within the cap, as base64", async () => {
    const bytes = Buffer.from("bytes");
    readStoredDocuments.mockResolvedValue([
      { storedBytes: 9, document: bytes },
    ]);
    const key = { workflowCode: "frps", caseRef: "ref-1" };

    expect(await findStoredCaseDocument(key)).toEqual({
      storedBytes: 9,
      document: bytes.toString("base64"),
    });
    expect(readStoredDocuments).toHaveBeenCalledWith("cases", {
      match: key,
      unset: [],
      maxBytes: RAW_CAP_BYTES,
      limit: 1,
      maxTimeMS: MAX_TIME_MS,
    });
  });

  it("answers a null document for a case past the cap", async () => {
    readStoredDocuments.mockResolvedValue([
      { storedBytes: RAW_CAP_BYTES + 1, document: null },
    ]);

    expect(
      await findStoredCaseDocument({ workflowCode: "frps", caseRef: "ref-1" }),
    ).toEqual({ storedBytes: RAW_CAP_BYTES + 1, document: null });
  });

  it("answers null for a case document that is not there", async () => {
    readStoredDocuments.mockResolvedValue([]);

    expect(
      await findStoredCaseDocument({ workflowCode: "frps", caseRef: "ref-1" }),
    ).toBeNull();
  });

  it("answers null for a stored case that is not there", async () => {
    db.collection.mockReturnValue({
      aggregate: () => ({ toArray: vi.fn().mockResolvedValue([]) }),
    });

    expect(
      await findStoredCase({ workflowCode: "frps", caseRef: "ref-1" }),
    ).toBeNull();
  });

  it.each([
    [{ _id: "id" }, true],
    [null, false],
  ])("checks existence from an _id-only read", async (found, exists) => {
    const findOne = vi.fn().mockResolvedValue(found);
    db.collection.mockReturnValue({ findOne });

    expect(await caseExists({ workflowCode: "frps", caseRef: "ref-1" })).toBe(
      exists,
    );
    expect(findOne).toHaveBeenCalledWith(
      { workflowCode: "frps", caseRef: "ref-1" },
      { projection: { _id: 1 }, maxTimeMS: MAX_TIME_MS },
    );
  });
});
