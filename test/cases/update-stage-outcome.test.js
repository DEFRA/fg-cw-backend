import { MongoClient } from "mongodb";
import { env } from "node:process";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { WorkflowComms } from "../../src/cases/models/workflow-comms.js";
import { IdpRoles } from "../../src/users/models/idp-roles.js";
import {
  redriveOutboxEvent,
  seedCaseReaderToken,
} from "../helpers/actuators.js";
import {
  completeTask,
  createCase,
  findCaseById,
  updateTaskValue,
} from "../helpers/cases.js";
import { purgeQueues, receiveMessages } from "../helpers/sqs.js";
import {
  changeUserIdpRoles,
  createAdminUser,
  removeUserAppRoles,
} from "../helpers/users.js";
import { createWorkflow } from "../helpers/workflows.js";
import { wreck } from "../helpers/wreck.js";

const completeMandatoryInputTask = (caseId) =>
  updateTaskValue({
    caseId,
    taskGroupCode: "REFERENCE_CAPTURE_TASKS",
    taskCode: "CAPTURE_TEXT",
    value: "SF123456",
  });

const TEMPLATE_ID = "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f";

// The approve action sends an email to the business, named so the timeline,
// the 422 message and the Notification can be checked.
const withAgreementEmail = (workflow) => {
  workflow.comms = [
    new WorkflowComms({
      code: "AGREEMENT_OFFERED",
      name: "Agreement offer email",
      notifyTemplateId: TEMPLATE_ID,
      recipient: "sbi",
      crn: "$.payload.identifiers.crn",
      sbi: "$.payload.identifiers.sbi",
      personalisation: {
        personName: "",
        caseReference: "$.caseRef",
        grantType: "Frps Private Beta",
      },
    }),
  ];

  const [approve] = workflow.phases[0].stages[0].statuses[0].transitions;
  approve.sendComms = ["AGREEMENT_OFFERED"];
};

const bodyOf = (error) => {
  const payload = error.data?.payload;

  return Buffer.isBuffer(payload) ? JSON.parse(payload.toString()) : payload;
};

describe("PATCH /cases/{caseId}/stage/outcome", () => {
  let cases;
  let outbox;
  let client;
  let user;

  beforeAll(async () => {
    client = new MongoClient(env.MONGO_URI);
    await client.connect();
    cases = client.db().collection("cases");
    outbox = client.db().collection("outbox");
  });

  afterAll(async () => {
    await client.close(true);
  });

  beforeEach(async () => {
    user = await createAdminUser();
    await createWorkflow();

    await changeUserIdpRoles(user, [IdpRoles.ReadWrite]);
  });

  it("updates stage outcome and transitions to next stage", async () => {
    const kase = await createCase(cases);

    await completeTask({
      caseId: kase._id,
      taskGroupCode: "APPLICATION_RECEIPT_TASKS",
      taskCode: "SIMPLE_REVIEW",
    });

    await completeMandatoryInputTask(kase._id);

    const actionCode = "APPROVE";

    const response = await wreck.patch(`/cases/${kase._id}/stage/outcome`, {
      payload: {
        actionCode,
        comment: null,
      },
    });

    expect(response.res.statusCode).toBe(204);

    const updatedCase = await findCaseById(kase._id);
    expect(updatedCase.position.phaseCode).toBe("DEFAULT");
    expect(updatedCase.position.stageCode).toBe("CONTRACT");
    expect(updatedCase.position.statusCode).toBe("AWAITING_AGREEMENT");

    const timelineEntry = updatedCase.timeline[0];
    expect(timelineEntry.eventType).toBe("STAGE_COMPLETED");
    expect(timelineEntry.description).toBe("Stage completed");
    expect(timelineEntry.recordedContext).toEqual({
      stageName: "Application Receipt",
      actionName: "Approve",
    });
    expect(timelineEntry.comment).toBeNull();
    expect(timelineEntry.createdBy).toBe(user.id);
    expect(timelineEntry.createdAt).toEqual(expect.any(String));
    expect(timelineEntry.data).toEqual({
      phaseCode: "DEFAULT",
      stageCode: "APPLICATION_RECEIPT",
      statusCode: "AWAITING_REVIEW",
      actionCode: "APPROVE",
    });

    await vi.waitFor(
      async () => {
        const caseStatusUpdatedEvents = await receiveMessages(
          env.GAS__SQS__UPDATE_STATUS,
        );

        expect(caseStatusUpdatedEvents).toEqual([
          {
            id: expect.any(String),
            traceparent: expect.any(String),
            type: "cloud.defra.local.fg-cw-backend.case.status.updated",
            datacontenttype: "application/json",
            source: "fg-cw-backend",
            specversion: "1.0",
            time: expect.any(String),
            messageGroupId: expect.any(String),
            data: {
              caseRef: "APPLICATION-REF-1",
              currentStatus: "DEFAULT:CONTRACT:AWAITING_AGREEMENT",
              previousStatus: "DEFAULT:APPLICATION_RECEIPT:AWAITING_REVIEW",
              workflowCode: "frps-private-beta",
              currentConfigVersion: "1.0.0",
            },
          },
        ]);
      },
      { timeout: 30000 },
    );
  });

  it("updates stage outcome with optional comment", async () => {
    const kase = await createCase(cases);

    await completeTask({
      caseId: kase._id,
      taskGroupCode: "APPLICATION_RECEIPT_TASKS",
      taskCode: "SIMPLE_REVIEW",
    });

    await completeMandatoryInputTask(kase._id);

    const commentText = "Application reviewed and approved";

    const response = await wreck.patch(`/cases/${kase._id}/stage/outcome`, {
      payload: {
        actionCode: "APPROVE",
        comment: commentText,
      },
    });

    expect(response.res.statusCode).toBe(204);

    const updatedCase = await findCaseById(kase._id);

    expect(updatedCase.timeline[0].comment.text).toBe(commentText);
  });

  describe("input task completion gating", () => {
    const approve = (caseId) =>
      wreck.patch(`/cases/${caseId}/stage/outcome`, {
        payload: { actionCode: "APPROVE", comment: null },
      });

    it("blocks the transition until the mandatory input task has a value", async () => {
      const kase = await createCase(cases);

      await completeTask({
        caseId: kase._id,
        taskGroupCode: "APPLICATION_RECEIPT_TASKS",
        taskCode: "SIMPLE_REVIEW",
      });

      await expect(approve(kase._id)).rejects.toThrow(
        "Response Error: 412 Precondition Failed",
      );

      expect((await findCaseById(kase._id)).position.stageCode).toBe(
        "APPLICATION_RECEIPT",
      );

      await completeMandatoryInputTask(kase._id);

      const response = await approve(kase._id);

      expect(response.res.statusCode).toBe(204);
      expect((await findCaseById(kase._id)).position.stageCode).toBe(
        "CONTRACT",
      );
    });

    it("still blocks when the mandatory input value is cleared again", async () => {
      const kase = await createCase(cases);

      await completeTask({
        caseId: kase._id,
        taskGroupCode: "APPLICATION_RECEIPT_TASKS",
        taskCode: "SIMPLE_REVIEW",
      });
      await completeMandatoryInputTask(kase._id);

      await updateTaskValue({
        caseId: kase._id,
        taskGroupCode: "REFERENCE_CAPTURE_TASKS",
        taskCode: "CAPTURE_TEXT",
        value: null,
      });

      await expect(approve(kase._id)).rejects.toThrow(
        "Response Error: 412 Precondition Failed",
      );
    });

    it("does not block on empty non-mandatory input tasks", async () => {
      const kase = await createCase(cases);

      await completeTask({
        caseId: kase._id,
        taskGroupCode: "APPLICATION_RECEIPT_TASKS",
        taskCode: "SIMPLE_REVIEW",
      });
      await completeMandatoryInputTask(kase._id);

      const response = await approve(kase._id);

      expect(response.res.statusCode).toBe(204);
    });
  });

  it("returns 404 when case does not exist", async () => {
    const nonExistentCaseId = "507f1f77bcf86cd799439011";

    await expect(
      wreck.patch(`/cases/${nonExistentCaseId}/stage/outcome`, {
        payload: {
          actionCode: "APPROVE",
          comment: null,
        },
      }),
    ).rejects.toThrow("Response Error: 404 Not Found");
  });

  it("returns 400 for invalid case id format", async () => {
    const invalidCaseId = "invalid-case-id";

    await expect(
      wreck.patch(`/cases/${invalidCaseId}/stage/outcome`, {
        payload: {
          actionCode: "APPROVE",
          comment: null,
        },
      }),
    ).rejects.toThrow("Bad Request");
  });

  it("returns 403 when user does not have access", async () => {
    const kase = await createCase(cases);

    await completeTask({
      caseId: kase._id,
      taskGroupCode: "APPLICATION_RECEIPT_TASKS",
      taskCode: "SIMPLE_REVIEW",
    });

    await removeUserAppRoles(user);

    await expect(
      wreck.patch(`/cases/${kase._id}/stage/outcome`, {
        payload: {
          actionCode: "APPROVE",
          comment: null,
        },
      }),
    ).rejects.toThrow("Response Error: 403 Forbidden");
  });

  it("returns 404 for invalid action code", async () => {
    const kase = await createCase(cases);

    await completeTask({
      caseId: kase._id,
      taskGroupCode: "APPLICATION_RECEIPT_TASKS",
      taskCode: "SIMPLE_REVIEW",
    });

    await expect(
      wreck.patch(`/cases/${kase._id}/stage/outcome`, {
        payload: {
          actionCode: "INVALID_ACTION",
          comment: null,
        },
      }),
    ).rejects.toThrow("Response Error: 404 Not Found");
  });

  it("returns 400 when action code is missing", async () => {
    const kase = await createCase(cases);

    await expect(
      wreck.patch(`/cases/${kase._id}/stage/outcome`, {
        payload: {
          comment: null,
        },
      }),
    ).rejects.toThrow("Bad Request");
  });

  it("returns 412 when updating outcome for case in non-interactive stage", async () => {
    const kase = await createCase(cases);

    await expect(
      wreck.patch(`/cases/${kase._id}/stage/outcome`, {
        payload: {
          actionCode: "APPROVE",
          comment: null,
        },
      }),
    ).rejects.toThrow("Response Error: 412 Precondition Failed");
  });

  it("writes an UPDATE_STAGE_OUTCOME audit event to the outbox with the actor's security context", async () => {
    const kase = await createCase(cases);

    await completeTask({
      caseId: kase._id,
      taskGroupCode: "APPLICATION_RECEIPT_TASKS",
      taskCode: "SIMPLE_REVIEW",
    });

    await completeMandatoryInputTask(kase._id);

    const response = await wreck.patch(`/cases/${kase._id}/stage/outcome`, {
      payload: {
        actionCode: "APPROVE",
        comment: null,
      },
    });

    expect(response.res.statusCode).toBe(204);

    const outboxEntry = await outbox.findOne({
      "event.audit.entities.action": "UPDATE_STAGE_OUTCOME",
    });

    expect(outboxEntry).toMatchObject({
      event: {
        audit: {
          entities: [
            {
              entity: "CASE",
              action: "UPDATE_STAGE_OUTCOME",
              entityid: kase.caseRef,
            },
          ],
          status: "success",
          details: {
            security: {
              actor: {
                id: expect.any(String),
                idpId: user.idpId,
                name: user.name,
                email: user.email,
                idpRoles: expect.arrayContaining([IdpRoles.ReadWrite]),
              },
            },
          },
        },
        security: { pmccode: "0706" },
      },
      target: expect.stringMatching(/^arn:aws:sns:eu-west-2:\d+:.*audit.*$/),
    });
  });

  describe("customer emails", () => {
    let notifications;

    const approve = (caseId) =>
      wreck.patch(`/cases/${caseId}/stage/outcome`, {
        payload: { actionCode: "APPROVE", comment: null },
      });

    const readyToApprove = async () => {
      const kase = await createCase(cases);

      await completeTask({
        caseId: kase._id,
        taskGroupCode: "APPLICATION_RECEIPT_TASKS",
        taskCode: "SIMPLE_REVIEW",
      });
      await completeMandatoryInputTask(kase._id);

      return kase;
    };

    const outboxRows = (eventType) => outbox.find({ eventType }).toArray();

    const receiveCommsRequests = async (count) => {
      const received = [];

      await vi.waitFor(
        async () => {
          received.push(
            ...(await receiveMessages(env.COMMS_REQUEST_TAP_QUEUE_URL)),
          );
          expect(received).toHaveLength(count);
        },
        { timeout: 30000 },
      );

      return received;
    };

    beforeAll(async () => {
      notifications = client.db().collection("notifications");
      await seedCaseReaderToken(client.db());
    });

    beforeEach(async () => {
      await client.db().collection("workflows").deleteMany({});
      await createWorkflow({}, withAgreementEmail);
    });

    it("writes the status change, the email request, the notification and the timeline entry together", async () => {
      const kase = await readyToApprove();

      const response = await approve(kase._id);

      expect(response.res.statusCode).toBe(204);

      const [statusRow] = await outboxRows("CaseStatusUpdated");
      const commsRows = await outboxRows("CommsRequest");
      expect(statusRow).toBeDefined();
      expect(commsRows).toHaveLength(1);

      const [commsRow] = commsRows;
      const { correlationId } = commsRow.event;
      expect(commsRow).toMatchObject({
        target: expect.stringMatching(/:caseworking_comms_request$/),
        segregationRef: `${kase.caseRef}-${kase.workflowCode}`,
      });

      const updatedCase = await findCaseById(kase._id);
      expect(updatedCase.position.stageCode).toBe("CONTRACT");
      expect(updatedCase.timeline).toContainEqual(
        expect.objectContaining({
          eventType: "EMAIL_REQUESTED",
          description: "Agreement offer email requested",
          data: {
            commsCode: "AGREEMENT_OFFERED",
            notificationId: correlationId,
          },
          createdBy: user.id,
        }),
      );

      expect(await notifications.find().toArray()).toEqual([
        {
          _id: correlationId,
          channel: "EMAIL",
          provider: "GRANTS_COMMS",
          status: "PENDING",
          subject: {
            type: "CASE",
            caseRef: kase.caseRef,
            workflowCode: kase.workflowCode,
          },
          trigger: {
            type: "STAGE_OUTCOME",
            actionCode: "APPROVE",
            createdBy: user.id,
          },
          template: {
            commsCode: "AGREEMENT_OFFERED",
            name: "Agreement offer email",
            templateId: TEMPLATE_ID,
          },
          recipientRef: "sbi",
          createdAt: commsRow.event.datetime,
        },
      ]);
    });

    it("publishes the request for the comms orchestrator", async () => {
      const kase = await readyToApprove();

      await approve(kase._id);

      const [notification] = await notifications.find().toArray();
      const [request] = await receiveCommsRequests(1);

      expect(request).toEqual({
        correlationId: notification._id,
        datetime: notification.createdAt,
        version: expect.any(String),
        application: "fg-cw-backend",
        eventData: {
          caseReference: kase.caseRef,
          sbi: kase.payload.identifiers.sbi,
          crn: kase.payload.identifiers.crn,
          grantType: kase.workflowCode,
          commsType: "email",
          recipient: "sbi",
          templateId: TEMPLATE_ID,
          templateData: {
            personName: "",
            caseReference: kase.caseRef,
            grantType: "Frps Private Beta",
          },
        },
      });
    });

    it("writes nothing when the email cannot be requested", async () => {
      const kase = await readyToApprove();
      await cases.updateOne(
        { _id: kase._id },
        { $unset: { "payload.identifiers.crn": "" } },
      );

      const error = await approve(kase._id).catch((e) => e);

      expect(error.message).toBe("Response Error: 422 Unprocessable Entity");
      expect(bodyOf(error).message).toBe(
        'Cannot send "Agreement offer email": "eventData.crn" is not allowed to be empty',
      );

      const unchanged = await findCaseById(kase._id);
      expect(unchanged.position.stageCode).toBe("APPLICATION_RECEIPT");
      expect(unchanged.timeline.map((event) => event.eventType)).not.toEqual(
        expect.arrayContaining(["STAGE_COMPLETED"]),
      );
      expect(unchanged.timeline.map((event) => event.eventType)).not.toEqual(
        expect.arrayContaining(["EMAIL_REQUESTED"]),
      );
      expect(await outboxRows("CaseStatusUpdated")).toEqual([]);
      expect(await outboxRows("CommsRequest")).toEqual([]);
      expect(await notifications.countDocuments()).toBe(0);
    });

    it("writes nothing when the case lacks a value the email needs", async () => {
      await client.db().collection("workflows").deleteMany({});
      await createWorkflow({}, (workflow) => {
        withAgreementEmail(workflow);
        const [email] = workflow.comms;
        workflow.comms = [
          new WorkflowComms({
            ...email,
            personalisation: {
              ...email.personalisation,
              businessName: "$.payload.answers.applicant.business.name",
            },
          }),
        ];
      });
      const kase = await readyToApprove();

      const error = await approve(kase._id).catch((e) => e);

      expect(error.message).toBe("Response Error: 422 Unprocessable Entity");
      expect(bodyOf(error).message).toBe(
        'Cannot send "Agreement offer email": "templateData.businessName" could not be found on the case',
      );
      expect((await findCaseById(kase._id)).position.stageCode).toBe(
        "APPLICATION_RECEIPT",
      );
      expect(await outboxRows("CaseStatusUpdated")).toEqual([]);
      expect(await outboxRows("CommsRequest")).toEqual([]);
      expect(await notifications.countDocuments()).toBe(0);
    });

    it("republishes the same request, with the same correlation id, when redriven", async () => {
      const kase = await readyToApprove();
      await approve(kase._id);

      const [notification] = await notifications.find().toArray();
      const [first] = await receiveCommsRequests(1);
      await purgeQueues([env.COMMS_REQUEST_TAP_QUEUE_URL]);

      // Stands in for a publish that failed until it ran out of retries.
      const [commsRow] = await outboxRows("CommsRequest");
      await outbox.updateOne(
        { _id: commsRow._id },
        {
          $set: {
            status: "DEAD_LETTER",
            claimedBy: null,
            claimExpiresAt: null,
          },
        },
      );

      const response = await redriveOutboxEvent(commsRow._id.toHexString());
      expect(response.res.statusCode).toBe(204);

      const [again] = await receiveCommsRequests(1);

      expect(again).toEqual(first);
      expect(again.correlationId).toBe(notification._id);
    });
  });
});
