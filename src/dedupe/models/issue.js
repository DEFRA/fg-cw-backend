import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";

export const IssueStatus = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  CONTACTED: "CONTACTED",
  COMPLETED: "COMPLETED",
});

export const IssueAction = Object.freeze({
  START: "start",
  CONTACT: "contact",
  COMPLETE: "complete",
  REOPEN: "reopen",
});

const allowed = {
  [IssueStatus.NOT_STARTED]: [IssueAction.START],
  [IssueStatus.IN_PROGRESS]: [IssueAction.CONTACT, IssueAction.COMPLETE],
  [IssueStatus.CONTACTED]: [IssueAction.COMPLETE],
  [IssueStatus.COMPLETED]: [IssueAction.REOPEN],
};

// One issue on Clean the list: the caseworker's progress through checking
// the applications that share a key. The applications themselves belong to
// their cases; the issue holds only its own state, owner and history.
export class Issue {
  constructor({
    key,
    status = IssueStatus.NOT_STARTED,
    assignee = null,
    completedCaseRefs = [],
    history = [],
    version = 0,
  }) {
    this.key = key;
    this.status = status;
    this.assignee = assignee;
    this.completedCaseRefs = completedCaseRefs;
    this.history = history;
    this.version = version;
  }

  static notStarted(key) {
    return new Issue({ key });
  }

  // A completed issue is open again once an application arrives that was
  // not part of it when it was completed: that application has not been
  // checked. Pure, so a read can show it without saving anything.
  statusFor(membership) {
    const arrived = membership.caseRefs.some(
      (caseRef) => !this.completedCaseRefs.includes(caseRef),
    );
    return this.status === IssueStatus.COMPLETED && arrived
      ? IssueStatus.IN_PROGRESS
      : this.status;
  }

  actionsFor(membership) {
    return allowed[this.statusFor(membership)];
  }

  // Every command reconciles first, so it acts on what the caseworker saw.
  #reconcile(membership, at) {
    if (this.statusFor(membership) !== this.status) {
      this.#record("REOPENED_BY_NEW_APPLICATION", "System", at);
      this.status = IssueStatus.IN_PROGRESS;
    }
  }

  assertVersion(expected) {
    if (expected !== undefined && expected !== this.version) {
      throw new IssueConflictError();
    }
  }

  #transition(action, membership, { by, at }, to, data) {
    this.#reconcile(membership, at);
    if (!allowed[this.status].includes(action)) {
      throw new IssueRuleError(
        `An issue that is ${this.status.toLowerCase().replace("_", " ")} cannot be changed that way`,
      );
    }
    this.status = to;
    this.#record(action.toUpperCase(), by, at, data);
  }

  start(membership, actor) {
    this.#transition(
      IssueAction.START,
      membership,
      actor,
      IssueStatus.IN_PROGRESS,
    );
  }

  recordCustomerContact(membership, contact, actor) {
    this.#transition(
      IssueAction.CONTACT,
      membership,
      actor,
      IssueStatus.CONTACTED,
      { crmId: contact.crmId },
    );
  }

  complete(membership, actor) {
    this.#transition(
      IssueAction.COMPLETE,
      membership,
      actor,
      IssueStatus.COMPLETED,
    );
    this.completedCaseRefs = membership.caseRefs;
  }

  reopen(membership, actor) {
    this.#transition(
      IssueAction.REOPEN,
      membership,
      actor,
      IssueStatus.IN_PROGRESS,
    );
  }

  // Owners come from the people who can work the case type; anyone else is
  // refused rather than silently dropped.
  assignTo(userId, eligibleUsers, { by, at }) {
    const assignee = eligibleUsers.find((user) => user.id === userId);
    if (!assignee) {
      throw new IssueRuleError(
        "Choose who to assign the issues to",
        "assignee",
      );
    }
    if (this.assignee?.id === assignee.id) return false;
    this.assignee = { id: assignee.id, name: assignee.name };
    this.#record("ASSIGNED", by, at, { assigneeId: assignee.id });
    return true;
  }

  #record(type, by, at, data) {
    this.history.push({ type, by, at, ...(data && { data }) });
  }
}
