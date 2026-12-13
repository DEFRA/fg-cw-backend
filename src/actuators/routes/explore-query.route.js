import { operatorOf } from "../../common/actor-header.js";
import { clientGoneSignal } from "../../common/client-gone.js";
import {
  READ_BODY_BYTES,
  exploreQueryFailAction,
  exploreQueryHeaders,
  exploreQueryPayload,
} from "../schemas/explore-query-request.schema.js";
import { exploreQueryUseCase } from "../use-cases/explore-query.use-case.js";

// One read of GAS's Explore engine on Caseworking's records, answered as
// mongod answered it: a count as JSON, records as a stream of raw BSON frames
// ending in a status record (fg-gas-backend's explore-query-contract.md,
// protocol 1).
export const exploreQueryRoute = {
  method: "POST",
  path: "/actuators/explore/query",
  options: {
    description:
      "One checked, capped, read-only MongoDB read for GAS's Explore engine: a count, or the records as raw BSON.",
    auth: "public-api",
    tags: ["api", "public-api"],
    plugins: {
      "hapi-swagger": { security: [{ serviceToken: [] }] },
    },
    cache: { otherwise: "no-store" },
    payload: { maxBytes: READ_BODY_BYTES },
    validate: {
      headers: exploreQueryHeaders,
      payload: exploreQueryPayload,
      failAction: exploreQueryFailAction,
    },
  },
  async handler(request, h) {
    const answer = await exploreQueryUseCase({
      body: request.payload,
      operator: operatorOf(request),
      queryId: request.headers["x-explore-query-id"],
      timeLeftMs: request.headers["x-explore-time-left-ms"],
    });

    if (answer.count) {
      return answer.count;
    }

    clientGoneSignal(request).addEventListener("abort", () =>
      answer.records.destroy(),
    );

    return h.response(answer.records).type("application/octet-stream");
  },
};
