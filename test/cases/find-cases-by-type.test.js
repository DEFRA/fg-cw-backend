import { MongoClient } from "mongodb";
import { env } from "node:process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { caseData1, caseData2 } from "../fixtures/case.js";
import {
  changeUserAppRoles,
  createAdminUser,
  createUser,
} from "../helpers/users.js";
import { createWorkflow } from "../helpers/workflows.js";
import { wreck } from "../helpers/wreck.js";

let client;
let cases;
let caseSeries;
let admin;

beforeAll(async () => {
  client = await MongoClient.connect(env.MONGO_URI);
  cases = client.db().collection("cases");
  caseSeries = client.db().collection("case_series");
});

afterAll(async () => {
  await client.close(true);
});

describe("GET /types/{caseType}/cases", () => {
  beforeEach(async () => {
    admin = await createAdminUser();
  });

  it("returns only cases for the requested case type", async () => {
    await createWorkflow({ code: "WF-A" });
    await createWorkflow({ code: "WF-B" });

    const now = new Date().toISOString();

    await cases.insertMany([
      {
        ...caseData1,
        caseRef: "CASE-A-1",
        workflowCode: "WF-A",
        createdAt: new Date(caseData1.createdAt),
      },
      {
        ...caseData2,
        caseRef: "CASE-B-1",
        workflowCode: "WF-B",
        createdAt: new Date(caseData2.createdAt),
      },
    ]);

    await caseSeries.insertMany([
      {
        caseRefs: ["CASE-A-1"],
        workflowCode: "WF-A",
        latestCaseRef: "CASE-A-1",
        latestCaseId: "case-a-1",
        createdAt: now,
        updatedAt: now,
      },
      {
        caseRefs: ["CASE-B-1"],
        workflowCode: "WF-B",
        latestCaseRef: "CASE-B-1",
        latestCaseId: "case-b-1",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const response = await wreck.get("/types/WF-A/cases");

    expect(response.res.statusCode).toBe(200);
    expect(response.payload.data.cases).toHaveLength(1);
    expect(response.payload.data.cases[0].caseRef).toBe("CASE-A-1");
    expect(response.payload.data.cases[0].workflowCode).toBe("WF-A");
    expect(response.payload.data.pagination.totalCount).toBe(1);
  });

  it("returns 404 when the case type does not exist", async () => {
    await expect(wreck.get("/types/DOES-NOT-EXIST/cases")).rejects.toThrow(
      "Response Error: 404 Not Found",
    );
  });

  it("returns 403 when the user lacks roles for the case type", async () => {
    await createWorkflow({
      code: "WF-RESTRICTED",
      requiredRoles: {
        allOf: ["ROLE_USER_DOES_NOT_HAVE"],
        anyOf: [],
      },
    });

    await changeUserAppRoles(admin, {});

    await expect(wreck.get("/types/WF-RESTRICTED/cases")).rejects.toThrow(
      "Response Error: 403 Forbidden",
    );
  });

  it("returns empty list when case type exists but has no cases", async () => {
    await createWorkflow({ code: "WF-EMPTY" });

    const response = await wreck.get("/types/WF-EMPTY/cases");

    expect(response.res.statusCode).toBe(200);
    expect(response.payload.data.cases).toHaveLength(0);
    expect(response.payload.data.pagination.totalCount).toBe(0);
  });

  describe("filtered by assignedUserId", () => {
    const seedCase = (caseRef, workflowCode, assignedUserId, minute) => ({
      ...caseData1,
      caseRef,
      workflowCode,
      assignedUserId,
      createdAt: new Date(Date.UTC(2025, 0, 1, 0, minute)),
    });

    let otherUser;

    beforeEach(async () => {
      otherUser = await createUser({
        idpId: "22222222-3333-4444-5555-666666666666",
        name: "Other Caseworker",
        email: "other.caseworker@example.com",
      });

      await createWorkflow({ code: "WF-A" });
      await createWorkflow({ code: "WF-B" });
    });

    it("returns only that user's cases for the requested case type", async () => {
      await cases.insertMany([
        seedCase("MINE-A-1", "WF-A", admin.id, 1),
        seedCase("MINE-A-2", "WF-A", admin.id, 2),
        seedCase("MINE-B", "WF-B", admin.id, 3),
        seedCase("OTHER-USERS-A", "WF-A", otherUser.id, 4),
        seedCase("UNASSIGNED-A", "WF-A", null, 5),
      ]);

      const now = new Date().toISOString();

      await caseSeries.insertMany(
        ["MINE-A-1", "MINE-A-2"].map((caseRef) => ({
          caseRefs: [caseRef],
          workflowCode: "WF-A",
          latestCaseRef: caseRef,
          latestCaseId: caseRef.toLowerCase(),
          createdAt: now,
          updatedAt: now,
        })),
      );

      const response = await wreck.get(
        `/types/WF-A/cases?assignedUserId=${admin.id}`,
      );

      expect(response.res.statusCode).toBe(200);
      expect(
        response.payload.data.cases.map(
          ({ caseRef, assignedUser, currentStatus }) => ({
            caseRef,
            assignedUser,
            degraded: currentStatus === "Unknown",
          }),
        ),
      ).toEqual([
        {
          caseRef: "MINE-A-2",
          assignedUser: { id: admin.id, name: admin.name },
          degraded: false,
        },
        {
          caseRef: "MINE-A-1",
          assignedUser: { id: admin.id, name: admin.name },
          degraded: false,
        },
      ]);
      expect(response.payload.data.pagination.totalCount).toBe(2);
    });

    it("returns an empty list when the user has no cases of that type", async () => {
      await cases.insertMany([
        seedCase("MINE-B", "WF-B", admin.id, 1),
        seedCase("OTHER-USERS-A", "WF-A", otherUser.id, 2),
      ]);

      const response = await wreck.get(
        `/types/WF-A/cases?assignedUserId=${admin.id}`,
      );

      expect(response.res.statusCode).toBe(200);
      expect(response.payload.data.cases).toEqual([]);
      expect(response.payload.data.pagination.totalCount).toBe(0);
    });

    it("rejects a malformed assignedUserId", async () => {
      await expect(
        wreck.get("/types/WF-A/cases?assignedUserId=not-an-id"),
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    });
  });
});
