import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CustomerContact } from "./customer-contact.js";
import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";
import { Issue } from "./issue.js";
import { IssueJourney } from "./issue-journey.js";
import { IssueKey } from "./issue-key.js";

const journey = IssueJourney.compile(
  JSON.parse(
    readFileSync(
      new URL(
        "../../../test/fixtures/clean-the-list-page.json",
        import.meta.url,
      ),
    ),
  )["page-type"].configuration.journey,
);
const key = new IssueKey("water-management", { sbi: "244666513" });
const membership = (...caseRefs) => ({ caseRefs });
const actor = { by: "user-1", at: "2026-12-02T10:00:00.000Z" };
const two = membership("A", "B");
const commands = (issue, members) =>
  issue.actionsFor(members).map(({ command }) => command);

describe("Issue", () => {
  it("starts in the journey's initial status, offering its actions", () => {
    const issue = Issue.notStarted(key, journey);

    expect(issue.statusFor(two)).toBe("NOT_STARTED");
    expect(issue.actionsFor(two)).toEqual([
      { text: "Set to In progress", command: "start" },
    ]);
  });

  it("follows start, contact and resolve as configured", () => {
    const issue = Issue.notStarted(key, journey);

    issue.apply("start", two, actor);
    expect(commands(issue, two)).toEqual(["contact", "resolve"]);

    issue.apply("contact", two, actor, { crmId: "CRM-1" });
    expect(issue.status).toBe("CONTACTED_CUSTOMER");
    expect(commands(issue, two)).toEqual(["resolve"]);

    issue.apply("resolve", two, actor);
    expect(issue.status).toBe("RESOLVED");
    expect(issue.resolvedCaseRefs).toEqual(["A", "B"]);
    expect(issue.actionsFor(two)).toEqual([]);
    expect(issue.history.map(({ type }) => type)).toEqual([
      "START",
      "CONTACT",
      "RESOLVE",
    ]);
    expect(issue.history[1].data).toEqual({ crmId: "CRM-1" });
  });

  it("refuses a command the status does not allow", () => {
    const issue = Issue.notStarted(key, journey);

    expect(() => issue.apply("resolve", two, actor)).toThrow(
      "An issue that is not started cannot be changed that way",
    );
    expect(() => issue.apply("contact", two, actor)).toThrow(IssueRuleError);
  });

  it("can be resolved without contacting the customer", () => {
    const issue = Issue.notStarted(key, journey);
    issue.apply("start", two, actor);
    issue.apply("resolve", two, actor);

    expect(issue.status).toBe("RESOLVED");
  });

  it("needs a recheck when a live application joins a resolved issue, keeping its assignee", () => {
    const issue = Issue.notStarted(key, journey);
    issue.assignTo("u1", [{ id: "u1", name: "Alex Morgan" }], actor);
    issue.apply("start", two, actor);
    issue.apply("resolve", two, actor);
    const three = membership("A", "B", "C");

    expect(issue.statusFor(two)).toBe("RESOLVED");
    expect(issue.statusFor(three)).toBe("RECHECK_REQUIRED");
    expect(commands(issue, three)).toEqual(["contact", "resolve"]);

    issue.apply("resolve", three, actor);
    expect(issue.resolvedCaseRefs).toEqual(["A", "B", "C"]);
    expect(issue.history.at(-2).type).toBe("RECHECK_REQUIRED");
    expect(issue.assignee.name).toBe("Alex Morgan");
  });

  it("stays resolved when an application is withdrawn", () => {
    const issue = Issue.notStarted(key, journey);
    issue.apply("start", two, actor);
    issue.apply("resolve", membership("A", "B", "C"), actor);

    expect(issue.statusFor(two)).toBe("RESOLVED");
  });

  it("assigns only an eligible user", () => {
    const issue = Issue.notStarted(key, journey);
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
    const issue = new Issue({ key, journey, version: 3 });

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
