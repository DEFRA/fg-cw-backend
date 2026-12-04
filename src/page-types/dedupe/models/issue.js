import { IssueConflictError, IssueRuleError } from "./dedupe-errors.js";
import { IssueCommand, dedupeProcess } from "./dedupe-process.js";

// One issue on a dedupe page: the caseworker's progress through checking
// the live applications that share a key. The applications themselves belong
// to their cases; the issue holds only its own state, owner, the customer
// contacts made about it, the applications it had when it was started, and
// its history.
//
// Which commands each status accepts and where they lead are the process
// (`dedupeProcess`, code); the issue applies them and keeps the version
// checks and who can be assigned. An issue changes status only when a
// caseworker acts: a new application does not change it, and a resolved
// issue is re-opened by hand. Whether the customer has been contacted and
// which applications are new are worked out from what is stored, on read.
export class Issue {
  constructor({
    key,
    journey = dedupeProcess,
    status = journey.initialStatus,
    assignee = null,
    contacts = [],
    casesAtStart = null,
    history = [],
    version = 0,
  }) {
    this.key = key;
    this.journey = journey;
    this.status = status;
    this.assignee = assignee;
    this.contacts = contacts;
    this.casesAtStart = casesAtStart;
    this.history = history;
    this.version = version;
  }

  static notStarted(key) {
    return new Issue({ key });
  }

  get isResolved() {
    return this.journey.isResolved(this.status);
  }

  // The actions the issue's current status offers.
  get actions() {
    return this.journey.actionsIn(this.status);
  }

  // Derived, never stored: the customer has been contacted at least once.
  get contacted() {
    return this.contacts.length > 0;
  }

  // The most recent contact, or null.
  get lastContact() {
    return this.contacts.at(-1) ?? null;
  }

  // The contacts, newest first.
  get contactsNewestFirst() {
    return [...this.contacts].reverse();
  }

  // Derived, never stored: the given current applications that were not in
  // the issue when it was started. None before it is started.
  newCaseRefs(caseRefs) {
    if (!this.casesAtStart) return [];
    const atStart = new Set(this.casesAtStart);
    return caseRefs.filter((caseRef) => !atStart.has(caseRef));
  }

  assertVersion(expected) {
    if (expected !== undefined && expected !== this.version) {
      throw new IssueConflictError();
    }
  }

  #assertAllows(command) {
    if (!this.journey.allows(command, this.status)) {
      throw new IssueRuleError(
        `An issue that is ${this.journey.status(this.status).text.toLowerCase()} cannot be changed that way`,
      );
    }
  }

  // Moves the issue as the process says the command does. The assignee is
  // kept, including when a resolved issue is re-opened. Starting records
  // which applications the issue has, so later ones show as new.
  apply(command, { by, at }, { caseRefs } = {}) {
    this.#assertAllows(command);
    if (!this.journey.changesStatus(command)) {
      throw new IssueRuleError(`${command} does not change an issue's status`);
    }
    this.status = this.journey.resultOf(command, this.status);
    if (command === IssueCommand.START) {
      this.casesAtStart = [...(caseRefs ?? [])];
    }
    this.#record(command.toUpperCase(), by, at);
  }

  // Records a customer contact without changing the status. Allowed any
  // number of times while the issue is in progress.
  addContact(contact, { by, at, name }, expectedVersion) {
    this.assertVersion(expectedVersion);
    this.#assertAllows(IssueCommand.CONTACT);
    this.contacts.push({
      at,
      by: { id: by, name: name ?? null },
      crmId: contact.crmId,
      note: contact.note,
    });
    this.#record("CONTACT", by, at, { crmId: contact.crmId });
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
