import { describe, expect, it } from "vitest";
import { IssueCommand, IssueStatus, issueJourney } from "./issue-journey.js";

// Where each offered action leads from a status.
const exits = (code) =>
  issueJourney
    .actionsIn(code)
    .map(({ command }) => issueJourney.resultOf(command))
    .filter((next) => next !== code);

describe("issueJourney", () => {
  it("has the prototype's statuses", () => {
    expect(issueJourney.codes).toEqual([
      "NOT_STARTED",
      "IN_PROGRESS",
      "CONTACTED_CUSTOMER",
      "COMPLETED",
    ]);
    expect(issueJourney.status("CONTACTED_CUSTOMER")).toEqual({
      code: "CONTACTED_CUSTOMER",
      text: "Contacted customer",
      colour: "yellow",
    });
  });

  it("offers the prototype's actions in each status", () => {
    const offered = (status) =>
      issueJourney.actionsIn(status).map(({ text }) => text);

    expect(offered(IssueStatus.NOT_STARTED)).toEqual(["Set to In progress"]);
    expect(offered(IssueStatus.IN_PROGRESS)).toEqual([
      "Contact customer",
      "Completed",
    ]);
    expect(offered(IssueStatus.CONTACTED_CUSTOMER)).toEqual(["Completed"]);
    expect(offered(IssueStatus.COMPLETED)).toEqual(["Re-open checks"]);
  });

  it("only offers actions their command accepts", () => {
    for (const status of issueJourney.codes) {
      for (const { command } of issueJourney.actionsIn(status)) {
        expect(issueJourney.allows(command, status)).toBe(true);
      }
    }
  });

  it("can reach Completed from Not started, and leave every other status", () => {
    const seen = new Set([issueJourney.initialStatus]);
    const queue = [issueJourney.initialStatus];
    while (queue.length) {
      for (const next of exits(queue.shift())) {
        if (!seen.has(next)) queue.push(next) && seen.add(next);
      }
    }

    expect(seen.has(IssueStatus.COMPLETED)).toBe(true);
    for (const status of issueJourney.codes) {
      expect(exits(status).length).toBeGreaterThan(0);
    }
  });

  it("re-opens to In progress", () => {
    expect(issueJourney.resultOf(IssueCommand.REOPEN)).toBe("IN_PROGRESS");
    expect(issueJourney.allows("reopen", "IN_PROGRESS")).toBe(false);
    expect(issueJourney.allows("unknown", "IN_PROGRESS")).toBe(false);
  });
});
