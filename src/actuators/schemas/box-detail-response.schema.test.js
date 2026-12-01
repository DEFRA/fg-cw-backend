import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { toDetailDocument } from "../../events/event-detail.js";
import {
  inboxDetailResponseSchema,
  outboxDetailResponseSchema,
} from "./box-detail-response.schema.js";

const AT = "2026-06-16T10:00:00.000Z";

const HISTORY = [
  { kind: "attempt", at: AT, name: "Error", message: "", stack: null },
  { kind: "dead-lettered", at: null },
  { kind: "payload-edited", at: AT, by: "ada", note: "why", before: { a: 1 } },
  { kind: "redriven", at: AT, by: null },
  {
    kind: "purged",
    at: AT,
    by: "ada",
    reasonCode: "SENT_IN_ERROR",
    note: null,
  },
];

const aRow = (overrides = {}) => ({
  _id: new ObjectId("665f1c2e9a1b2c3d4e5f6a7b"),
  event: { id: "evt-1", data: { clientRef: "REF-1" } },
  payloadRevision: 2,
  publicationDate: AT,
  segregationRef: "GLD-9B2",
  eventType: "CaseCreate",
  refs: ["id:evt-1"],
  status: "DEAD_LETTER",
  completionAttempts: 5,
  claimedBy: null,
  claimExpiresAt: null,
  completionDate: null,
  expireAt: null,
  lastError: { name: "Error", message: "" },
  errorKey: "Error",
  history: HISTORY,
  ...overrides,
});

const BOXES = [
  [
    "inbox",
    inboxDetailResponseSchema,
    {
      eventTime: AT,
      messageId: "msg-1",
      type: "t",
      traceparent: "00-trace",
      source: "GAS",
    },
  ],
  ["outbox", outboxDetailResponseSchema, { target: "arn:some:topic" }],
];

const KASE = { workflowCode: "frps", caseRef: "ref-1", exists: false };

describe.each(BOXES)("the %s detail response", (box, schema, boxFields) => {
  const aDetail = (overrides = {}) => ({
    ...toDetailDocument(aRow(boxFields), 5, box),
    case: KASE,
    ...overrides,
  });

  it("names exactly the keys the detail serves", () => {
    expect(Object.keys(schema.describe().keys).sort()).toEqual(
      Object.keys(aDetail()).sort(),
    );
  });

  it("accepts every kind of history entry", () => {
    expect(schema.validate(aDetail()).error).toBeUndefined();
  });

  it("accepts a row nothing has happened to", () => {
    const { history, payloadRevision, ...row } = aRow(boxFields);
    const detail = {
      ...toDetailDocument({ ...row, status: "PUBLISHED" }, 5, box),
      case: null,
    };

    expect(schema.validate(detail).error).toBeUndefined();
  });

  it.each(["claimedBy", "lastError", "somethingNew"])(
    "refuses a %s",
    (field) => {
      expect(
        schema.validate(aDetail({ [field]: "x" })).error.message,
      ).toContain(field);
    },
  );

  it.each([
    "event",
    "maxAttempts",
    "payloadRevision",
    "payloadIsPlainJson",
    "history",
  ])("requires %s", (field) => {
    const { [field]: _, ...without } = aDetail();

    expect(schema.validate(without).error).toBeDefined();
  });

  it.each([
    ["a negative revision", { payloadRevision: -1 }],
    ["a fractional revision", { payloadRevision: 1.5 }],
    ["a non-boolean plain JSON flag", { payloadIsPlainJson: "yes" }],
    ["a deletion date that is not a date", { expireAt: "never" }],
    ["a projected date that is not a date", { purgeDeletionDate: "soon" }],
    ["a history that is not an array", { history: {} }],
    ["a case with no existence flag", { case: { caseRef: "ref-1" } }],
  ])("refuses %s", (_, overrides) => {
    expect(schema.validate(aDetail(overrides)).error).toBeDefined();
  });

  it("names PURGED among the statuses a row can hold", () => {
    expect(schema.describe().keys.status.flags.description).toContain("PURGED");
  });
});

describe("the detail response labels", () => {
  it("are InboxEventDetail and OutboxEventDetail", () => {
    expect(inboxDetailResponseSchema.describe().flags.label).toBe(
      "InboxEventDetail",
    );
    expect(outboxDetailResponseSchema.describe().flags.label).toBe(
      "OutboxEventDetail",
    );
  });
});
