import { describe, expect, it } from "vitest";
import { CustomerContact } from "./customer-contact.js";
import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";
import { Issue } from "./issue.js";
import { IssueKey } from "./issue-key.js";

const key = new IssueKey("water-management", { sbi: "244666513" });
const actor = { by: "user-1", at: "2026-12-02T10:00:00.000Z" };
const commands = (issue) => issue.actions.map(({ command }) => command);

describe("Issue", () => {
  it("starts in the journey's initial status, offering its actions", () => {
    const issue = Issue.notStarted(key);

    expect(issue.status).toBe("NOT_STARTED");
    expect(issue.actions).toEqual([{ text: "Start", command: "start" }]);
    expect(issue.contacts).toEqual([]);
    expect(issue.casesAtStart).toBeNull();
  });

  it("follows start and resolve, recording the applications at the start", () => {
    const issue = Issue.notStarted(key);

    issue.apply("start", actor, { caseRefs: ["A-1", "A-2"] });
    expect(issue.status).toBe("IN_PROGRESS");
    expect(issue.casesAtStart).toEqual(["A-1", "A-2"]);
    expect(commands(issue)).toEqual(["contact", "resolve"]);

    issue.apply("resolve", actor, { caseRefs: ["A-1", "A-2", "A-3"] });
    expect(issue.status).toBe("RESOLVED");
    expect(issue.isResolved).toBe(true);
    expect(issue.casesAtStart).toEqual(["A-1", "A-2"]);
    expect(commands(issue)).toEqual(["reopen"]);
    expect(issue.history.map(({ type }) => type)).toEqual(["START", "RESOLVE"]);
  });

  it("records any number of contacts without changing the status", () => {
    const issue = new Issue({ key, version: 2 });
    issue.apply("start", actor, { caseRefs: ["A-1", "A-2"] });

    issue.addContact(
      new CustomerContact({ crmId: "CRM-1", note: "Asked which to keep" }),
      { ...actor, name: "Alex Morgan" },
      2,
    );
    issue.addContact(
      new CustomerContact({ crmId: "CRM-2" }),
      { by: "user-2", at: "2026-12-03T09:00:00.000Z", name: "Sam Lee" },
      2,
    );

    expect(issue.status).toBe("IN_PROGRESS");
    expect(issue.contacted).toBe(true);
    expect(issue.contacts).toEqual([
      {
        at: actor.at,
        by: { id: "user-1", name: "Alex Morgan" },
        crmId: "CRM-1",
        note: "Asked which to keep",
      },
      {
        at: "2026-12-03T09:00:00.000Z",
        by: { id: "user-2", name: "Sam Lee" },
        crmId: "CRM-2",
        note: "",
      },
    ]);
    expect(issue.lastContact.crmId).toBe("CRM-2");
    expect(issue.contactsNewestFirst.map(({ crmId }) => crmId)).toEqual([
      "CRM-2",
      "CRM-1",
    ]);
    expect(issue.casesAtStart).toEqual(["A-1", "A-2"]);
    expect(issue.history.at(-1)).toMatchObject({
      type: "CONTACT",
      data: { crmId: "CRM-2" },
    });
  });

  it("refuses a contact against an older version or outside In progress", () => {
    const contact = new CustomerContact({ crmId: "CRM-1" });
    const issue = new Issue({ key, version: 3 });

    expect(() => issue.addContact(contact, actor, 3)).toThrow(IssueRuleError);
    issue.apply("start", actor, { caseRefs: [] });
    expect(() => issue.addContact(contact, actor, 2)).toThrow(
      IssueConflictError,
    );
    issue.apply("resolve", actor);
    expect(() => issue.addContact(contact, actor, 3)).toThrow(IssueRuleError);
    expect(issue.contacts).toEqual([]);
  });

  it("refuses a command the status does not allow", () => {
    const issue = Issue.notStarted(key);

    expect(() => issue.apply("resolve", actor)).toThrow(
      "An issue that is not started cannot be changed that way",
    );
    expect(() => issue.apply("contact", actor)).toThrow(IssueRuleError);
    expect(() => issue.apply("reopen", actor)).toThrow(IssueRuleError);
    issue.apply("start", actor, { caseRefs: [] });
    expect(() => issue.apply("contact", actor)).toThrow(
      "contact does not change an issue's status",
    );
  });

  it("works out new applications from the ones it was started with", () => {
    const issue = Issue.notStarted(key);
    expect(issue.newCaseRefs(["A-1", "A-2", "A-3"])).toEqual([]);

    issue.apply("start", actor, { caseRefs: ["A-1", "A-2"] });
    expect(issue.newCaseRefs(["A-1", "A-2"])).toEqual([]);
    expect(issue.newCaseRefs(["A-1", "A-2", "A-3"])).toEqual(["A-3"]);

    issue.apply("resolve", actor);
    expect(issue.newCaseRefs(["A-2", "A-3"])).toEqual(["A-3"]);
    expect(issue.status).toBe("RESOLVED");
  });

  it("re-opens a resolved issue to In progress, keeping its assignee and start", () => {
    const issue = Issue.notStarted(key);
    issue.assignTo("u1", [{ id: "u1", name: "Alex Morgan" }], actor);
    issue.apply("start", actor, { caseRefs: ["A-1", "A-2"] });
    issue.apply("resolve", actor);

    issue.apply("reopen", actor, { caseRefs: ["A-1", "A-2", "A-3"] });

    expect(issue.status).toBe("IN_PROGRESS");
    expect(issue.isResolved).toBe(false);
    expect(issue.assignee.name).toBe("Alex Morgan");
    expect(issue.casesAtStart).toEqual(["A-1", "A-2"]);
    expect(issue.history.at(-1).type).toBe("REOPEN");
  });

  it("assigns only an eligible user", () => {
    const issue = Issue.notStarted(key);
    const users = [{ id: "u1", name: "Alex Morgan" }];

    expect(issue.assignTo("u1", users, actor)).toBe(true);
    expect(issue.assignee).toEqual({ id: "u1", name: "Alex Morgan" });
    expect(issue.assignTo("u1", users, actor)).toBe(false);
    expect(() => issue.assignTo("", users, actor)).toThrow(
      "Select a caseworker",
    );
    expect(() => issue.assignTo("u2", users, actor)).toThrow(
      "Select a caseworker from the list",
    );
  });

  it("rejects a change made against an older version", () => {
    const issue = new Issue({ key, version: 3 });

    expect(() => issue.assertVersion(2)).toThrow(IssueConflictError);
    expect(() => issue.assertVersion(3)).not.toThrow();
  });
});

describe("CustomerContact", () => {
  it("requires a CRM ID and tidies the note", () => {
    expect(() => new CustomerContact({ crmId: "  " })).toThrow(
      "Enter the CRM ID",
    );
    expect(
      new CustomerContact({
        crmId: " CRM-1 ",
        note: "Asked which to keep\r\n",
      }),
    ).toEqual({ crmId: "CRM-1", note: "Asked which to keep" });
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
