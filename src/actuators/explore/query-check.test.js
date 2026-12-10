import { BSON, Decimal128, Int32, Long, ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { QueryRefused } from "./allowlist.js";
import { checkQuery } from "./query-check.js";

const ejson = (value) => BSON.EJSON.serialize(value, { relaxed: false });

const CASES_TIME_LINE = { createdAt: -1, _id: -1 };
const CASES_LINE = { workflowCode: 1, createdAt: -1, _id: -1 };
const CASES_REFS = { refs: 1, createdAt: -1, _id: -1 };

const find = (overrides = {}) => ({
  collection: "cases",
  op: "find",
  filter: {},
  hint: CASES_LINE,
  limit: 10,
  ...overrides,
});

const count = (overrides = {}) => ({
  collection: "cases",
  op: "countDocuments",
  filter: {},
  hint: CASES_LINE,
  limit: 5001,
  ...overrides,
});

const aggregate = (pipeline, overrides = {}) => ({
  collection: "cases",
  op: "aggregate",
  pipeline,
  hint: { _id: 1 },
  limit: 50,
  ...overrides,
});

const refusalOf = (body) => {
  try {
    checkQuery(body);

    return null;
  } catch (error) {
    if (error instanceof QueryRefused) {
      return error.code;
    }

    throw error;
  }
};

// Each refused operator, as a filter, a projection and a pipeline would
// carry it, at depth 0, inside `$and` and inside a stage.
const REFUSED = [
  ["$where", "this.a == 1"],
  ["$expr", { $eq: ["$a", 1] }],
  ["$function", { body: "function() {}", args: [], lang: "js" }],
  ["$accumulator", { init: "function() {}" }],
  ["$lookup", { from: "users", as: "u" }],
  ["$unionWith", { coll: "users" }],
  ["$graphLookup", { from: "users" }],
  ["$out", "users"],
  ["$merge", { into: "users" }],
  ["$group", { _id: "$a", n: { $sum: 1 } }],
  ["$exists", true],
  ["$limit", 1],
  ["$eq", 1],
  ["$ne", 1],
  ["$gt", 1],
  ["$nin", [1]],
  ["$not", { $lt: 1 }],
  ["$elemMatch", { a: 1 }],
  ["$text", { $search: "x" }],
  ["$jsonSchema", {}],
  ["$comment", "x"],
  ["$sample", { size: 1 }],
  ["$set", { a: 1 }],
  ["$addFields", { a: 1 }],
  ["$facet", {}],
  ["$documents", []],
  ["$cond", [true, 1, 0]],
  ["$setField", { field: "a", input: "$$ROOT", value: 1 }],
  ["$unsetField", { field: "a", input: "$$ROOT" }],
  ["$meta", "textScore"],
  ["$slice", 1],
];

const FILTER_PLACES = [
  ["at depth 0", (op, value) => ({ [op]: value })],
  ["inside $and", (op, value) => ({ $and: [{ [op]: value }] })],
  ["on a path", (op, value) => ({ caseRef: { [op]: value } })],
  [
    "deep inside $or and $nor",
    (op, value) => ({ $or: [{ $nor: [{ caseRef: { [op]: value } }] }] }),
  ],
  [
    "inside an $in value",
    (op, value) => ({ caseRef: { $in: [{ [op]: value }] } }),
  ],
];

const PROJECTION_PLACES = [
  ["at depth 0", (op, value) => ({ [op]: value })],
  ["on a path", (op, value) => ({ caseRef: { [op]: value } })],
  ["nested", (op, value) => ({ a: { b: [{ [op]: value }] } })],
];

const PIPELINE_PLACES = [
  ["as a stage", (op, value) => [{ [op]: value }]],
  ["inside $match", (op, value) => [{ $match: { [op]: value } }]],
  [
    "inside $match's $and",
    (op, value) => [{ $match: { $and: [{ [op]: value }] } }],
  ],
  ["inside $project", (op, value) => [{ $project: { a: { [op]: value } } }]],
  [
    "inside $replaceWith",
    (op, value) => [{ $replaceWith: { d: "$$ROOT", a: { [op]: value } } }],
  ],
  [
    "inside an expression",
    (op, value) => [{ $project: { a: { $sum: [{ [op]: value }] } } }],
  ],
  ["beside a stage", (op, value) => [{ $match: {}, [op]: value }]],
];

const casesOf = (places) =>
  REFUSED.flatMap(([op, value]) =>
    places.map(([where, place]) => [op, where, place(op, value)]),
  );

describe("checkQuery: the allowlist", () => {
  it.each(casesOf(FILTER_PLACES))(
    "refuses %s in a filter %s",
    (_op, _where, filter) => {
      expect(refusalOf(find({ filter }))).toBe("OPERATOR");
      expect(refusalOf(count({ filter }))).toBe("OPERATOR");
    },
  );

  it.each(casesOf(PROJECTION_PLACES))(
    "refuses %s in a projection %s",
    (_op, _where, projection) => {
      expect(refusalOf(find({ projection }))).toBe("OPERATOR");
    },
  );

  it.each(casesOf(PIPELINE_PLACES))(
    "refuses %s in a pipeline %s",
    (_op, _where, pipeline) => {
      expect(refusalOf(aggregate(pipeline))).toBe("OPERATOR");
    },
  );

  describe("$regex, in both its forms, and code", () => {
    const VALUES = [
      ["a legacy $regex", { $regex: "Sentinel", $options: "i" }],
      ["a lone $regex", { $regex: "Sentinel" }],
      [
        "a $regularExpression",
        { $regularExpression: { pattern: "Sentinel", options: "i" } },
      ],
      ["code", { $code: "function() { return true; }" }],
      ["code with scope", { $code: "function() {}", $scope: {} }],
      ["a DBRef", { $ref: "users", $id: 1 }],
    ];

    it.each(VALUES)("refuses %s as a filter value", (_, value) => {
      expect(refusalOf(find({ filter: { caseRef: value } }))).toBe("OPERATOR");
      expect(
        refusalOf(find({ filter: { $and: [{ caseRef: { $in: [value] } }] } })),
      ).toBe("OPERATOR");
    });

    it.each(VALUES)("refuses %s as a whole filter", (_, value) => {
      expect(refusalOf(find({ filter: value }))).toBe("OPERATOR");
    });

    it.each(VALUES)("refuses %s in a projection or pipeline", (_, value) => {
      expect(refusalOf(find({ projection: { a: value } }))).toBe("OPERATOR");
      expect(refusalOf(aggregate([{ $match: { caseRef: value } }]))).toBe(
        "OPERATOR",
      );
      expect(refusalOf(aggregate([{ $project: { a: value } }]))).toBe(
        "OPERATOR",
      );
    });

    it("refuses a malformed $regex as EJSON", () => {
      expect(refusalOf(find({ filter: { caseRef: { $regex: 1 } } }))).toBe(
        "INVALID",
      );
    });
  });

  describe("variables", () => {
    it.each(["$$NOW", "$$CLUSTER_TIME", "$$CURRENT", "$$REMOVE", "$$root"])(
      "refuses %s in an expression place",
      (variable) => {
        expect(refusalOf(find({ projection: { a: variable } }))).toBe(
          "OPERATOR",
        );
        expect(
          refusalOf(find({ projection: { a: { $bsonSize: variable } } })),
        ).toBe("OPERATOR");
        expect(refusalOf(aggregate([{ $replaceWith: variable }]))).toBe(
          "OPERATOR",
        );
        expect(
          refusalOf(aggregate([{ $project: { a: { $size: variable } } }])),
        ).toBe("OPERATOR");
        expect(
          refusalOf(
            aggregate([
              { $replaceWith: { a: { $sum: [1, { $max: [variable] }] } } },
            ]),
          ),
        ).toBe("OPERATOR");
      },
    );

    it("takes $$ROOT and field paths in expression places", () => {
      expect(
        refusalOf(
          find({
            projection: { a: 1, s: { $bsonSize: "$$ROOT" }, r: "$$ROOT" },
          }),
        ),
      ).toBeNull();
      expect(
        refusalOf(aggregate([{ $replaceWith: { d: "$$ROOT", f: "$a.b" } }])),
      ).toBeNull();
    });

    it("reads a filter's strings as values, whatever they start with", () => {
      expect(
        refusalOf(
          find({ filter: { caseRef: { $in: ["$$NOW", "$where", "$a"] } } }),
        ),
      ).toBeNull();
    });
  });

  describe("each operator on the list, in its place", () => {
    const OID = { $oid: "6741a0c2e4b0f1a2b3c4d5e6" };
    const DATE = { $date: { $numberLong: "1767225600000" } };

    it("takes every filter operator, in find, count and a $match", () => {
      const filter = {
        $and: [
          { workflowCode: { $in: ["a", null] } },
          { createdAt: { $gte: DATE, $lte: DATE } },
          {
            $or: [
              { createdAt: { $lt: DATE } },
              { createdAt: DATE, _id: { $lt: OID } },
            ],
          },
          { $nor: [{ createdAt: { $lt: DATE } }] },
        ],
      };

      expect(refusalOf(find({ filter }))).toBeNull();
      expect(refusalOf(count({ filter }))).toBeNull();
      expect(refusalOf(aggregate([{ $match: filter }]))).toBeNull();
    });

    it("takes the documents fetch's pipeline", () => {
      const pipeline = [
        { $match: { _id: { $in: [OID] } } },
        { $replaceWith: { d: "$$ROOT", i0: { $literal: {} } } },
        {
          $project: {
            d: 1,
            n: { $size: "$d.phases" },
            s: { $sum: "$d.x" },
            lo: { $min: "$d.x" },
            hi: { $max: "$d.x" },
          },
        },
        { $unwind: { path: "$d.phases", includeArrayIndex: "i0" } },
        {
          $unwind: {
            path: "$d.phases.stages",
            includeArrayIndex: "i1",
            preserveNullAndEmptyArrays: true,
          },
        },
        { $unwind: "$d.x" },
        { $match: { $or: [{ i0: 1 }, { i0: null }] } },
      ];

      expect(refusalOf(aggregate(pipeline))).toBeNull();
    });

    it.each(["$and", "$or", "$nor", "$in", "$lt", "$lte", "$gte"])(
      "refuses the filter operator %s in a projection or an expression",
      (op) => {
        expect(refusalOf(find({ projection: { a: { [op]: [1] } } }))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ $project: { a: { [op]: [1] } } }]))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ [op]: [1] }]))).toBe("OPERATOR");
      },
    );

    it.each(["$size", "$sum", "$min", "$max", "$literal"])(
      "refuses the expression operator %s in a filter, a projection or as a stage",
      (op) => {
        expect(refusalOf(find({ filter: { a: { [op]: "$b" } } }))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(find({ projection: { a: { [op]: "$b" } } }))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ $match: { a: { [op]: 1 } } }]))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ [op]: "$b" }]))).toBe("OPERATOR");
      },
    );

    it.each(["$match", "$replaceWith", "$project", "$unwind"])(
      "refuses the stage %s anywhere but as a stage",
      (op) => {
        expect(refusalOf(find({ filter: { [op]: {} } }))).toBe("OPERATOR");
        expect(refusalOf(find({ projection: { a: { [op]: {} } } }))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ $project: { a: { [op]: {} } } }]))).toBe(
          "OPERATOR",
        );
        expect(refusalOf(aggregate([{ $match: { [op]: {} } }]))).toBe(
          "OPERATOR",
        );
      },
    );

    it("takes $bsonSize only in a find's projection, of $$ROOT", () => {
      expect(
        refusalOf(find({ projection: { s: { $bsonSize: "$$ROOT" } } })),
      ).toBeNull();
      expect(refusalOf(find({ projection: { s: { $bsonSize: "$a" } } }))).toBe(
        "OPERATOR",
      );
      expect(refusalOf(find({ filter: { s: { $bsonSize: "$$ROOT" } } }))).toBe(
        "OPERATOR",
      );
      expect(
        refusalOf(aggregate([{ $project: { s: { $bsonSize: "$$ROOT" } } }])),
      ).toBe("OPERATOR");
    });
  });

  describe("$group", () => {
    it("takes the distinct values of one path, as a pipeline's one stage", () => {
      expect(refusalOf(aggregate([{ $group: { _id: "$a" } }]))).toBeNull();
      expect(
        refusalOf(aggregate([{ $group: { _id: "$payload.identifiers.sbi" } }])),
      ).toBeNull();
    });

    it("ends the distinct values with the read's limit", () => {
      expect(
        checkQuery(aggregate([{ $group: { _id: "$a" } }], { limit: 9 }))
          .pipeline,
      ).toEqual([{ $group: { _id: "$a" } }, { $limit: 9 }]);
    });

    it.each([
      ["after a $match", [{ $match: {} }, { $group: { _id: "$a" } }]],
      ["before a $match", [{ $group: { _id: "$a" } }, { $match: {} }]],
      ["twice", [{ $group: { _id: "$a" } }, { $group: { _id: "$b" } }]],
      ["by a variable", [{ $group: { _id: "$$ROOT" } }]],
      ["by a value", [{ $group: { _id: "a" } }]],
      ["by nothing", [{ $group: { _id: null } }]],
      ["by a document", [{ $group: { _id: { a: "$a" } } }]],
      ["with an accumulator", [{ $group: { _id: "$a", n: { $sum: 1 } } }]],
      ["with no _id", [{ $group: {} }]],
      ["that is not a document", [{ $group: "$a" }]],
    ])("refuses a $group %s", (_, pipeline) => {
      expect(refusalOf(aggregate(pipeline))).toBe("OPERATOR");
    });

    it("refuses $group in a filter or a projection", () => {
      expect(refusalOf(find({ filter: { $group: { _id: "$a" } } }))).toBe(
        "OPERATOR",
      );
      expect(
        refusalOf(find({ projection: { a: { $group: { _id: "$a" } } } })),
      ).toBe("OPERATOR");
    });
  });

  describe("$unwind", () => {
    it.each([
      ["a variable path", "$$ROOT", "OPERATOR"],
      ["a path that is not one", "d.x", "OPERATOR"],
      ["an operator key", { path: "$d", $where: 1 }, "OPERATOR"],
      ["another key", { path: "$d", other: 1 }, "INVALID"],
      ["no path", { includeArrayIndex: "i" }, "INVALID"],
      [
        "an index named as a path",
        { path: "$d", includeArrayIndex: "$i" },
        "INVALID",
      ],
      [
        "a preserve that is not a boolean",
        { path: "$d", preserveNullAndEmptyArrays: 1 },
        "INVALID",
      ],
      ["a number", 1, "INVALID"],
    ])("refuses %s", (_, body, code) => {
      expect(refusalOf(aggregate([{ $unwind: body }]))).toBe(code);
    });
  });

  it("refuses a stage that is not a document, or holds no stage", () => {
    expect(refusalOf(aggregate([{}]))).toBe("INVALID");
    expect(refusalOf(aggregate([{ a: 1 }]))).toBe("INVALID");
    expect(refusalOf(aggregate([{ $match: 1 }]))).toBe("INVALID");
  });
});

describe("checkQuery: shape", () => {
  const nested = (depth) => {
    let value = { a: 1 };

    for (let at = 1; at < depth; at++) {
      value = { $and: [value] };
    }

    return value;
  };

  it("takes nesting 32 deep, and refuses deeper", () => {
    // Each $and is two levels: its document and its list.
    expect(refusalOf(find({ filter: nested(16) }))).toBeNull();
    expect(refusalOf(find({ filter: nested(17) }))).toBe("INVALID");
  });

  it("refuses a nest far deeper without recursing through it", () => {
    let value = [];

    for (let at = 0; at < 100_000; at++) {
      value = [value];
    }

    expect(refusalOf(find({ projection: { a: value } }))).toBe("INVALID");
  });

  it.each([
    ["a filter", { filter: { $date: { $numberLong: "1" } } }],
    ["a projection", { projection: { $oid: "6741a0c2e4b0f1a2b3c4d5e6" } }],
    ["a sort", { sort: { $numberInt: "1" } }],
    ["a hint", { hint: { $numberLong: "1" } }],
  ])("refuses %s that EJSON reads as one value", (_, overrides) => {
    expect(refusalOf(find(overrides))).toBe("INVALID");
  });

  it("refuses EJSON it cannot read", () => {
    expect(
      refusalOf(find({ filter: { _id: { $oid: "not an object id" } } })),
    ).toBe("INVALID");
    expect(refusalOf(find({ filter: { a: { $numberDecimal: "x" } } }))).toBe(
      "INVALID",
    );
  });
});

describe("checkQuery: collections", () => {
  it.each([
    ["another service's collection", "users"],
    ["the access tokens", "access_tokens"],
    ["a collection named as an Object property", "constructor"],
  ])("refuses %s", (_, collection) => {
    expect(refusalOf(find({ collection }))).toBe("COLLECTION");
  });

  it("takes each listed collection", () => {
    expect(
      refusalOf(
        find({
          collection: "inbox",
          hint: { status: 1, publicationDate: -1, _id: -1 },
        }),
      ),
    ).toBeNull();
    expect(
      refusalOf(
        find({
          collection: "outbox",
          hint: { refs: 1, publicationDate: -1, _id: -1 },
        }),
      ),
    ).toBeNull();
    expect(
      refusalOf(find({ collection: "workflows", hint: undefined })),
    ).toBeNull();
    expect(
      refusalOf(find({ collection: "config_versions", hint: undefined })),
    ).toBeNull();
  });

  it("counts at once only a scan collection", () => {
    const estimate = (collection) => ({
      collection,
      op: "estimatedDocumentCount",
    });

    expect(refusalOf(estimate("config_versions"))).toBeNull();
    expect(refusalOf(estimate("workflows"))).toBeNull();
    expect(refusalOf(estimate("cases"))).toBe("HINT");
    expect(refusalOf(estimate("outbox"))).toBe("HINT");
  });
});

describe("checkQuery: hints", () => {
  it.each([
    ["the time line", CASES_TIME_LINE],
    ["a fact line", CASES_LINE],
    [
      "the line within it",
      { workflowCode: 1, currentConfigVersion: 1, createdAt: -1, _id: -1 },
    ],
    ["the refs line", CASES_REFS],
    ["_id", { _id: 1 }],
    [
      "directions as Int32",
      ejson({
        workflowCode: new Int32(1),
        createdAt: new Int32(-1),
        _id: new Int32(-1),
      }),
    ],
    [
      "directions as Int64",
      ejson({
        refs: Long.fromInt(1),
        createdAt: Long.fromInt(-1),
        _id: Long.fromInt(-1),
      }),
    ],
    [
      "directions as doubles",
      {
        workflowCode: { $numberDouble: "1.0" },
        createdAt: { $numberDouble: "-1.0" },
        _id: -1,
      },
    ],
  ])("takes %s", (_, hint) => {
    expect(refusalOf(find({ hint }))).toBeNull();
    expect(refusalOf(count({ hint }))).toBeNull();
    expect(refusalOf(aggregate([{ $match: {} }], { hint }))).toBeNull();
  });

  it.each([
    ["none", undefined],
    ["an undeclared line", { currentStatus: 1, createdAt: -1, _id: -1 }],
    ["a line in another order", { createdAt: -1, workflowCode: 1, _id: -1 }],
    [
      "a line with another direction",
      { workflowCode: -1, createdAt: -1, _id: -1 },
    ],
    ["a line cut short", { workflowCode: 1, createdAt: -1 }],
    ["a line with more", { workflowCode: 1, createdAt: -1, _id: -1, a: 1 }],
    ["_id descending", { _id: -1 }],
    ["$natural", { $natural: 1 }],
    ["a direction as text", { _id: "1" }],
    ["a direction as a boolean", { _id: true }],
    ["a direction as Decimal128", ejson({ _id: Decimal128.fromString("1") })],
    ["another collection's index", { status: 1, publicationDate: -1, _id: -1 }],
    ["an empty hint", {}],
  ])("refuses %s on an index-read collection", (_, hint) => {
    expect(refusalOf(find({ hint }))).toBe("HINT");
    expect(refusalOf(count({ hint }))).toBe("HINT");
    expect(refusalOf(aggregate([{ $match: {} }], { hint }))).toBe("HINT");
  });

  it("takes no hint on a scan collection, or one it allows", () => {
    const small = { collection: "config_versions" };
    const attached = { collection: "workflows" };

    for (const read of [small, attached]) {
      expect(refusalOf(find({ ...read, hint: undefined }))).toBeNull();
      expect(refusalOf(count({ ...read, hint: undefined }))).toBeNull();
      expect(refusalOf(find({ ...read, hint: { _id: 1 } }))).toBeNull();
    }

    expect(
      refusalOf(
        find({
          ...small,
          hint: {
            grantCode: 1,
            status: 1,
            fetchStatus: 1,
            receivedAt: -1,
            _id: -1,
          },
        }),
      ),
    ).toBeNull();
    expect(refusalOf(find({ ...attached, hint: { code: 1 } }))).toBe("HINT");
  });
});

describe("checkQuery: sorts", () => {
  it.each([
    ["newest first", CASES_LINE, { createdAt: -1, _id: -1 }],
    ["oldest first", CASES_LINE, { createdAt: 1, _id: 1 }],
    ["the whole index", CASES_LINE, CASES_LINE],
    [
      "the whole index reversed",
      CASES_LINE,
      { workflowCode: -1, createdAt: 1, _id: 1 },
    ],
    ["its last key", CASES_LINE, { _id: -1 }],
    ["its last key reversed", CASES_LINE, { _id: 1 }],
    ["the time index's own", CASES_TIME_LINE, { createdAt: 1, _id: 1 }],
    ["_id by _id", { _id: 1 }, { _id: 1 }],
    ["_id by _id reversed", { _id: 1 }, { _id: -1 }],
    [
      "directions as Int32",
      CASES_LINE,
      ejson({ createdAt: new Int32(-1), _id: new Int32(-1) }),
    ],
  ])("takes %s", (_, hint, sort) => {
    expect(refusalOf(find({ hint, sort }))).toBeNull();
  });

  it.each([
    ["mixed directions", CASES_LINE, { createdAt: -1, _id: 1 }],
    ["mixed directions, whole", CASES_LINE, { ...CASES_LINE, _id: 1 }],
    ["another field", CASES_LINE, { caseRef: 1 }],
    ["keys that are not its last", CASES_LINE, { createdAt: -1 }],
    ["its keys in another order", CASES_LINE, { _id: -1, createdAt: -1 }],
    ["more keys than it has", { _id: 1 }, { createdAt: -1, _id: -1 }],
    [
      "another index's",
      CASES_REFS,
      { workflowCode: 1, createdAt: -1, _id: -1 },
    ],
    ["an empty sort", CASES_LINE, {}],
    ["a direction as text", CASES_LINE, { createdAt: "-1", _id: "-1" }],
  ])("refuses %s", (_, hint, sort) => {
    expect(refusalOf(find({ hint, sort }))).toBe("SORT");
  });

  it("refuses any sort without a hint", () => {
    expect(
      refusalOf(
        find({
          collection: "config_versions",
          hint: undefined,
          sort: { receivedAt: -1, _id: -1 },
        }),
      ),
    ).toBe("SORT");
    expect(
      refusalOf(
        find({ collection: "workflows", hint: undefined, sort: { _id: 1 } }),
      ),
    ).toBe("SORT");
  });

  it("takes a sort on a scan collection through a hint", () => {
    expect(
      refusalOf(
        find({
          collection: "config_versions",
          hint: { _id: 1 },
          sort: { _id: -1 },
        }),
      ),
    ).toBeNull();
  });
});

describe("checkQuery: limits", () => {
  it.each([
    ["a limit of 0", { limit: 0 }],
    ["a negative limit", { limit: -1 }],
    ["a limit past 20,001", { limit: 20_002 }],
    ["a skip past 4,999", { skip: 5_000 }],
    ["a negative skip", { skip: -1 }],
  ])("refuses %s", (_, overrides) => {
    expect(refusalOf(find(overrides))).toBe("LIMITS");
  });

  it("takes the limits themselves", () => {
    expect(refusalOf(find({ limit: 20_001, skip: 4_999 }))).toBeNull();
    expect(refusalOf(count({ limit: 20_001 }))).toBeNull();
    expect(
      refusalOf(aggregate([{ $match: {} }], { limit: 20_001 })),
    ).toBeNull();
  });
});

describe("checkQuery: what it answers", () => {
  it("reads every BSON type exactly, and ends a pipeline with its limit", () => {
    const id = new ObjectId();
    const when = new Date("2026-01-01T00:00:00.000Z");
    const filter = {
      _id: id,
      createdAt: when,
      a: Long.fromString("9007199254740993"),
      b: Decimal128.fromString("1.10"),
      c: new Int32(7),
    };

    const read = checkQuery(
      aggregate([{ $match: ejson(filter) }], { limit: 7 }),
    );

    expect(read.pipeline).toEqual([{ $match: filter }, { $limit: 7 }]);
    expect(BSON.serialize(read.pipeline[0].$match)).toEqual(
      BSON.serialize(filter),
    );
  });

  it("answers the read as asked", () => {
    expect(
      checkQuery(
        find({
          projection: { caseRef: 1 },
          sort: CASES_TIME_LINE,
          skip: 2,
          preview: true,
        }),
      ),
    ).toEqual({
      collection: "cases",
      op: "find",
      filter: {},
      pipeline: undefined,
      projection: { caseRef: new Int32(1) },
      sort: { createdAt: new Int32(-1), _id: new Int32(-1) },
      hint: CASES_LINE,
      skip: 2,
      limit: 10,
      preview: true,
    });
  });
});
