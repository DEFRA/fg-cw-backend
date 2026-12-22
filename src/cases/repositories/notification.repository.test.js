import { describe, expect, it, vi } from "vitest";
import { db } from "../../common/mongo-client.js";
import { Notification } from "../models/notification.js";
import { insertMany } from "./notification.repository.js";

vi.mock("../../common/mongo-client.js");

const notification = () =>
  Notification.forStageOutcome({
    request: {
      correlationId: "dc0d147b-c18e-4610-93e7-b4019a63ade8",
      datetime: "2026-12-22T10:00:00.000Z",
      eventData: {
        caseReference: "CASE-REF-001",
        grantType: "pigs-might-fly",
        recipient: "sbi",
        templateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
      },
    },
    comms: { code: "AGREEMENT_OFFERED", name: "Agreement offer email" },
    actionCode: "AGREEMENT_SENT",
    createdBy: "64c88faac1f56f71e1b89a33",
  });

describe("notification.repository", () => {
  describe("insertMany", () => {
    it("inserts the notifications' documents in the session", async () => {
      const mockInsertMany = vi.fn().mockResolvedValue({ insertedCount: 1 });
      db.collection.mockReturnValue({ insertMany: mockInsertMany });
      const notifications = [notification()];
      const session = {};

      await insertMany(notifications, session);

      expect(db.collection).toHaveBeenCalledWith("notifications");
      expect(mockInsertMany).toHaveBeenCalledWith(
        [notifications[0].toDocument()],
        { session },
      );
    });

    it("writes nothing when there are no notifications", async () => {
      await insertMany([], {});

      expect(db.collection).not.toHaveBeenCalled();
    });
  });
});
