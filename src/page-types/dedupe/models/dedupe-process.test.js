import { describe, expect, it } from "vitest";
import { IssueCommand, IssueStatus, dedupeProcess } from "./dedupe-process.js";

// Where each offered action leads from a status.
const exits = (code) =>
  dedupeProcess
    .actionsIn(code)
    .map(({ command }) => dedupeProcess.resultOf(command))
    .filter((next) => next !== code);

describe("dedupeProcess", () => {
  it("has the prototype's statuses", () => {
    expect(dedupeProcess.codes).toEqual([
      "NOT_STARTED",
      "IN_PROGRESS",
      "CONTACTED_CUSTOMER",
      "COMPLETED",
    ]);
    expect(dedupeProcess.status("CONTACTED_CUSTOMER")).toEqual({
      code: "CONTACTED_CUSTOMER",
      text: "Contacted customer",
      colour: "yellow",
    });
  });

  it("offers the prototype's actions in each status", () => {
    const offered = (status) =>
      dedupeProcess.actionsIn(status).map(({ text }) => text);

    expect(offered(IssueStatus.NOT_STARTED)).toEqual(["Set to In progress"]);
    expect(offered(IssueStatus.IN_PROGRESS)).toEqual([
      "Contact customer",
      "Completed",
    ]);
    expect(offered(IssueStatus.CONTACTED_CUSTOMER)).toEqual(["Completed"]);
    expect(offered(IssueStatus.COMPLETED)).toEqual(["Re-open checks"]);
  });

  it("only offers actions their command accepts", () => {
    for (const status of dedupeProcess.codes) {
      for (const { command } of dedupeProcess.actionsIn(status)) {
        expect(dedupeProcess.allows(command, status)).toBe(true);
      }
    }
  });

  it("can reach Completed from Not started, and leave every other status", () => {
    const seen = new Set([dedupeProcess.initialStatus]);
    const queue = [dedupeProcess.initialStatus];
    while (queue.length) {
      for (const next of exits(queue.shift())) {
        if (!seen.has(next)) queue.push(next) && seen.add(next);
      }
    }

    expect(seen.has(IssueStatus.COMPLETED)).toBe(true);
    for (const status of dedupeProcess.codes) {
      expect(exits(status).length).toBeGreaterThan(0);
    }
  });

  it("re-opens to In progress", () => {
    expect(dedupeProcess.resultOf(IssueCommand.REOPEN)).toBe("IN_PROGRESS");
    expect(dedupeProcess.allows("reopen", "IN_PROGRESS")).toBe(false);
    expect(dedupeProcess.allows("unknown", "IN_PROGRESS")).toBe(false);
  });
});
