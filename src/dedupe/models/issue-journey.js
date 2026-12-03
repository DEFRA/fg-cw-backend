// The Clean the list process, as in Chas's prototype. It is code, not
// configuration: the statuses, which actions each status offers, and what
// each command moves a group to. Configuration only names how a status
// looks (the list's status column `labelsMap` and `classesMap`).

export const IssueStatus = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  CONTACTED_CUSTOMER: "CONTACTED_CUSTOMER",
  COMPLETED: "COMPLETED",
});

export const IssueCommand = Object.freeze({
  START: "start",
  CONTACT: "contact",
  COMPLETE: "complete",
  REOPEN: "reopen",
});

// Each status's prototype label and tag colour, used where configuration
// gives none.
const statuses = new Map(
  [
    [IssueStatus.NOT_STARTED, "Not started", "blue"],
    [IssueStatus.IN_PROGRESS, "In progress", "turquoise"],
    [IssueStatus.CONTACTED_CUSTOMER, "Contacted customer", "yellow"],
    [IssueStatus.COMPLETED, "Completed", "green"],
  ].map(([code, text, colour]) => [code, { code, text, colour }]),
);

// The buttons each status offers, in order. The first is the primary one.
const actions = {
  [IssueStatus.NOT_STARTED]: [
    { text: "Set to In progress", command: IssueCommand.START },
  ],
  [IssueStatus.IN_PROGRESS]: [
    { text: "Contact customer", command: IssueCommand.CONTACT },
    {
      text: "Completed",
      command: IssueCommand.COMPLETE,
      variant: "secondary",
    },
  ],
  [IssueStatus.CONTACTED_CUSTOMER]: [
    { text: "Completed", command: IssueCommand.COMPLETE },
  ],
  [IssueStatus.COMPLETED]: [
    { text: "Re-open checks", command: IssueCommand.REOPEN },
  ],
};

// Which statuses accept each command, and where it moves the group.
const commands = {
  [IssueCommand.START]: {
    allowedStatuses: [IssueStatus.NOT_STARTED],
    resultStatus: IssueStatus.IN_PROGRESS,
  },
  [IssueCommand.CONTACT]: {
    allowedStatuses: [IssueStatus.IN_PROGRESS],
    resultStatus: IssueStatus.CONTACTED_CUSTOMER,
  },
  [IssueCommand.COMPLETE]: {
    allowedStatuses: [IssueStatus.IN_PROGRESS, IssueStatus.CONTACTED_CUSTOMER],
    resultStatus: IssueStatus.COMPLETED,
  },
  [IssueCommand.REOPEN]: {
    allowedStatuses: [IssueStatus.COMPLETED],
    resultStatus: IssueStatus.IN_PROGRESS,
  },
};

export const issueJourney = Object.freeze({
  initialStatus: IssueStatus.NOT_STARTED,
  completedStatus: IssueStatus.COMPLETED,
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

  resultOf(command) {
    return commands[command].resultStatus;
  },

  actionsIn(status) {
    return actions[status] ?? [];
  },

  isCompleted(status) {
    return status === IssueStatus.COMPLETED;
  },
});
