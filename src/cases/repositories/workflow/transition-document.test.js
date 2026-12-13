import { describe, expect, it } from "vitest";
import { Position } from "../../models/position.js";
import { TransitionDocument } from "./transition-document.js";

describe("TransitionDocument", () => {
  const transition = (overrides = {}) => ({
    targetPosition: Position.from("PHASE_1:STAGE_1:STATUS_2"),
    checkTasks: false,
    action: null,
    ...overrides,
  });

  it("stores the comms a transition sends", () => {
    const document = new TransitionDocument(
      transition({ sendComms: ["DRAFT_AGREEMENT_READY"] }),
    );

    expect(document.sendComms).toEqual(["DRAFT_AGREEMENT_READY"]);
  });

  it.each([
    ["no comms", undefined],
    ["an empty list", []],
  ])("stores no sendComms for a transition with %s", (_, sendComms) => {
    const document = new TransitionDocument(transition({ sendComms }));

    expect(document).not.toHaveProperty("sendComms");
  });
});
