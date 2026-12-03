import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";

export const IssueStatus = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  CONTACTED_CUSTOMER: "CONTACTED_CUSTOMER",
  RESOLVED: "RESOLVED",
  RECHECK_REQUIRED: "RECHECK_REQUIRED",
});

export const IssueAction = Object.freeze({
  START: "start",
  CONTACT: "contact",
  RESOLVE: "resolve",
});

const allowed = {
  [IssueStatus.NOT_STARTED]: [IssueAction.START],
  [IssueStatus.IN_PROGRESS]: [IssueAction.CONTACT, IssueAction.RESOLVE],
  [IssueStatus.CONTACTED_CUSTOMER]: [IssueAction.RESOLVE],
  [IssueStatus.RESOLVED]: [],
  [IssueStatus.RECHECK_REQUIRED]: [IssueAction.CONTACT, IssueAction.RESOLVE],
};

// One issue on Clean the list: the caseworker's progress through checking
// the live applications that share a key. The applications themselves belong
// to their cases; the issue holds only its own state, owner and history.
export class Issue {
  constructor({
    key,
    status = IssueStatus.NOT_STARTED,
    assignee = null,
    resolvedCaseRefs = [],
    history = [],
    version = 0,
  }) {
    this.key = key;
    this.status = status;
    this.assignee = assignee;
    this.resolvedCaseRefs = resolvedCaseRefs;
    this.history = history;
    this.version = version;
  }

  static notStarted(key) {
    return new Issue({ key });
  }

  // A resolved issue needs checking again once a live application joins that
  // was not part of it when it was resolved. A withdrawal never reopens it:
  // the membership only shrinks, and below two cases there is no issue at all.
  // Pure, so a read can show it without saving anything.
  statusFor(membership) {
    const arrived = membership.caseRefs.some(
      (caseRef) => !this.resolvedCaseRefs.includes(caseRef),
    );
    return this.status === IssueStatus.RESOLVED && arrived
      ? IssueStatus.RECHECK_REQUIRED
      : this.status;
  }

  needsRecheck(membership) {
    return this.statusFor(membership) !== this.status;
  }

  actionsFor(membership) {
    return allowed[this.statusFor(membership)];
  }

  // Every command reconciles first, so it acts on what the caseworker saw.
  // The assignee is kept.
  #reconcile(membership, at) {
    if (this.needsRecheck(membership)) {
      this.#record("RECHECK_REQUIRED", "System", at);
      this.status = IssueStatus.RECHECK_REQUIRED;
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
        `An issue that is ${this.status.toLowerCase().replaceAll("_", " ")} cannot be changed that way`,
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
      IssueStatus.CONTACTED_CUSTOMER,
      { crmId: contact.crmId },
    );
  }

  resolve(membership, actor) {
    this.#transition(
      IssueAction.RESOLVE,
      membership,
      actor,
      IssueStatus.RESOLVED,
    );
    this.resolvedCaseRefs = membership.caseRefs;
  }

  // Owners come from the people who can work the case type; anyone else is
  // refused rather than silently dropped.
  assignTo(userId, eligibleUsers, { by, at }) {
    if (!userId) throw new IssueRuleError("Select a caseworker", "assignee");
    const assignee = eligibleUsers.find((user) => user.id === userId);
    if (!assignee) {
      throw new IssueRuleError("Select a caseworker from the list", "assignee");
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
