import { elementsOf, valuesOf } from "../../common/raw-bson/bson-bytes.js";
import { startOf } from "../../common/raw-bson/document-start.js";

// A record's preview, cut here from its stored bytes so a page of previews
// never sends whole records (fg-gas-backend's explore-query-contract.md,
// "Previews"). The envelope is built as bytes: the record is never decoded.

const OBJECT = 0x03;
const BOOLEAN = 0x08;
const INT32 = 0x10;
const INT32_BYTES = 4;

const elementOf = (type, name, value) =>
  Buffer.concat([Buffer.of(type), Buffer.from(`${name}\0`, "utf8"), value]);

const int32Of = (value) => {
  const buf = Buffer.alloc(INT32_BYTES);

  buf.writeInt32LE(value);

  return buf;
};

const documentOf = (elements) => {
  const size = Buffer.alloc(INT32_BYTES);
  const doc = Buffer.concat([size, ...elements, Buffer.of(0)]);

  doc.writeInt32LE(doc.length);

  return doc;
};

// { doc, truncated, quotedKey, size, valueCount }, in that order.
export const previewEnvelopeOf = (buf) => {
  const { doc, cut, quotedKey = false } = startOf(buf);

  return documentOf([
    elementOf(OBJECT, "doc", doc),
    elementOf(BOOLEAN, "truncated", Buffer.of(cut ? 1 : 0)),
    elementOf(BOOLEAN, "quotedKey", Buffer.of(quotedKey ? 1 : 0)),
    elementOf(INT32, "size", int32Of(buf.length)),
    elementOf(INT32, "valueCount", int32Of(valuesOf(buf))),
  ]);
};

// The record with its top-level embedded document `field` replaced, in
// place, by that document's preview envelope; every other element as stored.
export const withPreviewAt = (buf, field) => {
  const element = elementsOf(buf).find(({ name }) => name === field);

  if (element?.type !== OBJECT) {
    throw new Error("Explore preview: no embedded document to cut");
  }

  return documentOf([
    buf.subarray(INT32_BYTES, element.start),
    previewEnvelopeOf(buf.subarray(element.start, element.end)),
    buf.subarray(element.end, buf.length - 1),
  ]);
};

// How a record is sent: as read, or as its preview (`true` on a find, the
// whole record; `{ field }` on an aggregate, that field's document).
export const previewOf = (preview) => {
  if (!preview) {
    return (buf) => buf;
  }

  return preview === true
    ? previewEnvelopeOf
    : (buf) => withPreviewAt(buf, preview.field);
};
