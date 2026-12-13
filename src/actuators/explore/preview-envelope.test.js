import { BSON } from "mongodb";
import { describe, expect, it } from "vitest";
import { valuesOf } from "../../common/raw-bson/bson-bytes.js";
import { startOf } from "../../common/raw-bson/document-start.js";
import {
  previewEnvelopeOf,
  previewOf,
  withPreviewAt,
} from "./preview-envelope.js";

const raw = (doc) => BSON.serialize(doc);

const elementsOf = (buf) =>
  BSON.deserialize(buf, { raw: false, promoteBuffers: false });

describe("previewEnvelopeOf", () => {
  it("holds the start's own bytes, then truncated, quotedKey, size and valueCount", () => {
    const record = raw({ _id: 1, name: "x".repeat(600), more: { a: 1 } });
    const start = startOf(record);
    const envelope = previewEnvelopeOf(record);
    const doc = BSON.deserialize(envelope, { raw: true }).doc;

    expect(Object.keys(elementsOf(envelope))).toEqual([
      "doc",
      "truncated",
      "quotedKey",
      "size",
      "valueCount",
    ]);
    expect(Buffer.from(doc)).toEqual(start.doc);
    expect(elementsOf(envelope)).toMatchObject({
      truncated: true,
      quotedKey: false,
      size: record.length,
      valueCount: valuesOf(record),
    });
    expect(envelope.readInt32LE(0)).toBe(envelope.length);
  });

  it("holds a record with nothing cut as its own bytes", () => {
    const record = raw({ _id: 1, a: [1, 2] });

    expect(
      Buffer.from(
        BSON.deserialize(previewEnvelopeOf(record), { raw: true }).doc,
      ),
    ).toEqual(record);
  });

  it("sends size and valueCount as Int32s", () => {
    const envelope = BSON.deserialize(previewEnvelopeOf(raw({ a: 1 })), {
      promoteValues: false,
    });

    expect(envelope.size).toBeInstanceOf(BSON.Int32);
    expect(envelope.valueCount).toBeInstanceOf(BSON.Int32);
  });
});

describe("withPreviewAt", () => {
  it("cuts only the field named, keeping every other element's bytes", () => {
    const inner = { _id: 3, text: "y".repeat(900) };
    const result = raw({ k: { a: 1 }, d: inner, i0: 2 });
    const sent = withPreviewAt(result, "d");

    expect(sent.readInt32LE(0)).toBe(sent.length);
    expect(BSON.deserialize(sent)).toMatchObject({
      k: { a: 1 },
      d: { truncated: true, size: raw(inner).length },
      i0: 2,
    });
    expect(BSON.deserialize(sent, { raw: true }).d).toEqual(
      previewEnvelopeOf(raw(inner)),
    );
  });

  it.each([
    ["missing", { k: 1 }],
    ["a list", { d: [1] }],
    ["text", { d: "x" }],
  ])("refuses a field that is %s", (_, doc) => {
    expect(() => withPreviewAt(raw(doc), "d")).toThrow(
      "Explore preview: no embedded document to cut",
    );
  });
});

describe("previewOf", () => {
  const record = raw({ _id: 1, d: { text: "z".repeat(9000) } });

  it("sends a record as read without a preview", () => {
    expect(previewOf(undefined)(record)).toBe(record);
  });

  it("sends a find's whole record as its envelope", () => {
    expect(previewOf(true)(record)).toEqual(previewEnvelopeOf(record));
  });

  it("sends an aggregate's field as its envelope, in place", () => {
    expect(previewOf({ field: "d" })(record)).toEqual(
      withPreviewAt(record, "d"),
    );
  });
});
