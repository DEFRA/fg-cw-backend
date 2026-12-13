import { BSON } from "mongodb";
import {
  checkFilter,
  checkPipeline,
  checkProjection,
  isPlain,
  refuse,
} from "./allowlist.js";
import { exploreCollectionOf } from "./collections.js";
import { READ_DEPTH, READ_LIMIT, READ_SKIP } from "./limits.js";

// The checks Caseworking makes of one Explore read, whatever GAS sends,
// after the protocol and the body's own schema (fg-gas-backend's
// explore-query-contract.md, section 3): the collection it reads, its caps,
// its operators, and the index it reads through. A read that passes is
// returned as the driver takes it.

const MONGO_FIELDS = ["filter", "pipeline", "projection", "sort", "hint"];
const ID_KEY = Object.freeze({ _id: 1 });
const NUMBERS = new Set(["Int32", "Double"]);

const isWithin = (value, least, most) =>
  value === undefined || (value >= least && value <= most);

const checkLimits = ({ limit, skip }) => {
  if (!isWithin(limit, 1, READ_LIMIT) || !isWithin(skip, 0, READ_SKIP)) {
    refuse("LIMITS");
  }
};

// How deep the JSON nests, read without recursing: what the EJSON reader
// and the walk then recurse through is bounded.
const depthOf = (value) => {
  let deepest = 0;
  const toRead = [[value, 1]];

  while (toRead.length && deepest <= READ_DEPTH) {
    const [inner, depth] = toRead.pop();

    if (inner !== null && typeof inner === "object") {
      deepest = Math.max(deepest, depth);
      Object.values(inner).forEach((item) => toRead.push([item, depth + 1]));
    }
  }

  return deepest;
};

const deserialized = (value) => {
  if (depthOf(value) > READ_DEPTH) {
    refuse("INVALID");
  }

  try {
    return BSON.EJSON.deserialize(value, { relaxed: false });
  } catch {
    return refuse("INVALID");
  }
};

const fromEjson = (body) =>
  Object.fromEntries(
    MONGO_FIELDS.filter((field) => body[field] !== undefined).map((field) => [
      field,
      deserialized(body[field]),
    ]),
  );

const checkOperators = ({ filter, projection, pipeline }) => {
  if (filter) {
    checkFilter(filter);
  }

  if (projection) {
    checkProjection(projection);
  }

  if (pipeline) {
    checkPipeline(pipeline);
  }
};

// EJSON can read a whole field as one value, such as `{ "$date": ... }`.
const checkShapes = (mongo) => {
  const isDocument = ([field, value]) =>
    field === "pipeline" ? Array.isArray(value) : isPlain(value);

  if (!Object.entries(mongo).every(isDocument)) {
    refuse("INVALID");
  }
};

// A hint and a sort are compared with an index (section 3, rules 4 and 5)
// key by key, in order, each direction read as a number: as text, or any
// other type, it is none.
const directionOf = (value) => {
  if (typeof value === "number") {
    return value;
  }

  if (value?._bsontype === "Long") {
    return value.toNumber();
  }

  return NUMBERS.has(value?._bsontype) ? value.valueOf() : Number.NaN;
};

// Whether `asked` holds exactly `keys`, in their order, each direction
// `sign` times the listed one (1 as listed, -1 all reversed).
const matchesInOrder = (asked, keys, sign) => {
  const askedKeys = Object.entries(asked);

  return (
    askedKeys.length === keys.length &&
    askedKeys.every(
      ([name, direction], at) =>
        name === keys[at][0] && directionOf(direction) === sign * keys[at][1],
    )
  );
};

// A sort an index answers in order: its last keys, in its order, with every
// direction as in the index or every direction reversed.
const isSortOf = (sort, index) => {
  const keys = Object.entries(index);
  const length = Object.keys(sort).length;

  if (length === 0 || length > keys.length) {
    return false;
  }

  const last = keys.slice(keys.length - length);

  return matchesInOrder(sort, last, 1) || matchesInOrder(sort, last, -1);
};

// The allowed index the read names, as listed; none only on a collection
// small enough to read without one.
const checkHint = (hint, collection) => {
  if (hint === undefined) {
    return collection.scan ? undefined : refuse("HINT");
  }

  const named = [ID_KEY, ...collection.indexes].find((index) =>
    matchesInOrder(hint, Object.entries(index), 1),
  );

  return named ?? refuse("HINT");
};

// A sort only as the hinted index answers it in order.
const checkSort = (sort, index) => {
  if (sort !== undefined && !(index && isSortOf(sort, index))) {
    refuse("SORT");
  }
};

const withLimitStage = (pipeline, limit) =>
  pipeline && [...pipeline, { $limit: limit }];

// The read as the driver runs it, or a QueryRefused naming its code.
export const checkQuery = (body) => {
  const collection =
    exploreCollectionOf(body.collection) ?? refuse("COLLECTION");

  checkLimits(body);

  const mongo = fromEjson(body);

  checkOperators(mongo);
  checkShapes(mongo);

  // The schema forbids a hint on estimatedDocumentCount, so a count at once
  // passes only on a collection small enough to read without an index.
  const hint = checkHint(mongo.hint, collection);

  checkSort(mongo.sort, hint);

  return {
    collection: body.collection,
    op: body.op,
    filter: mongo.filter,
    pipeline: withLimitStage(mongo.pipeline, body.limit),
    projection: mongo.projection,
    sort: mongo.sort,
    hint,
    skip: body.skip,
    limit: body.limit,
    preview: body.preview,
  };
};
