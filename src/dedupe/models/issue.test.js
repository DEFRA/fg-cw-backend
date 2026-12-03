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

  it("follows start, contact and resolve", () => {
    const issue = Issue.notStarted(key);

    issue.start(two, actor);
    expect(issue.actionsFor(two)).toEqual([
      IssueAction.CONTACT,
      IssueAction.RESOLVE,
    ]);

    issue.recordCustomerContact(
      two,
      new CustomerContact({ crmId: "CRM-1" }),
      actor,
    );
    expect(issue.status).toBe(IssueStatus.CONTACTED_CUSTOMER);
    expect(issue.actionsFor(two)).toEqual([IssueAction.RESOLVE]);

    issue.resolve(two, actor);
    expect(issue.status).toBe(IssueStatus.RESOLVED);
    expect(issue.resolvedCaseRefs).toEqual(["A", "B"]);
    expect(issue.actionsFor(two)).toEqual([]);
    expect(issue.history.map(({ type }) => type)).toEqual([
      "START",
      "CONTACT",
      "RESOLVE",
    ]);
    expect(issue.history[1].data).toEqual({ crmId: "CRM-1" });
  });

  it("refuses an action the status does not allow", () => {
    const issue = Issue.notStarted(key);

    expect(() => issue.resolve(two, actor)).toThrow(IssueRuleError);
    expect(() =>
      issue.recordCustomerContact(
        two,
        new CustomerContact({ crmId: "X" }),
        actor,
      ),
    ).toThrow(IssueRuleError);
  });

  it("can be resolved without contacting the customer", () => {
    const issue = Issue.notStarted(key);
    issue.start(two, actor);
    issue.resolve(two, actor);

    expect(issue.status).toBe(IssueStatus.RESOLVED);
  });

  it("needs a recheck when a live application joins a resolved issue, keeping its assignee", () => {
    const issue = Issue.notStarted(key);
    issue.assignTo("u1", [{ id: "u1", name: "Alex Morgan" }], actor);
    issue.start(two, actor);
    issue.resolve(two, actor);
    const three = membership("A", "B", "C");

    expect(issue.statusFor(two)).toBe(IssueStatus.RESOLVED);
    expect(issue.statusFor(three)).toBe(IssueStatus.RECHECK_REQUIRED);
    expect(issue.actionsFor(three)).toEqual([
      IssueAction.CONTACT,
      IssueAction.RESOLVE,
    ]);

    issue.resolve(three, actor);
    expect(issue.resolvedCaseRefs).toEqual(["A", "B", "C"]);
    expect(issue.history.at(-2).type).toBe("RECHECK_REQUIRED");
    expect(issue.assignee.name).toBe("Alex Morgan");
  });

  it("stays resolved when an application is withdrawn", () => {
    const issue = Issue.notStarted(key);
    issue.start(two, actor);
    issue.resolve(membership("A", "B", "C"), actor);

    expect(issue.statusFor(two)).toBe(IssueStatus.RESOLVED);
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
