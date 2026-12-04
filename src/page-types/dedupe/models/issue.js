import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";
import { dedupeProcess } from "./dedupe-process.js";

// One issue on a dedupe page: the caseworker's progress through checking
// the live applications that share a key. The applications themselves belong
// to their cases; the issue holds only its own state, owner and history.
//
// Which commands each status accepts and where they lead are the journey
// (`dedupeProcess`, code); the issue applies them and keeps the version
// checks and who can be assigned. As in the
// prototype, an issue changes status only when a caseworker acts: a new
// application does not change it, and a completed issue is re-opened by
// hand.
export class Issue {
  constructor({
    key,
    journey = dedupeProcess,
    status = journey.initialStatus,
    assignee = null,
    history = [],
    version = 0,
  }) {
    this.key = key;
    this.journey = journey;
    this.status = status;
    this.assignee = assignee;
    this.history = history;
    this.version = version;
  }

  static notStarted(key) {
    return new Issue({ key });
  }

  get isCompleted() {
    return this.journey.isCompleted(this.status);
  }

  // The actions the issue's current status offers.
  get actions() {
    return this.journey.actionsIn(this.status);
  }

  assertVersion(expected) {
    if (expected !== undefined && expected !== this.version) {
      throw new IssueConflictError();
    }
  }

  // Moves the issue as the journey says the command does. The assignee is
  // kept, including when a completed issue is re-opened.
  apply(command, { by, at }, data) {
    if (!this.journey.allows(command, this.status)) {
      throw new IssueRuleError(
        `An issue that is ${this.journey.status(this.status).text.toLowerCase()} cannot be changed that way`,
      );
    }
    this.status = this.journey.resultOf(command);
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
