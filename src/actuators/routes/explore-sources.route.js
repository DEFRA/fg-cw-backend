import { safeResponseFailAction } from "../../common/validation.js";
import { exploreSourcesResponseSchema } from "../schemas/explore-sources-response.schema.js";
import { exploreSourcesUseCase } from "../use-cases/explore-sources.use-case.js";

export const exploreSourcesRoute = {
  method: "GET",
  path: "/actuators/explore/sources",
  options: {
    description:
      "The Explore sources: each one's paths, with their types, indexes and known values, and the engine they run on.",
    auth: "public-api",
    tags: ["api", "public-api"],
    plugins: {
      "hapi-swagger": { security: [{ serviceToken: [] }] },
    },
    response: {
      schema: exploreSourcesResponseSchema,
      failAction: safeResponseFailAction,
    },
  },
  handler() {
    return exploreSourcesUseCase();
  },
};
