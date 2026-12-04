import { describe, expect, it } from "vitest";
import { IssueCommand, IssueStatus, dedupeProcess } from "./dedupe-process.js";

// Where each offered action leads from a status.
const exits = (code) =>
  dedupeProcess
    .actionsIn(code)
    .map(({ command }) => dedupeProcess.resultOf(command, code))
    .filter((next) => next !== code);

describe("dedupeProcess", () => {
  it("has three statuses", () => {
    expect(dedupeProcess.codes).toEqual([
      "NOT_STARTED",
      "IN_PROGRESS",
      "RESOLVED",
    ]);
    expect(dedupeProcess.status("RESOLVED")).toEqual({
      code: "RESOLVED",
      text: "Resolved",
      colour: "green",
    });
  });

  it("offers the agreed actions in each status", () => {
    const offered = (status) =>
      dedupeProcess.actionsIn(status).map(({ text }) => text);

    expect(offered(IssueStatus.NOT_STARTED)).toEqual(["Start"]);
    expect(offered(IssueStatus.IN_PROGRESS)).toEqual([
      "Contact customer",
      "Resolve",
    ]);
    expect(offered(IssueStatus.RESOLVED)).toEqual(["Re-open"]);
  });

  it("only offers actions their command accepts", () => {
    for (const status of dedupeProcess.codes) {
      for (const { command } of dedupeProcess.actionsIn(status)) {
        expect(dedupeProcess.allows(command, status)).toBe(true);
      }
    }
  });

  it("can reach Resolved from Not started, and leave every status", () => {
    const seen = new Set([dedupeProcess.initialStatus]);
    const queue = [dedupeProcess.initialStatus];
    while (queue.length) {
      for (const next of exits(queue.shift())) {
        if (!seen.has(next)) queue.push(next) && seen.add(next);
      }
    }

    expect(seen.has(IssueStatus.RESOLVED)).toBe(true);
    for (const status of dedupeProcess.codes) {
      expect(exits(status).length).toBeGreaterThan(0);
    }
  });

  it("keeps the status when the customer is contacted", () => {
    expect(dedupeProcess.changesStatus(IssueCommand.CONTACT)).toBe(false);
    expect(dedupeProcess.resultOf(IssueCommand.CONTACT, "IN_PROGRESS")).toBe(
      "IN_PROGRESS",
    );
    expect(dedupeProcess.allows("contact", "NOT_STARTED")).toBe(false);
    expect(dedupeProcess.allows("contact", "RESOLVED")).toBe(false);
  });

  it("re-opens to In progress", () => {
    expect(dedupeProcess.resultOf(IssueCommand.REOPEN, "RESOLVED")).toBe(
      "IN_PROGRESS",
    );
    expect(dedupeProcess.allows("reopen", "IN_PROGRESS")).toBe(false);
    expect(dedupeProcess.allows("unknown", "IN_PROGRESS")).toBe(false);
  });
});
