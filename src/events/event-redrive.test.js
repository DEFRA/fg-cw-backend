import { beforeEach, describe, expect, it, vi } from "vitest";
import { Inbox } from "../cases/models/inbox.js";
import { Outbox } from "../cases/models/outbox.js";
import {
  claimEvents as claimInbox,
  updateDeadEvents as deadInbox,
  updateFailedEvents as failedInbox,
  redriveById as redriveInbox,
  updateResubmittedEvents as resubmittedInbox,
} from "../cases/repositories/inbox.repository.js";
import {
  claimEvents as claimOutbox,
  updateDeadEvents as deadOutbox,
  updateFailedEvents as failedOutbox,
  redriveById as redriveOutbox,
  updateResubmittedEvents as resubmittedOutbox,
} from "../cases/repositories/outbox.repository.js";
import { DEAD_LETTER, saveUpdate } from "./event-history.js";
import { REDRIVABLE_STATUSES, redriveConflict } from "./event-redrive.js";
import { anAttempt } from "../../test/fixtures/event-history.js";
import { db } from "../common/mongo-client.js";

vi.mock("../common/mongo-client.js");

const MAX_RETRIES = 5;
const ID = "665f1c2e9a1b2c3d4e5f6a7b";
const SEGREGATION_REF = "GLD-9B2";

// A minimal Mongo, so the repositories' real filters and updates run against
// a redriven document.
const OPERATORS = {
  $eq: (value, operand) => value === operand,
  $ne: (value, operand) => value !== operand,
  $lt: (value, operand) => value < operand,
  $lte: (value, operand) => value <= operand,
  $gte: (value, operand) => value >= operand,
  $in: (value, operand) => operand.includes(value),
  $nin: (value, operand) => !operand.includes(value),
};

const isOperatorObject = (condition) =>
  condition !== null &&
  typeof condition === "object" &&
  Object.keys(condition).length > 0 &&
  Object.keys(condition).every((key) => key in OPERATORS);

const matchesCondition = (value, condition) =>
  isOperatorObject(condition)
    ? Object.entries(condition).every(([operator, operand]) =>
        OPERATORS[operator](value, operand),
      )
    : value === condition;

// `_id` is dropped: ObjectIds compare by identity.
const matchesFilter = (doc, filter) => {
  const { _id, ...rest } = filter;

  return Object.entries(rest).every(([key, condition]) =>
    matchesCondition(doc[key], condition),
  );
};

const applyInc = (doc, increments) => {
  const result = { ...doc };

  for (const [key, delta] of Object.entries(increments ?? {})) {
    result[key] = (result[key] ?? 0) + delta;
  }

  return result;
};

const EXPRESSIONS = {
  $literal: (_, value) => value,
  $eq: (doc, [a, b]) => evaluate(doc, a) === evaluate(doc, b),
  $cond: (doc, [test, then, otherwise]) =>
    evaluate(doc, evaluate(doc, test) ? then : otherwise),
  $switch: (doc, { branches }) =>
    evaluate(doc, branches.find((branch) => evaluate(doc, branch.case)).then),
  $isArray: (doc, value) => Array.isArray(evaluate(doc, value)),
  $isNumber: (doc, value) => typeof evaluate(doc, value) === "number",
  $type: (doc, value) =>
    evaluate(doc, value) === undefined ? "missing" : "other",
  $concatArrays: (doc, arrays) =>
    arrays.flatMap((array) => evaluate(doc, array)),
  $add: (doc, values) =>
    values.reduce((sum, value) => sum + evaluate(doc, value), 0),
};

const isFieldPath = (expression) =>
  typeof expression === "string" && expression.startsWith("$");

const operatorOf = (expression) =>
  Object.keys(expression ?? {}).find((key) => key in EXPRESSIONS);

// The few aggregation expressions an update pipeline here uses.
const evaluate = (doc, expression) => {
  if (isFieldPath(expression)) {
    return doc[expression.slice(1)];
  }

  if (Array.isArray(expression)) {
    return expression.map((element) => evaluate(doc, element));
  }

  const operator = operatorOf(expression);

  return operator
    ? EXPRESSIONS[operator](doc, expression[operator])
    : expression;
};

const applyStage = (doc, { $set }) => ({
  ...doc,
  ...Object.fromEntries(
    Object.entries($set).map(([key, value]) => [key, evaluate(doc, value)]),
  ),
});

const applyPush = (doc, push) =>
  push
    ? { ...doc, history: [...(doc.history ?? []), ...push.history.$each] }
    : doc;

const applyUpdate = (doc, update) =>
  Array.isArray(update)
    ? update.reduce(applyStage, doc)
    : applyPush(
        applyInc({ ...doc, ...update.$set }, update.$inc),
        update.$push,
      );

const capture = async (method, run, resolved = null) => {
  const spy = vi.fn().mockResolvedValue(resolved);
  db.collection.mockReturnValue({ [method]: spy });

  await run();

  return spy.mock.calls.at(-1);
};

const aDeadLetter = () => ({
  status: "DEAD_LETTER",
  completionAttempts: MAX_RETRIES,
  claimedBy: null,
  claimExpiresAt: null,
  segregationRef: SEGREGATION_REF,
});

const aDeadLetterWithHistory = () => ({
  ...aDeadLetter(),
  history: [
    ...Array.from({ length: MAX_RETRIES }, () =>
      anAttempt("before the redrive"),
    ),
    { kind: "dead-lettered", at: "2026-06-16T10:04:00.000Z" },
  ],
  lastError: { name: "TypeError", message: "before the redrive" },
});

const INBOX_PROPS = {
  source: "GAS",
  event: { time: "2026-06-16T10:00:00.000Z" },
  segregationRef: SEGREGATION_REF,
};

const OUTBOX_PROPS = {
  target: "arn:aws:sns:eu-west-2:000000000000:topic.fifo",
  event: { time: "2026-06-16T10:00:00.000Z" },
  segregationRef: SEGREGATION_REF,
};

const failWithModel = (Model, doc, props) => {
  const model = Model.fromDocument({ ...props, ...doc });

  model.markAsFailed(new Error("boom"));

  return applyUpdate(doc, saveUpdate(model.save));
};

// The attempts of the life the newest redrive opened.
const attemptsSinceRedrive = ({ history }) =>
  history
    .slice(history.findLastIndex(({ kind }) => kind === "redriven") + 1)
    .filter(({ kind }) => kind === "attempt");

const BOXES = [
  {
    name: "inbox",
    redrive: () => redriveInbox(ID, { by: "ada" }),
    claim: () => claimInbox("claim-token", SEGREGATION_REF, 1),
    resubmitted: resubmittedInbox,
    failed: failedInbox,
    dead: deadInbox,
    fail: (doc) => failWithModel(Inbox, doc, INBOX_PROPS),
  },
  {
    name: "outbox",
    redrive: () => redriveOutbox(ID, { by: "ada" }),
    claim: () => claimOutbox("claim-token", SEGREGATION_REF),
    resubmitted: resubmittedOutbox,
    failed: failedOutbox,
    dead: deadOutbox,
    fail: (doc) => failWithModel(Outbox, doc, OUTBOX_PROPS),
  },
];

describe.each(BOXES)("redrive invariants ($name)", (box) => {
  let redriveFilter;
  let redriveDoc;
  let claimFilter;
  let resubmittedFilter;
  let resubmittedUpdate;
  let deadFilter;
  let failedFilter;
  let failedUpdate;

  beforeEach(async () => {
    [redriveFilter, redriveDoc] = await capture("updateOne", box.redrive, {
      matchedCount: 0,
    });
    [claimFilter] = await capture("findOneAndUpdate", box.claim);
    [resubmittedFilter, resubmittedUpdate] = await capture(
      "updateMany",
      box.resubmitted,
    );
    [deadFilter] = await capture("updateMany", box.dead);
    [failedFilter, failedUpdate] = await capture("updateMany", box.failed);
  });

  it("only matches a redrivable row, so a concurrent change loses cleanly", () => {
    expect(redriveFilter.status).toEqual({ $in: REDRIVABLE_STATUSES });
    expect(matchesFilter(aDeadLetter(), redriveFilter)).toBe(true);
    expect(
      matchesFilter({ ...aDeadLetter(), status: "COMPLETED" }, redriveFilter),
    ).toBe(false);
  });

  it("matches a PURGED row too", () => {
    expect(
      matchesFilter({ ...aDeadLetter(), status: "PURGED" }, redriveFilter),
    ).toBe(true);
  });

  it("leaves the row RESUBMITTED with its attempts reset to 0", () => {
    const redriven = applyUpdate(aDeadLetter(), redriveDoc);

    expect(redriven.status).toBe("RESUBMITTED");
    expect(redriven.completionAttempts).toBe(0);
  });

  it("releases any claim", () => {
    const redriven = applyUpdate(aDeadLetter(), redriveDoc);

    expect(redriven.claimedBy).toBeNull();
    expect(redriven.claimExpiresAt).toBeNull();
  });

  it("clears any deletion deadline, so a row in flight cannot be deleted", () => {
    const redriven = applyUpdate(
      { ...aDeadLetter(), expireAt: new Date("2026-12-16T10:00:00.000Z") },
      redriveDoc,
    );

    expect(redriveDoc[0].$set.expireAt).toBeNull();
    expect(redriven.expireAt).toBeNull();
  });

  it("appends to the history, keeping the attempts before it", () => {
    const row = aDeadLetterWithHistory();
    const redriven = applyUpdate(row, redriveDoc);

    expect(redriven.completionAttempts).toBe(0);
    expect(redriven.history).toEqual([
      ...row.history,
      { kind: "redriven", at: expect.any(String), by: "ada" },
    ]);
  });

  it("starts the history of a row that has none", () => {
    expect(applyUpdate(aDeadLetter(), redriveDoc).history).toEqual([
      { kind: "redriven", at: expect.any(String), by: "ada" },
    ]);
  });

  it("counts the first failure after a redrive as one attempt since it", () => {
    const redriven = applyUpdate(
      applyUpdate(aDeadLetterWithHistory(), redriveDoc),
      resubmittedUpdate,
    );

    const failed = box.fail(redriven);

    expect(failed.completionAttempts).toBe(1);
    expect(attemptsSinceRedrive(failed)).toMatchObject([{ message: "boom" }]);
  });

  it("keeps lastError - the record of why it died", () => {
    const lastError = { name: "TypeError", message: "boom" };
    const redriven = applyUpdate({ ...aDeadLetter(), lastError }, redriveDoc);

    expect(redriven.lastError).toEqual(lastError);
  });

  it("survives the next poll tick and is claimable", () => {
    const redriven = applyUpdate(aDeadLetter(), redriveDoc);

    expect(matchesFilter(redriven, resubmittedFilter)).toBe(true);

    const published = applyUpdate(redriven, resubmittedUpdate);

    expect(published.status).toBe("PUBLISHED");
    expect(published.completionAttempts).toBe(0);
    expect(matchesFilter(published, deadFilter)).toBe(false);
    expect(matchesFilter(published, claimFilter)).toBe(true);
  });

  it("would be unclaimable if the redrive left completionAttempts alone", () => {
    const withoutReset = [
      { $set: { ...redriveDoc[0].$set, completionAttempts: MAX_RETRIES } },
    ];
    const redriven = applyUpdate(aDeadLetter(), withoutReset);
    const published = applyUpdate(redriven, resubmittedUpdate);

    expect(published.completionAttempts).toBe(MAX_RETRIES);
    expect(matchesFilter(published, deadFilter)).toBe(true);
    expect(matchesFilter(published, claimFilter)).toBe(false);
  });

  it.each([
    ["no history", aDeadLetter],
    ["a history", aDeadLetterWithHistory],
  ])(
    "gives a redriven row with %s the same number of fresh attempts as a new one, and the counter and the history agree",
    (_, aRow) => {
      let doc = applyUpdate(applyUpdate(aRow(), redriveDoc), resubmittedUpdate);
      let attempts = 0;

      while (matchesFilter(doc, claimFilter) && attempts < 100) {
        attempts += 1;

        doc = box.fail(doc);

        expect(matchesFilter(doc, failedFilter)).toBe(true);
        doc = applyUpdate(doc, failedUpdate);
        doc = applyUpdate(doc, resubmittedUpdate);

        if (matchesFilter(doc, deadFilter)) {
          doc = { ...doc, status: "DEAD_LETTER" };
        }
      }

      expect(attempts).toBe(MAX_RETRIES);
      expect(doc.status).toBe("DEAD_LETTER");
      expect(doc.completionAttempts).toBe(MAX_RETRIES);
      expect(attemptsSinceRedrive(doc)).toHaveLength(MAX_RETRIES);
    },
  );
});

describe("redrivable statuses", () => {
  it("is DEAD_LETTER and PURGED - an operator may change their mind", () => {
    expect(REDRIVABLE_STATUSES).toEqual(["DEAD_LETTER", "PURGED"]);
  });

  it("is a wider idea than DEAD_LETTER, which means 'needs attention'", () => {
    expect(REDRIVABLE_STATUSES).toContain(DEAD_LETTER);
    expect(DEAD_LETTER).toBe("DEAD_LETTER");
  });
});

describe("redriveConflict", () => {
  it("is a 409", () => {
    expect(redriveConflict("Inbox", ID, "COMPLETED").output.statusCode).toBe(
      409,
    );
  });

  it("puts the current status in the body", () => {
    expect(
      redriveConflict("Inbox", ID, "COMPLETED").output.payload.status,
    ).toBe("COMPLETED");
  });

  it("names the box, the id and the blocking status in the message", () => {
    const message = redriveConflict("Outbox", ID, "PUBLISHED").output.payload
      .message;

    expect(message).toContain("Outbox");
    expect(message).toContain(ID);
    expect(message).toContain("PUBLISHED");
    expect(message).toContain(DEAD_LETTER);
  });

  it("says the row is not redrivable, naming both statuses that are", () => {
    const message = redriveConflict("Inbox", ID, "COMPLETED").output.payload
      .message;

    expect(message).toBe(
      `Inbox event "${ID}" is COMPLETED, not redrivable (DEAD_LETTER or PURGED)`,
    );
  });
});
