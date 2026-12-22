import { describe, expect, it } from "vitest";
import { EventEnums } from "./event-enums.js";
import { Workflow } from "./workflow.js";
import { assertIsTimelineEvent, TimelineEvent } from "./timeline-event.js";
import { WorkflowComms } from "./workflow-comms.js";

const createdBy = "9ce498ee43bb4bfe8ed31eae";
const assignedTo = "9ce498ee43bb4bfe8ed31ebb";
describe("TimelineEvent", () => {
  describe("getUserIds", () => {
    it("returns array with createdBy user ID", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_CREATED,
        createdBy,
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
    });

    it("returns array with createdBy and assignedTo user IDs", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_ASSIGNED,
        createdBy,
        data: {
          assignedTo,
        },
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual(expect.arrayContaining([createdBy, assignedTo]));
      expect(userIds).toHaveLength(2);
    });

    it("returns unique user IDs when createdBy and assignedTo are the same", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_ASSIGNED,
        createdBy,
        data: {
          assignedTo: createdBy,
        },
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
      expect(userIds).toHaveLength(1);
    });

    it("returns only createdBy when data is null", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_CREATED,
        createdBy,
        data: null,
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
    });

    it("returns only createdBy when data is undefined", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_CREATED,
        createdBy,
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
    });

    it("returns only createdBy when data exists but assignedTo is missing", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.TASK_COMPLETED,
        createdBy,
        data: {
          taskCode: "task-456",
          otherProperty: "value",
        },
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
    });

    it("returns only createdBy when assignedTo is null", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_UNASSIGNED,
        createdBy,
        data: {
          assignedTo: null,
        },
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual([createdBy]);
    });

    it("returns only createdBy when assignedTo is undefined", () => {
      const timelineEvent = new TimelineEvent({
        eventType: EventEnums.eventTypes.CASE_ASSIGNED,
        createdBy: "System",
        data: {
          assignedTo: undefined,
        },
      });

      const userIds = timelineEvent.getUserIds();

      expect(userIds).toEqual(["System"]);
    });

    it("throws if timeline event is invalid", () => {
      expect(
        () =>
          new TimelineEvent({
            eventType: "BLAH",
            createdBy: "System",
            data: {
              assignedTo: undefined,
            },
          }),
      ).toThrowError(
        'Invalid TimelineEvent: "eventType" must be one of [CASE_CREATED, CASE_ASSIGNED, CASE_UNASSIGNED, TASK_COMPLETED, TASK_UPDATED, PHASE_COMPLETED, STAGE_COMPLETED, CASE_STATUS_CHANGED, NOTE_ADDED, EXTERNAL_ACTION_TRIGGERED, EMAIL_REQUESTED]',
      );
    });
  });

  describe("assertIsTimelineEvent", () => {
    it("should validate object is timeline event", () => {
      const valid = TimelineEvent.createMock();
      const result = assertIsTimelineEvent(valid);
      expect(result).toBe(valid);
    });

    it("should throw bad request if when not a TimelineEvent", () => {
      const invalid = [
        {
          createdAt: new Date().toISOString(),
          eventType: EventEnums.eventTypes.CASE_ASSIGNED,
          data: {},
        },
        {},
        null,
        undefined,
      ];

      invalid.forEach((i) => {
        expect(() => assertIsTimelineEvent(i)).toThrow(
          "Must provide a valid TimelineEvent object",
        );
      });
    });
  });

  describe("createTimelineEvent", () => {
    it("creates timeline event with comment when text provided", () => {
      const props = {
        eventType: EventEnums.eventTypes.NOTE_ADDED,
        text: "Test note",
        data: { key: "value" },
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.create(props);

      expect(timelineEvent.eventType).toBe(EventEnums.eventTypes.NOTE_ADDED);
      expect(timelineEvent.createdBy).toBe("64c88faac1f56f71e1b89a33");
      expect(timelineEvent.data).toEqual({ key: "value" });
      expect(timelineEvent.comment).toBeDefined();
      expect(timelineEvent.comment.text).toBe("Test note");
      expect(timelineEvent.comment.type).toBe(EventEnums.eventTypes.NOTE_ADDED);
    });

    it("creates timeline event without comment when text not provided", () => {
      const props = {
        eventType: EventEnums.eventTypes.CASE_CREATED,
        createdBy: "System",
      };

      const timelineEvent = TimelineEvent.create(props);

      expect(timelineEvent.eventType).toBe(EventEnums.eventTypes.CASE_CREATED);
      expect(timelineEvent.createdBy).toBe("System");
      expect(timelineEvent.comment).toBeNull();
    });
  });

  describe("createAssignUserEvent", () => {
    it("creates assignment timeline event with comment", () => {
      const props = {
        eventType: EventEnums.eventTypes.CASE_ASSIGNED,
        data: {
          assignedTo: "64c88faac1f56f71e1b89a34",
          previouslyAssignedTo: null,
        },
        text: "Assignment note",
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createAssignUser(props);

      expect(timelineEvent.eventType).toBe(EventEnums.eventTypes.CASE_ASSIGNED);
      expect(timelineEvent.data.assignedTo).toBe("64c88faac1f56f71e1b89a34");
      expect(timelineEvent.comment.text).toBe("Assignment note");
      expect(timelineEvent.comment.type).toBe(
        EventEnums.eventTypes.CASE_ASSIGNED,
      );
    });

    it("creates assignment timeline event without comment", () => {
      const props = {
        eventType: EventEnums.eventTypes.CASE_ASSIGNED,
        data: {
          assignedTo: "64c88faac1f56f71e1b89a34",
          previouslyAssignedTo: null,
        },
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createAssignUser(props);

      expect(timelineEvent.eventType).toBe(EventEnums.eventTypes.CASE_ASSIGNED);
      expect(timelineEvent.data.assignedTo).toBe("64c88faac1f56f71e1b89a34");
      expect(timelineEvent.comment).toBe(null);
    });

    it("creates unassignment timeline event with comment", () => {
      const props = {
        eventType: EventEnums.eventTypes.CASE_UNASSIGNED,
        data: {
          assignedTo: null,
          previouslyAssignedTo: "64c88faac1f56f71e1b89a34",
        },
        text: "Unassignment note",
        createdBy: "System",
      };

      const timelineEvent = TimelineEvent.createAssignUser(props);

      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.CASE_UNASSIGNED,
      );
      expect(timelineEvent.data.previouslyAssignedTo).toBe(
        "64c88faac1f56f71e1b89a34",
      );
      expect(timelineEvent.comment.text).toBe("Unassignment note");
      expect(timelineEvent.comment.type).toBe(
        EventEnums.eventTypes.CASE_UNASSIGNED,
      );
    });

    it("creates unassignment timeline event without comment", () => {
      const props = {
        eventType: EventEnums.eventTypes.CASE_UNASSIGNED,
        data: {
          assignedTo: null,
          previouslyAssignedTo: "64c88faac1f56f71e1b89a34",
        },
        createdBy: "System",
      };

      const timelineEvent = TimelineEvent.createAssignUser(props);

      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.CASE_UNASSIGNED,
      );
      expect(timelineEvent.data.previouslyAssignedTo).toBe(
        "64c88faac1f56f71e1b89a34",
      );
      expect(timelineEvent.comment).toBeNull();
    });
  });

  describe("createNoteAddedEvent", () => {
    it("creates note added timeline event", () => {
      const props = {
        text: "General note",
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createNoteAdded(props);

      expect(timelineEvent.eventType).toBe(EventEnums.eventTypes.NOTE_ADDED);
      expect(timelineEvent.createdBy).toBe("64c88faac1f56f71e1b89a33");
      expect(timelineEvent.comment).toBeDefined();
      expect(timelineEvent.comment.text).toBe("General note");
      expect(timelineEvent.comment.type).toBe(EventEnums.eventTypes.NOTE_ADDED);
    });
  });

  describe("createStageCompleteEvent", () => {
    it("creates a stage complete event", () => {
      const props = {
        data: {
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          statusCode: "STATUS_1",
          actionCode: "ACTION_1",
        },
        text: "Stage complete",
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createStageCompleted({
        ...props,
        workflow: Workflow.createMock(),
      });
      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.STAGE_COMPLETED,
      );
      expect(timelineEvent.comment.text).toBe("Stage complete");
      expect(timelineEvent.data.stageCode).toBe("STAGE_1");
      expect(timelineEvent.data.actionCode).toBe("ACTION_1");
    });
  });

  describe("createCaseStatusChanged", () => {
    it("creates a status changed event", () => {
      const props = {
        data: {
          phaseCode: "PHASE_1",
          stageCode: "STAGE_1",
          statusCode: "STATUS_1",
        },
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createCaseStatusChanged({
        ...props,
        workflow: Workflow.createMock(),
      });

      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.CASE_STATUS_CHANGED,
      );
      expect(timelineEvent.createdBy).toBe("64c88faac1f56f71e1b89a33");
      expect(timelineEvent.data).toEqual({
        phaseCode: "PHASE_1",
        stageCode: "STAGE_1",
        statusCode: "STATUS_1",
      });
      expect(timelineEvent.comment).toBeNull();
    });
  });

  describe("createEmailRequested", () => {
    it("names the email the caseworker's action requested", () => {
      const timelineEvent = TimelineEvent.createEmailRequested({
        comms: WorkflowComms.createMock(),
        notificationId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
        createdBy: "64c88faac1f56f71e1b89a33",
      });

      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.EMAIL_REQUESTED,
      );
      expect(timelineEvent.createdBy).toBe("64c88faac1f56f71e1b89a33");
      expect(timelineEvent.data).toEqual({
        commsCode: "AGREEMENT_OFFERED",
        notificationId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
      });
      expect(timelineEvent.description).toBe("Agreement offer email requested");
      expect(timelineEvent.comment).toBeNull();
    });

    it("uses the comms code when a stored workflow gives it no name", () => {
      const timelineEvent = TimelineEvent.createEmailRequested({
        comms: WorkflowComms.createMock({ name: undefined }),
        notificationId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
        createdBy: "64c88faac1f56f71e1b89a33",
      });

      expect(timelineEvent.description).toBe("AGREEMENT_OFFERED requested");
    });
  });

  describe("createExternalActionTriggered", () => {
    it("creates an external action triggered event", () => {
      const props = {
        actionName: "Run calculations again",
        createdBy: "64c88faac1f56f71e1b89a33",
      };

      const timelineEvent = TimelineEvent.createExternalActionTriggered(props);

      expect(timelineEvent.eventType).toBe(
        EventEnums.eventTypes.EXTERNAL_ACTION_TRIGGERED,
      );
      expect(timelineEvent.createdBy).toBe("64c88faac1f56f71e1b89a33");
      expect(timelineEvent.data).toEqual({
        actionName: "Run calculations again",
      });
      expect(timelineEvent.description).toBe("Action - Run calculations again");
      expect(timelineEvent.comment).toBeNull();
    });
  });
});
