// The dedupe process, as agreed with the BA and designer on 4 Dec. It is
// code, not configuration: the statuses, which actions each status offers,
// and what each command moves an issue to. Configuration only names how a
// status looks (the list's status column `labelsMap` and `classesMap`).
//
// There are three statuses. Contacting the customer is not one: it is
// recorded on the issue and can happen any number of times while the issue
// is in progress. Whether the customer has been contacted, and whether new
// applications have arrived since the issue was started, are worked out
// from the issue when it is read, never stored as a status.

export const IssueStatus = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  RESOLVED: "RESOLVED",
});

export const IssueCommand = Object.freeze({
  START: "start",
  CONTACT: "contact",
  RESOLVE: "resolve",
  REOPEN: "reopen",
});

// Each status's label and tag colour, used where configuration gives none.
const statuses = new Map(
  [
    [IssueStatus.NOT_STARTED, "Not started", "blue"],
    [IssueStatus.IN_PROGRESS, "In progress", "turquoise"],
    [IssueStatus.RESOLVED, "Resolved", "green"],
  ].map(([code, text, colour]) => [code, { code, text, colour }]),
);

// The buttons each status offers, in order. The first is the primary one.
const actions = {
  [IssueStatus.NOT_STARTED]: [{ text: "Start", command: IssueCommand.START }],
  [IssueStatus.IN_PROGRESS]: [
    { text: "Contact customer", command: IssueCommand.CONTACT },
    {
      text: "Resolve",
      command: IssueCommand.RESOLVE,
      variant: "secondary",
    },
  ],
  [IssueStatus.RESOLVED]: [{ text: "Re-open", command: IssueCommand.REOPEN }],
};

// Which statuses accept each command, and where it moves the issue. A
// command with no result status (contact) leaves the status as it is.
const commands = {
  [IssueCommand.START]: {
    allowedStatuses: [IssueStatus.NOT_STARTED],
    resultStatus: IssueStatus.IN_PROGRESS,
  },
  [IssueCommand.CONTACT]: {
    allowedStatuses: [IssueStatus.IN_PROGRESS],
    resultStatus: null,
  },
  [IssueCommand.RESOLVE]: {
    allowedStatuses: [IssueStatus.IN_PROGRESS],
    resultStatus: IssueStatus.RESOLVED,
  },
  [IssueCommand.REOPEN]: {
    allowedStatuses: [IssueStatus.RESOLVED],
    resultStatus: IssueStatus.IN_PROGRESS,
  },
};

export const dedupeProcess = Object.freeze({
  initialStatus: IssueStatus.NOT_STARTED,
  resolvedStatus: IssueStatus.RESOLVED,
  codes: Object.freeze([...statuses.keys()]),

  status(code) {
    return statuses.get(code) ?? { code, text: code, colour: "grey" };
  },

  isCommand(command) {
    return Object.hasOwn(commands, command);
  },

  allows(command, status) {
    return Boolean(commands[command]?.allowedStatuses.includes(status));
  },

  // The status the command leads to from `status`: the same status when the
  // command does not change it.
  resultOf(command, status) {
    return commands[command].resultStatus ?? status;
  },

  changesStatus(command) {
    return commands[command].resultStatus !== null;
  },

  actionsIn(status) {
    return actions[status] ?? [];
  },

  isResolved(status) {
    return status === IssueStatus.RESOLVED;
  },
});
