import Joi from "joi";
import { PROTOCOL, READ_BODY_BYTES, READ_STAGES } from "../explore/limits.js";
import { queryRefused } from "../explore/query-answers.js";
import { operatorHeaders } from "./operator-headers.schema.js";

// One Explore read, as GAS sends it (fg-gas-backend's
// explore-query-contract.md, protocol 1). Only its shape is checked here;
// what it reads, its caps and its operators are checked by the read's own
// use case. Each op takes only its own fields.

export { READ_BODY_BYTES };

const PROTOCOL_HEADER = "x-explore-protocol";

// Only the code: what failed, and how, could quote the request. A read of
// another protocol is refused as such, whatever else is wrong with it.
export const exploreQueryFailAction = (request) => {
  throw queryRefused(
    request.headers[PROTOCOL_HEADER] === PROTOCOL ? "INVALID" : "PROTOCOL",
  );
};

const QUERY_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const COLLECTION = /^[A-Za-z_][A-Za-z0-9_.-]{0,119}$/;

export const exploreQueryHeaders = operatorHeaders
  .keys({
    [PROTOCOL_HEADER]: Joi.string()
      .valid(PROTOCOL)
      .required()
      .description("the Explore protocol GAS speaks"),
    "x-explore-query-id": Joi.string()
      .pattern(QUERY_ID)
      .required()
      .description("the GAS Explore query this read is for"),
    "x-explore-time-left-ms": Joi.number()
      .integer()
      .min(1)
      .required()
      .description("milliseconds GAS has left for this read"),
  })
  .label("ExploreQueryHeaders");

const FIND = "find";
const COUNT = "countDocuments";
const ESTIMATE = "estimatedDocumentCount";
const AGGREGATE = "aggregate";

// A MongoDB value as canonical Extended JSON: read as such by the use case.
const document = Joi.object().unknown(true);

const onlyOn = (ops, schema) =>
  Joi.when("op", {
    is: Joi.valid(...ops),
    then: schema,
    otherwise: Joi.forbidden(),
  });

// Ranges are the use case's to refuse, as limits.
const count = Joi.number().integer().strict();

export const exploreQueryPayload = Joi.object({
  collection: Joi.string().pattern(COLLECTION).required(),
  op: Joi.string().valid(FIND, COUNT, ESTIMATE, AGGREGATE).required(),
  filter: onlyOn([FIND, COUNT], document.required()),
  pipeline: onlyOn(
    [AGGREGATE],
    Joi.array().items(document).min(1).max(READ_STAGES).required(),
  ),
  projection: onlyOn([FIND], document),
  sort: onlyOn([FIND], document),
  hint: onlyOn([FIND, COUNT, AGGREGATE], document),
  skip: onlyOn([FIND], count),
  limit: onlyOn([FIND, COUNT, AGGREGATE], count.required()),
  preview: Joi.when("op", {
    switch: [
      { is: FIND, then: Joi.valid(true) },
      {
        is: AGGREGATE,
        then: Joi.object({ field: Joi.string().pattern(NAME).required() }),
      },
    ],
    otherwise: Joi.forbidden(),
  }),
})
  .required()
  .label("ExploreQueryRequest");
