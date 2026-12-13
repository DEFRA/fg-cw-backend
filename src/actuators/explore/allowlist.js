// The MongoDB operators an Explore read may hold, each in its place: exactly
// what GAS's engine sends (fg-gas-backend's explore-query-contract.md, "The
// allowlist"). A read can then neither write, run code nor reach another
// collection, whatever GAS sends. Every key starting `$` at every depth is
// checked against its place.

const FILTER = new Set(["$and", "$or", "$nor", "$in", "$lt", "$lte", "$gte"]);
const STAGES = new Set([
  "$match",
  "$replaceWith",
  "$project",
  "$unwind",
  "$group",
]);
const EXPRESSION = new Set(["$size", "$sum", "$min", "$max", "$literal"]);
const PROJECTION = new Set(["$bsonSize"]);

const ROOT = "$$ROOT";
const UNWIND_KEYS = new Set([
  "path",
  "includeArrayIndex",
  "preserveNullAndEmptyArrays",
]);

// A pattern or code value runs as one in a filter; a DBRef travels as `$ref`
// and `$id` keys. The engine sends none of them.
const REFUSED_VALUES = new Set(["BSONRegExp", "Code", "DBRef"]);

export class QueryRefused extends Error {
  constructor(code) {
    super(`Explore query refused: ${code}`);
    this.code = code;
  }
}

export const refuse = (code) => {
  throw new QueryRefused(code);
};

export const isPlain = (value) =>
  typeof value === "object" &&
  value !== null &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

// A filter's strings are values; an expression's starting `$$` are variables.
const checkString = (value, place) => {
  if (place.expression && value.startsWith("$$") && value !== ROOT) {
    refuse("OPERATOR");
  }
};

const checkValue = (value, place) => {
  if (REFUSED_VALUES.has(value?._bsontype)) {
    refuse("OPERATOR");
  }

  if (typeof value === "string") {
    checkString(value, place);
  }
};

const walk = (value, place) => {
  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, place));
  } else if (isPlain(value)) {
    Object.entries(value).forEach(([key, inner]) =>
      walkEntry(key, inner, place),
    );
  } else {
    checkValue(value, place);
  }
};

const walkEntry = (key, inner, place) => {
  if (key.startsWith("$") && !place.operators.has(key)) {
    refuse("OPERATOR");
  }

  place.check?.(key, inner);
  walk(inner, place);
};

const FILTER_PLACE = { operators: FILTER, expression: false };
const EXPRESSION_PLACE = { operators: EXPRESSION, expression: true };
const PROJECTION_PLACE = {
  operators: PROJECTION,
  expression: true,
  check: (key, inner) =>
    key === "$bsonSize" && inner !== ROOT && refuse("OPERATOR"),
};

const isFieldPath = (value) =>
  typeof value === "string" && value.startsWith("$") && !value.startsWith("$$");

const unwindProblems = [
  (body) => Object.keys(body).some((key) => key.startsWith("$")) && "OPERATOR",
  (body) => Object.keys(body).some((key) => !UNWIND_KEYS.has(key)) && "INVALID",
  (body) => !isFieldPath(body.path) && "INVALID",
  ({ includeArrayIndex: index }) =>
    index !== undefined &&
    (typeof index !== "string" || index.startsWith("$")) &&
    "INVALID",
  ({ preserveNullAndEmptyArrays: preserve }) =>
    preserve !== undefined && typeof preserve !== "boolean" && "INVALID",
];

const checkUnwind = (body) => {
  if (isFieldPath(body)) {
    return;
  }

  if (!isPlain(body)) {
    refuse(typeof body === "string" ? "OPERATOR" : "INVALID");
  }

  const problem = unwindProblems.map((check) => check(body)).find(Boolean);

  if (problem) {
    refuse(problem);
  }
};

const checkMatch = (body) => {
  if (!isPlain(body)) {
    refuse("INVALID");
  }

  walk(body, FILTER_PLACE);
};

// `$group` only as a pipeline's one stage, and only as `{ _id: "$<path>" }`:
// the distinct values of one path.
const checkGroup = (body, stages) => {
  const isDistinct =
    stages === 1 &&
    isPlain(body) &&
    Object.keys(body).length === 1 &&
    isFieldPath(body._id);

  if (!isDistinct) {
    refuse("OPERATOR");
  }
};

// Each stage's own check, chosen by an explicit case: a name GAS sends never
// selects a property.
const checkStageBody = (name, body, stages) => {
  switch (name) {
    case "$match":
      return checkMatch(body);
    case "$replaceWith":
    case "$project":
      return walk(body, EXPRESSION_PLACE);
    case "$unwind":
      return checkUnwind(body);
    case "$group":
      return checkGroup(body, stages);
    default:
      return refuse("OPERATOR");
  }
};

const checkStage = (stage, stages) => {
  if (!isPlain(stage)) {
    refuse("INVALID");
  }

  const [name, ...others] = Object.keys(stage);

  if (!STAGES.has(name)) {
    refuse(name?.startsWith("$") ? "OPERATOR" : "INVALID");
  }

  if (others.length > 0) {
    refuse(others.some((key) => key.startsWith("$")) ? "OPERATOR" : "INVALID");
  }

  checkStageBody(name, stage[name], stages);
};

// Each throws QueryRefused with OPERATOR (or INVALID for a malformed stage).
export const checkFilter = (filter) => walk(filter, FILTER_PLACE);

export const checkProjection = (projection) =>
  walk(projection, PROJECTION_PLACE);

export const checkPipeline = (pipeline) =>
  pipeline.forEach((stage) => checkStage(stage, pipeline.length));
