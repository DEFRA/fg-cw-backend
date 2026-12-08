import Joi from "joi";
import { sourcesSchema } from "../../common/explore/query-schema.js";

// The sources answer, with the engine its service runs: GAS refuses an
// upstream whose engine is not its own.
export const exploreSourcesResponseSchema = sourcesSchema
  .keys({ engine: Joi.string().hex().length(64).lowercase().required() })
  .label("ExploreSourcesResponse");
