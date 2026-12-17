import Boom from "@hapi/boom";
import { MongoServerError } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../common/mongo-client.js";
import { Position } from "../models/position.js";
import { WorkflowComms } from "../models/workflow-comms.js";
import { WorkflowEndpoint } from "../models/workflow-endpoint.js";
import { Workflow } from "../models/workflow.js";
import { createRoleFilter } from "../use-cases/create-role-filter.js";
import {
  findAll,
  findAllCodes,
  findByCodeAndVersion,
  findStoredVersions,
  findStoredWorkflowRow,
  findWorkflowNames,
  save,
  saveFromDefinition,
} from "./workflow.repository.js";
import {
  storedWorkflowPipeline,
  WORKFLOW_NAMES_PROJECTION,
} from "./workflow/admin-workflow-query.js";
import { CommsDocument } from "./workflow/comms-document.js";
import { WorkflowDocument } from "./workflow/workflow-document.js";

vi.mock("../../common/mongo-client.js");

describe("save", () => {
  it("creates a workflow and returns it", async () => {
    const insertOne = vi.fn().mockResolvedValue({
      acknowledged: true,
    });

    db.collection.mockReturnValue({
      insertOne,
    });

    const workflow = Workflow.createMock();

    await save(workflow);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(insertOne.mock.calls[0][0]).toBeInstanceOf(WorkflowDocument);
    expect(insertOne.mock.calls[0][0]).toEqual(new WorkflowDocument(workflow));
  });

  it("stores only the endpoint fields the workflow knows about", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });
    const endpoint = WorkflowEndpoint.createMock();

    await save(
      Workflow.createMock({
        endpoints: [{ ...endpoint, unexpected: "not stored" }],
      }),
    );

    expect(insertOne.mock.calls[0][0].endpoints).toEqual([{ ...endpoint }]);
  });

  it("stores only the comms fields the workflow knows about", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });
    const comms = CommsDocument.createMock();

    await save(
      Workflow.createMock({
        comms: [new WorkflowComms({ ...comms, unexpected: "not stored" })],
      }),
    );

    expect(insertOne.mock.calls[0][0].comms).toEqual([{ ...comms }]);
  });

  it("stores no comms for a workflow that defines none", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });

    await save(Workflow.createMock());

    expect(insertOne.mock.calls[0][0]).not.toHaveProperty("comms");
  });

  it("throws Boom.conflict when a workflow with the same code exists", async () => {
    const error = new MongoServerError("E11000 duplicate key error collection");
    error.code = 11000;

    db.collection.mockReturnValue({
      insertOne: vi.fn().mockRejectedValue(error),
    });

    const workflow = Workflow.createMock();

    await expect(save(workflow)).rejects.toThrow(
      Boom.conflict(
        `Workflow with code "${workflow.code}" version "${workflow.version}" already exists`,
      ),
    );
  });

  it("throws when an error occurs", async () => {
    const error = new Error("Unexpected error");

    db.collection.mockReturnValue({
      insertOne: vi.fn().mockRejectedValue(error),
    });

    const workflow = Workflow.createMock();

    await expect(save(workflow)).rejects.toThrow(error);
  });

  it("throws when write is unacknowledged", async () => {
    db.collection.mockReturnValue({
      insertOne: vi.fn().mockResolvedValue({
        acknowledged: false,
      }),
    });

    const workflow = Workflow.createMock();

    await expect(save(workflow)).rejects.toThrow(
      Boom.internal(
        `Workflow with code "${workflow.code}" could not be created, the operation was not acknowledged`,
      ),
    );
  });
});

describe("findAll", () => {
  it("returns a list of workflows", async () => {
    const workflows = [
      WorkflowDocument.createMock(),
      WorkflowDocument.createMock(),
    ];

    db.collection.mockReturnValue({
      find: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue(workflows),
      }),
    });

    const result = await findAll();

    expect(db.collection).toHaveBeenCalledWith("workflows");

    expect(result[0]).toBeInstanceOf(Workflow);
    expect(result[1]).toBeInstanceOf(Workflow);
    expect(result[0]._id.toString()).toEqual(workflows[0]._id.toString());
    expect(result[1]._id.toString()).toEqual(workflows[1]._id.toString());
    expect(result[0].templates).toEqual(workflows[0].templates);
    expect(result[1].templates).toEqual(workflows[1].templates);
  });

  it("returns workflows filtered by single code", async () => {
    const workflows = [
      WorkflowDocument.createMock({ code: "WORKFLOW_A" }),
      WorkflowDocument.createMock({ code: "WORKFLOW_B" }),
    ];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([workflows[0]]),
    });

    db.collection.mockReturnValue({ find });

    const query = { codes: ["WORKFLOW_A"] };
    const result = await findAll(query);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({
      code: { $in: ["WORKFLOW_A"] },
    });
    expect(result[0].code).toBe("WORKFLOW_A");
    expect(result[0]._id.toString()).toBe(workflows[0]._id.toString());
  });

  it("returns workflows filtered by multiple codes", async () => {
    const workflows = [
      WorkflowDocument.createMock({ code: "WORKFLOW_A" }),
      WorkflowDocument.createMock({ code: "WORKFLOW_B" }),
      WorkflowDocument.createMock({ code: "WORKFLOW_C" }),
    ];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([workflows[0], workflows[2]]),
    });

    db.collection.mockReturnValue({ find });

    const query = { codes: ["WORKFLOW_A", "WORKFLOW_C"] };
    const result = await findAll(query);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({
      code: { $in: ["WORKFLOW_A", "WORKFLOW_C"] },
    });
    expect(result[0].code).toBe("WORKFLOW_A");
    expect(result[1].code).toBe("WORKFLOW_C");
  });

  it("returns all workflows when codes query is empty", async () => {
    const workflows = [
      WorkflowDocument.createMock(),
      WorkflowDocument.createMock(),
    ];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue(workflows),
    });

    db.collection.mockReturnValue({ find });

    const query = { codes: [] };
    const result = await findAll(query);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({});
    expect(result[0]._id.toString()).toEqual(workflows[0]._id.toString());
    expect(result[1]._id.toString()).toEqual(workflows[1]._id.toString());
  });

  it("returns no results when no workflows match the codes", async () => {
    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    });

    db.collection.mockReturnValue({ find });

    const query = { codes: ["NON_EXISTENT_CODE"] };
    const result = await findAll(query);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({
      code: { $in: ["NON_EXISTENT_CODE"] },
    });
    expect(result).toEqual([]);
  });

  it("uses filters passed to mongodb", async () => {
    const workflows = [
      WorkflowDocument.createMock({ code: "WORKFLOW_A" }),
      WorkflowDocument.createMock({ code: "WORKFLOW_B" }),
    ];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([workflows[0]]),
    });

    db.collection.mockReturnValue({ find });

    const query = createRoleFilter(["ROLE_1", "ROLE_3"]);
    const result = await findAll(query);

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({
      ...query,
    });

    expect(result[0]._id.toString()).toEqual(workflows[0]._id.toString());
  });
});

describe("findByCodeAndVersion", () => {
  it("returns workflow by code and version", async () => {
    const workflowDocument = WorkflowDocument.createMock();

    const findOne = vi.fn().mockResolvedValue(workflowDocument);

    db.collection.mockReturnValue({ findOne });

    const result = await findByCodeAndVersion("frps-private-beta", "1.0.0");

    expect(findOne).toHaveBeenCalledWith({
      code: "frps-private-beta",
      version: "1.0.0",
    });
    expect(result._id.toString()).toEqual(workflowDocument._id.toString());
  });

  it("keeps every endpoint field when a workflow is read back", async () => {
    const workflowDocument = WorkflowDocument.createMock();
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(workflowDocument),
    });

    const result = await findByCodeAndVersion("frps-private-beta", "1.0.0");

    expect(result.endpoints).toEqual([WorkflowEndpoint.createMock()]);
  });

  it("reads comms and the comms a transition sends back", async () => {
    const workflowDocument = WorkflowDocument.createMock();
    workflowDocument.comms = [CommsDocument.createMock()];
    workflowDocument.phases[0].stages[0].statuses[0].transitions[0].sendComms =
      ["DRAFT_AGREEMENT_READY"];
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(workflowDocument),
    });

    const result = await findByCodeAndVersion("frps-private-beta", "1.0.0");

    expect(result.findComms("DRAFT_AGREEMENT_READY")).toEqual(
      new WorkflowComms(CommsDocument.createMock()),
    );
    expect(
      result.getTransitionForTargetPosition(
        Position.from("PHASE_1:STAGE_1:STATUS_1"),
        Position.from("PHASE_1:STAGE_1:STATUS_2"),
      ).sendComms,
    ).toEqual(["DRAFT_AGREEMENT_READY"]);
  });

  it("reads back stored comms that publishing would now reject", async () => {
    const workflowDocument = WorkflowDocument.createMock();
    workflowDocument.comms = [
      CommsDocument.createMock({
        notifyTemplateId: "5f2b8c4e:9d1a:4c3b:8e7f:1a2b3c4d5e6f",
        recipient: "jsonata:(",
      }),
    ];
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(workflowDocument),
    });

    const result = await findByCodeAndVersion("frps-private-beta", "1.0.0");

    expect(result.findComms("DRAFT_AGREEMENT_READY")).toMatchObject({
      notifyTemplateId: "5f2b8c4e:9d1a:4c3b:8e7f:1a2b3c4d5e6f",
      recipient: "jsonata:(",
    });
  });

  it("reads a workflow stored without comms as sending nothing", async () => {
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(WorkflowDocument.createMock()),
    });

    const result = await findByCodeAndVersion("frps-private-beta", "1.0.0");

    expect(result.comms).toBeUndefined();
    expect(
      result.getTransitionForTargetPosition(
        Position.from("PHASE_1:STAGE_1:STATUS_1"),
        Position.from("PHASE_1:STAGE_1:STATUS_2"),
      ).sendComms,
    ).toBeUndefined();
  });

  it("returns null when no workflow is found", async () => {
    db.collection.mockReturnValue({
      findOne: vi.fn().mockResolvedValue(null),
    });

    const result = await findByCodeAndVersion("DOESNT_EXIST", "1.0.0");

    expect(result).toEqual(null);
  });
});

describe("saveFromDefinition", () => {
  const workflowDefinition = {
    code: "pigs-might-fly",
    pages: {},
    phases: [
      {
        code: "PRE_AWARD",
        name: "Pre award",
        stages: [
          {
            code: "REVIEW",
            name: "Review",
            taskGroups: [],
            statuses: [{ code: "RECEIVED", name: "Received", transitions: [] }],
          },
        ],
      },
    ],
    requiredRoles: { allOf: [], anyOf: [] },
    definitions: {},
    endpoints: [],
  };

  it("stores the workflow built from the definition", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });

    const result = await saveFromDefinition(workflowDefinition, "1.0.2");

    const [stored] = insertOne.mock.calls[0];
    expect(stored).toMatchObject({ code: "pigs-might-fly", version: "1.0.2" });
    expect(stored.phases[0].stages[0]).toMatchObject({
      code: "REVIEW",
      beforeContent: [],
      afterContent: [],
    });
    expect(result).toBeInstanceOf(Workflow);
    expect(result.code).toBe("pigs-might-fly");
    expect(result.version).toBe("1.0.2");
  });

  it("refuses an invalid definition without storing it", async () => {
    const insertOne = vi.fn().mockResolvedValue({ acknowledged: true });
    db.collection.mockReturnValue({ insertOne });

    await expect(
      saveFromDefinition({ ...workflowDefinition, phases: [] }, "1.0.2"),
    ).rejects.toThrow("it has no initial position");

    expect(insertOne).not.toHaveBeenCalled();
  });
});

describe("findAllCodes", () => {
  it("returns deduplicated workflow codes", async () => {
    const documents = [
      { code: "WORKFLOW_A" },
      { code: "WORKFLOW_B" },
      { code: "WORKFLOW_A" },
    ];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue(documents),
    });

    db.collection.mockReturnValue({ find });

    const result = await findAllCodes();

    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith({}, { projection: { _id: 0, code: 1 } });
    expect(result).toEqual(["WORKFLOW_A", "WORKFLOW_B"]);
  });

  it("passes role filter to mongodb", async () => {
    const documents = [{ code: "WORKFLOW_A" }];

    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue(documents),
    });

    db.collection.mockReturnValue({ find });

    const query = createRoleFilter(["ROLE_1", "ROLE_3"]);
    const result = await findAllCodes(query);

    expect(find).toHaveBeenCalledWith(
      { ...query },
      { projection: { _id: 0, code: 1 } },
    );
    expect(result).toEqual(["WORKFLOW_A"]);
  });

  it("returns empty array when no workflows match", async () => {
    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    });

    db.collection.mockReturnValue({ find });

    const result = await findAllCodes({ codes: ["NON_EXISTENT"] });

    expect(find).toHaveBeenCalledWith(
      { code: { $in: ["NON_EXISTENT"] } },
      { projection: { _id: 0, code: 1 } },
    );
    expect(result).toEqual([]);
  });
});

describe("findStoredWorkflowRow", () => {
  const key = { code: "woodland", version: "1.2.0" };

  it("reads a stored workflow through its pipeline", async () => {
    const doc = { code: "woodland", storedBytes: 9 };
    const aggregate = vi
      .fn()
      .mockReturnValue({ toArray: vi.fn().mockResolvedValue([doc]) });
    db.collection.mockReturnValue({ aggregate });

    expect(await findStoredWorkflowRow(key, "document")).toBe(doc);
    expect(aggregate).toHaveBeenCalledWith(
      storedWorkflowPipeline(key, "document"),
      { maxTimeMS: expect.any(Number) },
    );
  });

  it("answers null for a workflow that is not stored", async () => {
    db.collection.mockReturnValue({
      aggregate: () => ({ toArray: vi.fn().mockResolvedValue([]) }),
    });

    expect(await findStoredWorkflowRow(key)).toBeNull();
  });
});

describe("findStoredVersions", () => {
  it("answers those of the versions whose workflow is stored under the code", async () => {
    const find = vi.fn().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([{ version: "1.2.0" }]),
    });
    db.collection.mockReturnValue({ find });

    const stored = await findStoredVersions("woodland", ["2.0.0", "1.2.0"]);

    expect(stored).toEqual(new Set(["1.2.0"]));
    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(find).toHaveBeenCalledWith(
      { code: "woodland", version: { $in: ["2.0.0", "1.2.0"] } },
      { projection: { _id: 0, version: 1 }, maxTimeMS: expect.any(Number) },
    );
  });
});

describe("findWorkflowNames", () => {
  it("reads only the names of one version", async () => {
    const doc = { phases: [] };
    const findOne = vi.fn().mockResolvedValue(doc);
    db.collection.mockReturnValue({ findOne });

    expect(
      await findWorkflowNames({ code: "woodland", version: "1.2.0" }),
    ).toBe(doc);
    expect(db.collection).toHaveBeenCalledWith("workflows");
    expect(findOne).toHaveBeenCalledWith(
      { code: "woodland", version: "1.2.0" },
      { projection: WORKFLOW_NAMES_PROJECTION, maxTimeMS: expect.any(Number) },
    );
  });
});
