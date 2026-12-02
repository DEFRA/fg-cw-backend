import { describe, expect, it } from "vitest";
import { CustomerContact } from "./customer-contact.js";
import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";
import { Issue, IssueAction, IssueStatus } from "./issue.js";
import { IssueKey } from "./issue-key.js";

const key = new IssueKey("water-management", { sbi: "244666513" });
const membership = (...caseRefs) => ({ caseRefs });
const actor = { by: "user-1", at: "2026-12-02T10:00:00.000Z" };
const two = membership("A", "B");

describe("Issue", () => {
  it("starts as Not started, offering only Start", () => {
    const issue = Issue.notStarted(key);

    expect(issue.statusFor(two)).toBe(IssueStatus.NOT_STARTED);
    expect(issue.actionsFor(two)).toEqual([IssueAction.START]);
  });

  it("follows start, contact, complete and re-open", () => {
    const issue = Issue.notStarted(key);

    issue.start(two, actor);
    expect(issue.actionsFor(two)).toEqual([
      IssueAction.CONTACT,
      IssueAction.COMPLETE,
    ]);

    issue.recordCustomerContact(
      two,
      new CustomerContact({ crmId: "CRM-1" }),
      actor,
    );
    expect(issue.status).toBe(IssueStatus.CONTACTED);
    expect(issue.actionsFor(two)).toEqual([IssueAction.COMPLETE]);

    issue.complete(two, actor);
    expect(issue.status).toBe(IssueStatus.COMPLETED);
    expect(issue.completedCaseRefs).toEqual(["A", "B"]);

    issue.reopen(two, actor);
    expect(issue.status).toBe(IssueStatus.IN_PROGRESS);
    expect(issue.history.map(({ type }) => type)).toEqual([
      "START",
      "CONTACT",
      "COMPLETE",
      "REOPEN",
    ]);
    expect(issue.history[1].data).toEqual({ crmId: "CRM-1" });
  });

  it("refuses an action the status does not allow", () => {
    const issue = Issue.notStarted(key);

    expect(() => issue.complete(two, actor)).toThrow(IssueRuleError);
    expect(() =>
      issue.recordCustomerContact(
        two,
        new CustomerContact({ crmId: "X" }),
        actor,
      ),
    ).toThrow(IssueRuleError);
  });

  it("can be completed without contacting the customer", () => {
    const issue = Issue.notStarted(key);
    issue.start(two, actor);
    issue.complete(two, actor);

    expect(issue.status).toBe(IssueStatus.COMPLETED);
  });

  it("is open again when an application arrives after completion", () => {
    const issue = Issue.notStarted(key);
    issue.start(two, actor);
    issue.complete(two, actor);
    const three = membership("A", "B", "C");

    expect(issue.statusFor(two)).toBe(IssueStatus.COMPLETED);
    expect(issue.statusFor(three)).toBe(IssueStatus.IN_PROGRESS);
    expect(issue.actionsFor(three)).toEqual([
      IssueAction.CONTACT,
      IssueAction.COMPLETE,
    ]);

    issue.complete(three, actor);
    expect(issue.completedCaseRefs).toEqual(["A", "B", "C"]);
    expect(issue.history.at(-2).type).toBe("REOPENED_BY_NEW_APPLICATION");
  });

  it("stays completed when an application leaves the issue", () => {
    const issue = Issue.notStarted(key);
    issue.start(two, actor);
    issue.complete(membership("A", "B", "C"), actor);

    expect(issue.statusFor(two)).toBe(IssueStatus.COMPLETED);
  });

  it("assigns only an eligible user", () => {
    const issue = Issue.notStarted(key);
    const users = [{ id: "u1", name: "Alex Morgan" }];

    expect(issue.assignTo("u1", users, actor)).toBe(true);
    expect(issue.assignee).toEqual({ id: "u1", name: "Alex Morgan" });
    expect(issue.assignTo("u1", users, actor)).toBe(false);
    expect(() => issue.assignTo("u2", users, actor)).toThrow(IssueRuleError);
  });

  it("rejects a change made against an older version", () => {
    const issue = new Issue({ key, version: 3 });

    expect(() => issue.assertVersion(2)).toThrow(IssueConflictError);
    expect(() => issue.assertVersion(3)).not.toThrow();
  });
});

describe("CustomerContact", () => {
  it("requires a CRM ID and builds the case note", () => {
    expect(() => new CustomerContact({ crmId: "  " })).toThrow(
      "Enter the CRM ID",
    );
    expect(new CustomerContact({ crmId: "CRM-1" }).caseNoteText).toBe(
      "CRM ID: CRM-1",
    );
    expect(
      new CustomerContact({ crmId: "CRM-1", note: "Asked which to keep\r\n" })
        .caseNoteText,
    ).toBe("CRM ID: CRM-1\n\nAsked which to keep");
  });
});

describe("IssueKey", () => {
  it("round trips through its token and refuses a mismatched one", () => {
    const token = key.token;

    expect(IssueKey.fromToken("water-management", token, ["sbi"]).hash).toBe(
      key.hash,
    );
    expect(() =>
      IssueKey.fromToken("water-management", token, ["crn"]),
    ).toThrow(IssueRuleError);
    expect(() =>
      IssueKey.fromToken("water-management", "bad", ["sbi"]),
    ).toThrow(IssueRuleError);
  });

  it("keeps string and number values distinct", () => {
    expect(new IssueKey("t", { sbi: "1" }).hash).not.toBe(
      new IssueKey("t", { sbi: 1 }).hash,
    );
  });
});
