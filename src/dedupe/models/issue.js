import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";

// One issue on Clean the list: the caseworker's progress through checking
// the live applications that share a key. The applications themselves belong
// to their cases; the issue holds only its own state, owner and history.
//
// Which commands each status accepts and where they lead are the grant's
// journey (`IssueJourney`); the issue applies them and keeps the rules that
// are not configurable: recheck on a new application, version checks and
// who can be assigned.
export class Issue {
  constructor({
    key,
    journey,
    status = journey.initialStatus,
    assignee = null,
    resolvedCaseRefs = [],
    history = [],
    version = 0,
  }) {
    this.key = key;
    this.journey = journey;
    this.status = status;
    this.assignee = assignee;
    this.resolvedCaseRefs = resolvedCaseRefs;
    this.history = history;
    this.version = version;
  }

  static notStarted(key, journey) {
    return new Issue({ key, journey });
  }

  // A resolved issue needs checking again once a live application joins that
  // was not part of it when it was resolved. A withdrawal never reopens it:
  // the membership only shrinks, and below two cases there is no issue at all.
  // Pure, so a read can show it without saving anything.
  statusFor(membership) {
    const arrived = membership.caseRefs.some(
      (caseRef) => !this.resolvedCaseRefs.includes(caseRef),
    );
    return this.journey.isResolved(this.status) && arrived
      ? this.journey.recheckStatus
      : this.status;
  }

  needsRecheck(membership) {
    return this.statusFor(membership) !== this.status;
  }

  isResolved(membership) {
    return this.journey.isResolved(this.statusFor(membership));
  }

  // The configured actions for the issue's current status.
  actionsFor(membership) {
    return this.journey.actionsIn(this.statusFor(membership));
  }

  // Every command reconciles first, so it acts on what the caseworker saw.
  // The assignee is kept.
  #reconcile(membership, at) {
    if (this.needsRecheck(membership)) {
      this.#record("RECHECK_REQUIRED", "System", at);
      this.status = this.journey.recheckStatus;
    }
  }

  assertVersion(expected) {
    if (expected !== undefined && expected !== this.version) {
      throw new IssueConflictError();
    }
  }

  // Moves the issue as the journey configures the command. Entering the
  // resolved status records the applications it was resolved with.
  apply(command, membership, { by, at }, data) {
    this.#reconcile(membership, at);
    if (!this.journey.allows(command, this.status)) {
      throw new IssueRuleError(
        `An issue that is ${this.journey.status(this.status).text.toLowerCase()} cannot be changed that way`,
      );
    }
    this.status = this.journey.resultOf(command);
    if (this.journey.isResolved(this.status)) {
      this.resolvedCaseRefs = membership.caseRefs;
    }
    this.#record(command.toUpperCase(), by, at, data);
  }

  // Owners come from the people who can be assigned; anyone else is refused
  // rather than silently dropped.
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
