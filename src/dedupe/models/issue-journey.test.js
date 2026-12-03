import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InvalidDefinitionError } from "./dedupe-errors.js";
import { IssueJourney } from "./issue-journey.js";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../../test/fixtures/clean-the-list-page.json", import.meta.url),
  ),
)["page-type"].configuration.journey;

const withChange = (change) => {
  const config = structuredClone(fixture);
  change(config);
  return config;
};

describe("IssueJourney", () => {
  it("compiles the prototype's journey", () => {
    const journey = IssueJourney.compile(fixture);

    expect(journey.allows("reopen", "COMPLETED")).toBe(true);
    expect(journey.resultOf("reopen")).toBe("IN_PROGRESS");
    expect(journey.resultOf("contact")).toBe("CONTACTED_CUSTOMER");
    expect(journey.status("COMPLETED")).toEqual({
      code: "COMPLETED",
      text: "Completed",
      colour: "green",
    });
  });

  // The publish-time graph checks from decision 4.
  it.each([
    [
      "a resultStatus that is not a status",
      (c) => (c.commands.contact.resultStatus = "CONTACTED"),
      "contact.resultStatus: CONTACTED is not one of the statuses",
    ],
    [
      "an allowedStatuses entry that is not a status",
      (c) => c.commands.complete.allowedStatuses.push("DONE"),
      "complete.allowedStatuses[2]: DONE is not one of the statuses",
    ],
    [
      "actions for a status that does not exist",
      (c) => (c.actions.ON_HOLD = []),
      "actions.ON_HOLD: ON_HOLD is not one of the statuses",
    ],
    [
      "a completed status that does not exist",
      (c) => (c.completedStatus = "DONE"),
      "completedStatus: DONE is not one of the statuses",
    ],
    [
      "an action its command does not accept in that status",
      (c) =>
        c.actions.CONTACTED_CUSTOMER.push({
          text: "Contact customer",
          command: "contact",
        }),
      "contact is offered but contact.allowedStatuses does not include CONTACTED_CUSTOMER",
    ],
    [
      "Contacted customer with no way on",
      (c) => (c.actions.CONTACTED_CUSTOMER = []),
      "CONTACTED_CUSTOMER has no action leading out of it",
    ],
    [
      "a status whose only action leads back to itself",
      (c) => {
        c.commands.contact.resultStatus = "IN_PROGRESS";
        c.actions.IN_PROGRESS = [{ text: "Contact", command: "contact" }];
      },
      "IN_PROGRESS has no action leading out of it",
    ],
    [
      "Completed unreachable from Not started",
      (c) => {
        c.commands.complete.allowedStatuses = ["CONTACTED_CUSTOMER"];
        c.actions.IN_PROGRESS = [{ text: "Contact", command: "contact" }];
        c.actions.CONTACTED_CUSTOMER = [{ text: "Start", command: "start" }];
        c.commands.start.allowedStatuses = [
          "NOT_STARTED",
          "CONTACTED_CUSTOMER",
        ];
      },
      "COMPLETED cannot be reached from NOT_STARTED",
    ],
  ])("refuses %s", (_name, change, message) => {
    expect(() => IssueJourney.compile(withChange(change))).toThrow(
      InvalidDefinitionError,
    );
    expect(() => IssueJourney.compile(withChange(change))).toThrow(message);
  });

  it("allows a journey without customer contact or re-open", () => {
    const journey = IssueJourney.compile(
      withChange((c) => {
        c.statuses = c.statuses.filter(
          ({ code }) => code !== "CONTACTED_CUSTOMER",
        );
        delete c.actions.CONTACTED_CUSTOMER;
        c.actions.IN_PROGRESS = [{ text: "Completed", command: "complete" }];
        c.actions.COMPLETED = [];
        c.commands.contact.allowedStatuses = [];
        c.commands.contact.resultStatus = "IN_PROGRESS";
        c.commands.complete.allowedStatuses = ["IN_PROGRESS"];
      }),
    );

    expect(journey.actionsIn("IN_PROGRESS")).toHaveLength(1);
    expect(journey.isOffered("reopen")).toBe(false);
  });
});
