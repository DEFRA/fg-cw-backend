import { describe, expect, it } from "vitest";
import { Position } from "./position.js";
import { WorkflowActionComment } from "./workflow-action-comment.js";
import { WorkflowAction } from "./workflow-action.js";
import { WorkflowPhase } from "./workflow-phase.js";
import { WorkflowStageStatus } from "./workflow-stage-status.js";
import { WorkflowStage } from "./workflow-stage.js";
import { WorkflowTaskGroup } from "./workflow-task-group.js";
import { WorkflowTaskValueOption } from "./workflow-task-value-option.js";
import { WorkflowTask } from "./workflow-task.js";
import { WorkflowTransition } from "./workflow-transition.js";
import { Workflow } from "./workflow.js";

describe("Workflow", () => {
  const createMockWorkflow = () => {
    return new Workflow({
      _id: "workflow-id",
      code: "test-workflow",
      phases: [
        new WorkflowPhase({
          code: "PHASE_1",
          stages: [
            new WorkflowStage({
              code: "STAGE_1",
              name: "Initial Review",
              taskGroups: [
                new WorkflowTaskGroup({
                  code: "TASK_GROUP_1",
                  name: "Task Group 1",
                  description: "Task group description",
                  tasks: [
                    new WorkflowTask({
                      code: "TASK_1",
                      name: "Review application",
                      mandatory: true,
                      description: "Review the application",
                      valueOptions: [
                        new WorkflowTaskValueOption({
                          code: "COMPLETE",
                          name: "Complete",
                          theme: "SUCCESS",
                          completes: true,
                        }),
                      ],
                    }),
                  ],
                }),
              ],
              statuses: [
                new WorkflowStageStatus({
                  code: "IN_PROGRESS",
                  name: "In Progress",
                  theme: "INFO",
                  transitions: [
                    new WorkflowTransition({
                      targetPosition: Position.from("PHASE_1:STAGE_1:APPROVED"),
                      checkTasks: true,
                      sendComms: ["DRAFT_AGREEMENT_READY"],
                      action: new WorkflowAction({
                        code: "approve",
                        name: "Approve",
                        comment: new WorkflowActionComment({
                          label: "Approval reason",
                          helpText: "Help text",
                          mandatory: false,
                        }),
                      }),
                    }),
                    new WorkflowTransition({
                      targetPosition: Position.from("PHASE_1:STAGE_1:REJECTED"),
                      checkTasks: true,
                      action: new WorkflowAction({
                        code: "reject",
                        name: "Reject",
                        comment: new WorkflowActionComment({
                          label: "Rejection reason",
                          helpText: "Help reject text",
                          mandatory: true,
                        }),
                      }),
                    }),
                    new WorkflowTransition({
                      targetPosition: Position.from("PHASE_1:STAGE_1:ON_HOLD"),
                      checkTasks: true,
                      action: new WorkflowAction({
                        code: "on-hold",
                        name: "Put on hold",
                        comment: new WorkflowActionComment({
                          label: "Note (optional)",
                          helpText: "Help optional text",
                          mandatory: false,
                        }),
                      }),
                    }),
                    new WorkflowTransition({
                      targetPosition: Position.from(
                        "PHASE_1:STAGE_1:WITHDRAW_REQUESTED",
                      ),
                      checkTasks: false,
                      action: new WorkflowAction({
                        code: "withdraw-requested",
                        name: "withdraw",
                        comment: new WorkflowActionComment({
                          label: "Note (optional)",
                          helpText: "Help optional text",
                          mandatory: false,
                        }),
                      }),
                    }),
                    new WorkflowTransition({
                      targetPosition: Position.from(
                        "PHASE_1:STAGE_1:COMPLETED",
                      ),
                      checkTasks: true,
                      action: new WorkflowAction({
                        code: "no-comment-action",
                        name: "Action without comment",
                      }),
                    }),
                  ],
                }),
              ],
            }),
            new WorkflowStage({
              code: "STAGE_2",
              name: "Final Decision",
              taskGroups: [],
              statuses: [
                new WorkflowStageStatus({
                  code: "IN_PROGRESS",
                  name: "In Progress",
                  theme: "INFO",
                  transitions: [
                    new WorkflowTransition({
                      targetPosition: Position.from("PHASE_1:STAGE_2:APPROVED"),
                      checkTasks: true,
                      action: new WorkflowAction({
                        code: "final-approve",
                        name: "Final Approval",
                      }),
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
      externalActions: [
        {
          code: "RECALCULATE_RULES",
          name: "Run calculations again",
          description: "Rerun the business rules validation",
          endpoint: "landGrantsRulesRerun",
          display: true,
          target: {
            position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
            targetNode: "landGrantsRulesRun",
            dataType: "ARRAY",
            place: "append",
          },
        },
      ],
    });
  };

  describe("isFor", () => {
    it.each([
      ["its own code", "frps-private-beta", true],
      ["another code", "farm-payments", false],
    ])("answers %s", (_, code, expected) => {
      expect(
        Workflow.createMock({ code: "frps-private-beta" }).isFor(code),
      ).toBe(expected);
    });
  });

  describe("getSchemeName", () => {
    it("returns schemeName when it is defined", () => {
      const workflow = Workflow.createMock({
        code: "grasslands",
        schemeName: "Grassland Private Beta",
      });

      expect(workflow.getSchemeName()).toBe("Grassland Private Beta");
    });

    it("falls back to the workflow code when schemeName is not defined", () => {
      const workflow = Workflow.createMock({ code: "grasslands" });

      expect(workflow.getSchemeName()).toBe("grasslands");
    });
  });

  describe("canClose", () => {
    it("returns false when closes equals false", () => {
      const workflow = Workflow.createMock({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
      });
      workflow.phases[0].stages[0].statuses[0].closes = false;
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "STATUS_1",
      });
      expect(workflow.canClose(position)).toBeFalsy();
    });

    it("returns true when closes equals true", () => {
      const workflow = Workflow.createMock({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
      });
      workflow.phases[0].stages[0].statuses[0].closes = true;
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "STATUS_1",
      });
      expect(workflow.canClose(position)).toBeTruthy();
    });
  });

  describe("isMissingRequiredComment", () => {
    it.each([
      { comment: null, description: "missing" },
      { comment: "", description: "empty string" },
      { comment: "   \t\n   ", description: "whitespace only" },
    ])("returns true when required comment is $description", ({ comment }) => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: true } };

      const result = workflow.isMissingRequiredComment(action, comment);

      expect(result).toBe(true);
    });

    it("returns false when required comment is provided", () => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: true } };

      const result = workflow.isMissingRequiredComment(action, "Valid comment");

      expect(result).toBe(false);
    });

    it("returns false when comment is optional and not provided", () => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: false } };

      const result = workflow.isMissingRequiredComment(action, null);

      expect(result).toBe(false);
    });

    it("returns false when comment is optional and provided", () => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: false } };

      const result = workflow.isMissingRequiredComment(
        action,
        "Optional comment",
      );

      expect(result).toBe(false);
    });

    it("returns false when action has no comment configuration", () => {
      const workflow = createMockWorkflow();
      const action = { id: "no-comment" };

      const result = workflow.isMissingRequiredComment(action, null);

      expect(result).toBeFalsy();
    });

    it("returns false when action comment is null", () => {
      const workflow = createMockWorkflow();
      const action = { comment: null };

      const result = workflow.isMissingRequiredComment(action, null);

      expect(result).toBeFalsy();
    });
  });

  describe("validateComment", () => {
    it("passes validation when required comment is provided", () => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: true } };

      expect(() => {
        workflow.validateComment({
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          actionCode: "APPROVE",
          action,
          comment: "Valid comment",
        });
      }).not.toThrow();
    });

    it("passes validation when optional comment is not provided", () => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: false } };

      expect(() => {
        workflow.validateComment({
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          actionCode: "on-hold",
          action,
          comment: null,
        });
      }).not.toThrow();
    });

    it("passes validation when action has no comment configuration", () => {
      const workflow = createMockWorkflow();
      const action = { id: "no-comment" };

      expect(() => {
        workflow.validateComment({
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          actionCode: "no-comment",
          action,
          comment: null,
        });
      }).not.toThrow();
    });

    it.each([
      { comment: null, description: "missing" },
      { comment: "", description: "empty" },
      { comment: "   \t   ", description: "whitespace only" },
    ])("throws error when required comment is $description", ({ comment }) => {
      const workflow = createMockWorkflow();
      const action = { comment: { mandatory: true } };

      expect(() => {
        workflow.validateComment({
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          actionCode: "APPROVE",
          action,
          comment,
        });
      }).toThrowError(
        'Phase "PHASE_1", Stage "STAGE_1", Action "APPROVE" requires a comment',
      );
    });
  });

  describe("validateStageActionComment", () => {
    it("validates successfully with valid stage, action, and comment", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "IN_PROGRESS",
      });

      const result = workflow.validateStageActionComment({
        position,
        actionCode: "approve",
        comment: "Valid approval comment",
      });

      expect(result).toBe(true);
    });

    it("validates successfully with optional comment action", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "IN_PROGRESS",
      });

      const result = workflow.validateStageActionComment({
        position,
        actionCode: "on-hold",
        comment: null,
      });

      expect(result).toBe(true);
    });

    it("validates successfully with action that has no comment requirement", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "IN_PROGRESS",
      });

      const result = workflow.validateStageActionComment({
        position,
        actionCode: "no-comment-action",
        comment: null,
      });

      expect(result).toBe(true);
    });

    it("throws error when stage is not found", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "non-existent-stage",
        statusCode: "IN_PROGRESS",
      });

      expect(() => {
        workflow.validateStageActionComment({
          position,
          actionCode: "approve",
          comment: "Comment",
        });
      }).toThrowError('Stage with code "non-existent-stage" not found');
    });

    it("throws error when required comment is missing", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "IN_PROGRESS",
      });

      expect(() => {
        workflow.validateStageActionComment({
          position,
          actionCode: "reject",
          comment: null,
        });
      }).toThrowError(
        'Phase "PHASE_1", Stage "STAGE_1", Action "reject" requires a comment',
      );
    });

    it("validates multiple different scenarios", () => {
      const workflow = createMockWorkflow();
      const position = new Position({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "IN_PROGRESS",
      });

      // Optional comment not provided (approve has mandatory: false in our mock)
      expect(
        workflow.validateStageActionComment({
          position,
          actionCode: "approve",
          comment: "Approved because criteria met",
        }),
      ).toBe(true);

      // Optional comment not provided
      expect(
        workflow.validateStageActionComment({
          position,
          actionCode: "on-hold",
          comment: null,
        }),
      ).toBe(true);

      // Optional comment provided
      expect(
        workflow.validateStageActionComment({
          position,
          actionCode: "on-hold",
          comment: "Waiting for more information",
        }),
      ).toBe(true);

      // No comment requirement
      expect(
        workflow.validateStageActionComment({
          position,
          actionCode: "no-comment-action",
          comment: null,
        }),
      ).toBe(true);
    });
  });

  describe("integration with findTask method", () => {
    it("uses findStage method in findTask", () => {
      const workflow = createMockWorkflow();

      const task = workflow.findTask({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        taskGroupCode: "TASK_GROUP_1",
        taskCode: "TASK_1",
      });

      expect(task).toBeDefined();
      expect(task.code).toBe("TASK_1");
    });

    it("throws error from findPhase when phase not found", () => {
      const workflow = createMockWorkflow();

      expect(() => {
        workflow.findTask({
          phaseCode: "non-existent-phase",
          stageCode: "STAGE_1",
          taskGroupCode: "TASK_GROUP_1",
          taskCode: "TASK_1",
        });
      }).toThrowError('Phase with code "non-existent-phase" not found');
    });

    it("throws error from findStage when stage not found in findTask", () => {
      const workflow = createMockWorkflow();

      expect(() => {
        workflow.findTask({
          phaseCode: "PHASE_1",
          stageCode: "non-existent-stage",
          taskGroupCode: "TASK_GROUP_1",
          taskCode: "TASK_1",
        });
      }).toThrowError('Stage with code "non-existent-stage" not found');
    });
  });

  describe("getTransition", () => {
    it("returns the transition for the action, with the comms it sends", () => {
      const workflow = createMockWorkflow();

      const transition = workflow.getTransition(
        Position.from("PHASE_1:STAGE_1:IN_PROGRESS"),
        "approve",
      );

      expect(transition.targetPosition).toEqual(
        Position.from("PHASE_1:STAGE_1:APPROVED"),
      );
      expect(transition.sendComms).toEqual(["DRAFT_AGREEMENT_READY"]);
    });

    it("throws when the action has no transition from the position", () => {
      const workflow = createMockWorkflow();

      expect(() =>
        workflow.getTransition(
          Position.from("PHASE_1:STAGE_1:IN_PROGRESS"),
          "final-approve",
        ),
      ).toThrow(
        "Workflow test-workflow does not support transition from PHASE_1:STAGE_1:IN_PROGRESS with action final-approve",
      );
    });
  });

  describe("getNextPosition", () => {
    it("returns the target position of the action's transition", () => {
      const workflow = createMockWorkflow();

      expect(
        workflow.getNextPosition(
          Position.from("PHASE_1:STAGE_1:IN_PROGRESS"),
          "reject",
        ),
      ).toEqual(Position.from("PHASE_1:STAGE_1:REJECTED"));
    });
  });

  describe("getTransitionForTargetPosition", () => {
    it("should get target position", () => {
      const workflow = createMockWorkflow();
      const position = Position.from("PHASE_1:STAGE_1:IN_PROGRESS");
      const targetPosition = Position.from(
        "PHASE_1:STAGE_1:WITHDRAW_REQUESTED",
      );
      const transition = workflow.getTransitionForTargetPosition(
        position,
        targetPosition,
      );
      expect(transition.checkTasks).toBeFalsy();
      expect(transition.action.name).toBe("withdraw");
    });
  });
});
