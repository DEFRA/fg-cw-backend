import { InvalidDefinitionError } from "./dedupe-errors.js";

// The commands an issue understands. What each one does to the cases is code
// (contact adds a note to every case); which statuses accept it and what it
// moves the issue to are the grant's configuration.
export const IssueCommand = Object.freeze({
  START: "start",
  CONTACT: "contact",
  RESOLVE: "resolve",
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
    resolvedStatus,
    recheckStatus,
    actions,
    commands: rules,
  }) {
    this.statuses = statuses;
    this.initialStatus = initialStatus;
    this.resolvedStatus = resolvedStatus;
    this.recheckStatus = recheckStatus;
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
      resolvedStatus: config.resolvedStatus,
      recheckStatus: config.recheckStatus,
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
    journey.#assertResolvable();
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
    this.#assertStatus(this.resolvedStatus, "resolvedStatus");
    this.#assertStatus(this.recheckStatus, "recheckStatus");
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

  // Only the resolved status may be a dead end. Recheck required, for
  // example, needs an action back to work.
  #assertEveryStatusHasAWayOut() {
    for (const code of this.statuses.keys()) {
      if (code !== this.resolvedStatus && !this.#exits(code).length) {
        invalid(
          `actions.${code}`,
          `${code} has no action leading out of it, so an issue could never leave it`,
        );
      }
    }
  }

  // Resolved must be reachable from the initial status, and from recheck,
  // which the system moves a resolved issue to when an application arrives.
  #assertResolvable() {
    for (const from of [this.initialStatus, this.recheckStatus]) {
      if (!this.#reachable(from).has(this.resolvedStatus)) {
        invalid(
          "actions",
          `${this.resolvedStatus} cannot be reached from ${from}`,
        );
      }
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

  isResolved(status) {
    return status === this.resolvedStatus;
  }
}
