import Boom from "@hapi/boom";
import { describe, expect, it, vi } from "vitest";
import { config } from "../../common/config.js";
import { withTransaction } from "../../common/with-transaction.js";
import { User } from "../../users/models/user.js";
import { Case } from "../models/case.js";
import { Position } from "../models/position.js";
import { WorkflowComms } from "../models/workflow-comms.js";
import { Workflow } from "../models/workflow.js";
import { findById, update } from "../repositories/case.repository.js";
import { insertMany as insertNotifications } from "../repositories/notification.repository.js";
import { insertMany } from "../repositories/outbox.repository.js";
import { ensureCasePosition } from "./ensure-case-position.use-case.js";
import { resolveWorkflowForCase } from "./resolve-current-workflow.use-case.js";
import { updateStageOutcomeUseCase } from "./update-stage-outcome.use-case.js";

vi.mock("../repositories/case.repository.js");
vi.mock("../repositories/outbox.repository.js");
vi.mock("../repositories/notification.repository.js");
vi.mock("../../common/with-transaction.js");
vi.mock("./ensure-case-position.use-case.js");
vi.mock("./resolve-current-workflow.use-case.js");

describe("updateStageOutcomeUseCase", () => {
  it("allows a stage action with the stage role even without the case role", async () => {
    const session = {};
    withTransaction.mockImplementation(async (cb) => cb(session));
    const kase = Case.createMock();
    const workflow = Workflow.createMock();
    workflow.requiredRoles = { allOf: ["ROLE_OTHER"], anyOf: [] };
    workflow.phases[0].stages[0].requiredRoles = {
      allOf: ["ROLE_1"],
      anyOf: [],
    };
    workflow.validateStageActionComment = vi.fn();
    workflow.getTransition = vi.fn().mockReturnValue({
      targetPosition: new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_2",
        statusCode: "STATUS_1",
      }),
    });
    kase.updateStageOutcome = vi.fn();
    findById.mockResolvedValue(kase);
    resolveWorkflowForCase.mockResolvedValue({
      workflow,
      resolvedVersion: null,
    });
    await updateStageOutcomeUseCase({
      caseId: kase._id,
      actionCode: "APPROVE",
      user: User.createMock(),
    });
    expect(kase.updateStageOutcome).toHaveBeenCalled();
  });
  it("rejects a stage action when the user lacks the applicable stage role", async () => {
    const session = {};
    withTransaction.mockImplementation(async (cb) => cb(session));
    const kase = Case.createMock();
    const workflow = Workflow.createMock();
    workflow.phases[0].stages[0].requiredRoles = {
      allOf: ["ROLE_RESTRICTED"],
      anyOf: [],
    };
    findById.mockResolvedValue(kase);
    resolveWorkflowForCase.mockResolvedValue({
      workflow,
      resolvedVersion: null,
    });
    const user = User.createMock();

    await expect(
      updateStageOutcomeUseCase({
        caseId: kase._id,
        actionCode: "APPROVE",
        user,
      }),
    ).rejects.toThrow("does not have required roles");
  });

  describe("successful stage outcome update", () => {
    it("updates stage outcome with comment", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();
      const targetPosition = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_2",
        statusCode: "STATUS_1",
      });

      mockCase.currentStage = "STAGE_1";
      mockCase.caseRef = "CASE-123";

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Application approved with conditions",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi.fn().mockReturnValue({ targetPosition });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);

      expect(findById).toHaveBeenCalledWith(mockCase._id, session);
      expect(resolveWorkflowForCase).toHaveBeenCalledWith(
        expect.objectContaining({ workflowCode: mockCase.workflowCode }),
      );
      expect(mockWorkflow.validateStageActionComment).toHaveBeenCalledWith({
        actionCode: "APPROVE",
        position: mockCase.position,
        comment: "Application approved with conditions",
      });
      expect(ensureCasePosition).toHaveBeenCalledWith(
        mockCase,
        mockWorkflow,
        targetPosition,
      );
      expect(mockCase.updateStageOutcome).toHaveBeenCalledWith({
        workflow: mockWorkflow,
        actionCode: "APPROVE",
        comment: "Application approved with conditions",
        createdBy: mockUser.id,
      });
      expect(update).toHaveBeenCalledWith(mockCase, session);
    });

    it("updates stage outcome without comment", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      mockCase.currentStage = "STAGE_2";
      mockCase.caseRef = "CASE-456";

      const command = {
        caseId: mockCase._id,
        actionCode: "REJECT",
        comment: null,
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);

      expect(mockWorkflow.validateStageActionComment).toHaveBeenCalledWith({
        actionCode: "REJECT",
        position: mockCase.position,
        comment: null,
      });
      expect(mockCase.updateStageOutcome).toHaveBeenCalledWith({
        workflow: mockWorkflow,
        actionCode: "REJECT",
        comment: null,
        createdBy: mockUser.id,
      });
    });

    it("handles stage progression correctly", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const previousStage = "STAGE_1";
      const newStage = "STAGE_2";

      mockCase.currentStage = previousStage;
      mockCase.caseRef = "CASE-789";

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Moving to next stage",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn(() => {
        mockCase.currentStage = newStage;
      });
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);
      expect(insertMany).toHaveBeenCalled();
    });

    it("stamps the status event with the ordering key it stores", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock({ caseRef: "ABC-123" });
      const mockWorkflow = Workflow.createMock();

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase({
        caseId: mockCase._id,
        actionCode: "APPROVE",
        user: User.createMock(),
      });

      const [[outbox]] = insertMany.mock.calls[0];

      expect(outbox).toMatchObject({
        segregationRef: `ABC-123-${mockCase.workflowCode}`,
        eventType: "CaseStatusUpdated",
      });
      expect(outbox.refs).toContain("ref:abc-123");
    });

    it("uses authenticated user in stage outcome", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Test comment",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);

      expect(mockCase.updateStageOutcome).toHaveBeenCalledWith({
        workflow: mockWorkflow,
        actionCode: "APPROVE",
        comment: "Test comment",
        createdBy: mockUser.id,
      });
    });
  });

  describe("comms", () => {
    const nextPosition = new Position({
      phaseCode: "PHASE_1",
      stageCode: "STAGE_2",
      statusCode: "STATUS_1",
    });

    const setUp = ({ identifiers, targetPosition = nextPosition } = {}) => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const kase = Case.createMock({
        caseRef: "ABC-123",
        payload: {
          identifiers: identifiers ?? { crn: "1100000001", sbi: "900000001" },
        },
      });
      const workflow = Workflow.createMock();
      workflow.comms = [
        new WorkflowComms({
          code: "AGREEMENT_OFFERED",
          name: "Agreement offer email",
          notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
          recipient: "both",
          crn: "$.payload.identifiers.crn",
          sbi: "$.payload.identifiers.sbi",
        }),
      ];
      workflow.validateStageActionComment = vi.fn();
      workflow.getTransition = vi.fn().mockReturnValue({
        targetPosition: targetPosition ?? kase.position,
        sendComms: ["AGREEMENT_OFFERED"],
      });
      kase.updateStageOutcome = vi.fn();
      findById.mockResolvedValue(kase);
      update.mockResolvedValue(kase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow,
        resolvedVersion: null,
      });

      return { session, kase };
    };

    // withAudit writes its own row to the outbox, so look for the case's.
    const caseInserts = () =>
      insertMany.mock.calls.filter(([rows]) =>
        rows.some((row) => row.eventType !== "Audit"),
      );

    const run = (kase) =>
      updateStageOutcomeUseCase({
        caseId: kase._id,
        actionCode: "APPROVE",
        user: User.createMock(),
      });

    it("writes the comms requests in the same insert as the status event", async () => {
      const { session, kase } = setUp();

      await run(kase);

      expect(caseInserts()).toHaveLength(1);
      const [[rows, usedSession]] = caseInserts();
      expect(usedSession).toBe(session);
      expect(rows.map((row) => row.eventType)).toEqual([
        "CaseStatusUpdated",
        "CommsRequest",
      ]);
      expect(rows[1]).toMatchObject({
        target: config.get("aws.sns.commsRequestTopicArn"),
        segregationRef: `ABC-123-${kase.workflowCode}`,
      });
      expect(rows[1].event.eventData).toMatchObject({
        caseReference: "ABC-123",
        crn: "1100000001",
        sbi: "900000001",
        templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
        templateData: {},
      });
    });

    it("records a pending notification and a timeline entry for each email", async () => {
      const { session, kase } = setUp();

      await run(kase);

      const [[rows]] = caseInserts();
      const { correlationId } = rows[1].event;
      const [[notifications, usedSession]] = insertNotifications.mock.calls;

      expect(usedSession).toBe(session);
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({
        _id: correlationId,
        channel: "EMAIL",
        provider: "GRANTS_COMMS",
        status: "PENDING",
        subject: {
          type: "CASE",
          caseRef: "ABC-123",
          workflowCode: kase.workflowCode,
        },
        trigger: { type: "STAGE_OUTCOME", actionCode: "APPROVE" },
        template: {
          commsCode: "AGREEMENT_OFFERED",
          name: "Agreement offer email",
          templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
        },
        recipientRef: "both",
      });
      expect(JSON.stringify(notifications[0])).not.toMatch(
        /1100000001|900000001/,
      );

      expect(update).toHaveBeenCalledWith(kase, session);
      expect(kase.timeline[0]).toMatchObject({
        eventType: "EMAIL_REQUESTED",
        description: "Agreement offer email requested",
        data: { commsCode: "AGREEMENT_OFFERED", notificationId: correlationId },
      });
    });

    it("sends no comms for a transition back to the same status", async () => {
      const { kase } = setUp({ targetPosition: null });

      await run(kase);

      const [[rows]] = caseInserts();
      expect(rows.map((row) => row.eventType)).toEqual(["CaseStatusUpdated"]);
      expect(insertNotifications.mock.calls[0][0]).toEqual([]);
      expect(
        kase.timeline.some((event) => event.eventType === "EMAIL_REQUESTED"),
      ).toBe(false);
    });

    it("writes nothing when a comms request cannot be built", async () => {
      const { kase } = setUp({ identifiers: { sbi: "900000001" } });

      await expect(run(kase)).rejects.toMatchObject({
        message:
          'Cannot send "Agreement offer email": "eventData.crn" is not allowed to be empty',
        output: { statusCode: 422 },
      });

      expect(update).not.toHaveBeenCalled();
      expect(caseInserts()).toEqual([]);
      expect(insertNotifications).not.toHaveBeenCalled();
    });
  });

  describe("error handling", () => {
    it("throws NotFound error when case is not found", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const command = {
        caseId: "non-existent-case-id",
        actionCode: "APPROVE",
        comment: "Test comment",
        user: User.createMock(),
      };

      findById.mockResolvedValue(null);

      await expect(updateStageOutcomeUseCase(command)).rejects.toThrow(
        Boom.notFound('Case with id "non-existent-case-id" not found'),
      );

      expect(findById).toHaveBeenCalledWith("non-existent-case-id", session);
      expect(resolveWorkflowForCase).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it("throws error when workflow validation fails", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "",
        user: mockUser,
      };

      const validationError = Boom.badRequest(
        "Comment is required for this action",
      );

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn(() => {
        throw validationError;
      });

      await expect(updateStageOutcomeUseCase(command)).rejects.toThrow(
        validationError,
      );

      expect(mockWorkflow.validateStageActionComment).toHaveBeenCalledWith({
        actionCode: "APPROVE",
        position: mockCase.position,
        comment: "",
      });
      expect(update).not.toHaveBeenCalled();
    });

    it("throws error when case update fails", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Test comment",
        user: mockUser,
      };

      const updateError = new Error("Database update failed");

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockRejectedValue(updateError);

      await expect(() => updateStageOutcomeUseCase(command)).rejects.toThrow(
        updateError,
      );

      expect(update).toHaveBeenCalledWith(mockCase, session);
    });

    it("throws error when publishing fails", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      insertMany.mockRejectedValue(false);
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Test comment",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await expect(() => updateStageOutcomeUseCase(command)).rejects.toThrow();
    });

    it("throws error when updateStageOutcome on case fails", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Test comment",
        user: mockUser,
      };

      const caseError = Boom.badRequest("Cannot progress from this stage");

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn(() => {
        throw caseError;
      });

      await expect(updateStageOutcomeUseCase(command)).rejects.toThrow(
        caseError,
      );

      expect(mockCase.updateStageOutcome).toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe("workflow integration", () => {
    it("validates stage action comment with correct parameters", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      mockCase.currentStage = "SPECIFIC_STAGE_CODE";

      const command = {
        caseId: mockCase._id,
        actionCode: "specific-action",
        comment: "specific comment text",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);

      expect(mockWorkflow.validateStageActionComment).toHaveBeenCalledWith({
        actionCode: "specific-action",
        position: new Position({
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          statusCode: "STATUS_1",
        }),
        comment: "specific comment text",
      });
    });

    it("finds workflow by case workflow code", async () => {
      const session = {};
      withTransaction.mockImplementation(async (cb) => cb(session));
      const mockCase = Case.createMock();
      const mockWorkflow = Workflow.createMock();
      const mockUser = User.createMock();

      mockCase.workflowCode = "specific-workflow-code";

      const command = {
        caseId: mockCase._id,
        actionCode: "APPROVE",
        comment: "Test comment",
        user: mockUser,
      };

      findById.mockResolvedValue(mockCase);
      resolveWorkflowForCase.mockResolvedValue({
        workflow: mockWorkflow,
        resolvedVersion: null,
      });
      mockWorkflow.validateStageActionComment = vi.fn();
      mockWorkflow.getTransition = vi
        .fn()
        .mockReturnValue({ targetPosition: mockCase.position });
      mockCase.updateStageOutcome = vi.fn();
      update.mockResolvedValue(mockCase);

      await updateStageOutcomeUseCase(command);

      expect(resolveWorkflowForCase).toHaveBeenCalledWith(
        expect.objectContaining({ workflowCode: "specific-workflow-code" }),
      );
    });
  });
});
