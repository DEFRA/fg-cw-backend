// Domain errors carry no HTTP meaning; the use cases decide how to report them.

// A request the rules refuse, such as completing an issue that is not started.
export class IssueRuleError extends Error {
  constructor(message, field = null) {
    super(message);
    this.name = "IssueRuleError";
    this.field = field;
  }
}

// Someone else changed the issue after the caseworker loaded it.
export class IssueConflictError extends Error {
  constructor() {
    super(
      "This issue has been changed by someone else. Check it and try again.",
    );
    this.name = "IssueConflictError";
  }
}

export class InvalidDefinitionError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidDefinitionError";
  }
}
