import { InvalidDefinitionError } from "./dedupe-errors.js";

// The commands an issue understands, as in the prototype: Set to In
// progress, Contact customer, Completed and Re-open checks. What each one
// does to the cases is code (contact adds a note to every case); which
// statuses accept it and what it moves the issue to are configuration.
export const IssueCommand = Object.freeze({
  START: "start",
  CONTACT: "contact",
  COMPLETE: "complete",
  REOPEN: "reopen",
});

const commands = Object.values(IssueCommand);

const invalid = (location, message) => {
  throw new InvalidDefinitionError(
    `Invalid Clean the list configuration at ${location}: ${message}`,
  );
};

// The journey rules configured per grant: the statuses, the actions each
// status offers, and each command's allowedStatuses and resultStatus.
//
// Configuration is free-form (decision 2), so a journey is checked as a
// graph when it is compiled, which happens when a config version is built
// into a Workflow (decision 4). A journey that could strand an issue is
// refused before it is published.
export class IssueJourney {
  constructor({
    statuses,
    initialStatus,
    completedStatus,
    actions,
    commands: rules,
  }) {
    this.statuses = statuses;
    this.initialStatus = initialStatus;
    this.completedStatus = completedStatus;
    this.actions = actions;
    this.commands = rules;
  }

  static compile(config) {
    const journey = new IssueJourney({
      statuses: new Map(
        config.statuses.map(({ code, text, colour }) => [
          code,
          { code, text, colour },
        ]),
      ),
      initialStatus: config.initialStatus,
      completedStatus: config.completedStatus,
      actions: config.actions,
      commands: Object.fromEntries(
        commands.map((command) => [
          command,
          {
            allowedStatuses: config.commands[command].allowedStatuses,
            resultStatus: config.commands[command].resultStatus,
          },
        ]),
      ),
    });
    journey.#assertStatusesExist();
    journey.#assertActionsAllowed();
    journey.#assertEveryStatusHasAWayOut();
    journey.#assertCompletable();
    return journey;
  }

  #assertStatus(code, location) {
    if (!this.statuses.has(code)) {
      invalid(location, `${code} is not one of the statuses`);
    }
  }

  // Every status the journey names must be one of the defined statuses.
  #assertStatusesExist() {
    this.#assertStatus(this.initialStatus, "initialStatus");
    this.#assertStatus(this.completedStatus, "completedStatus");
    for (const [command, rule] of Object.entries(this.commands)) {
      rule.allowedStatuses.forEach((code, index) =>
        this.#assertStatus(code, `${command}.allowedStatuses[${index}]`),
      );
      this.#assertStatus(rule.resultStatus, `${command}.resultStatus`);
    }
    for (const code of Object.keys(this.actions)) {
      this.#assertStatus(code, `actions.${code}`);
    }
  }

  // An action offered in a status its command does not accept would be a
  // button that always fails.
  #assertActionsAllowed() {
    for (const [code, actions] of Object.entries(this.actions)) {
      actions.forEach(({ command }, index) => {
        if (!this.commands[command].allowedStatuses.includes(code)) {
          invalid(
            `actions.${code}[${index}]`,
            `${command} is offered but ${command}.allowedStatuses does not include ${code}`,
          );
        }
      });
    }
  }

  // Where each offered action leads from a status.
  #exits(code) {
    return (this.actions[code] ?? [])
      .map(({ command }) => this.commands[command].resultStatus)
      .filter((next) => next !== code);
  }

  // Only the completed status may be a dead end (a journey without
  // re-open). Every other status needs an action leading on.
  #assertEveryStatusHasAWayOut() {
    for (const code of this.statuses.keys()) {
      if (code !== this.completedStatus && !this.#exits(code).length) {
        invalid(
          `actions.${code}`,
          `${code} has no action leading out of it, so an issue could never leave it`,
        );
      }
    }
  }

  // Completed must be reachable from the initial status.
  #assertCompletable() {
    if (!this.#reachable(this.initialStatus).has(this.completedStatus)) {
      invalid(
        "actions",
        `${this.completedStatus} cannot be reached from ${this.initialStatus}`,
      );
    }
  }

  #reachable(from) {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length) {
      for (const next of this.#exits(queue.shift())) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen;
  }

  status(code) {
    return this.statuses.get(code) ?? { code, text: code, colour: "grey" };
  }

  allows(command, status) {
    return this.commands[command].allowedStatuses.includes(status);
  }

  resultOf(command) {
    return this.commands[command].resultStatus;
  }

  actionsIn(status) {
    return this.actions[status] ?? [];
  }

  isOffered(command) {
    return Object.values(this.actions).some((actions) =>
      actions.some((action) => action.command === command),
    );
  }

  isCompleted(status) {
    return status === this.completedStatus;
  }
}
