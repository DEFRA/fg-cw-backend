import Joi from "joi";
import { pageTypes } from "./models/page-types.js";

const code = Joi.string()
  .pattern(/^[\w-]+$/)
  .max(100)
  .required();

export const pageParams = Joi.object({ caseType: code, pageKey: code });

// The path below the tab, resolved by the page's type.
export const pagePathParams = pageParams.keys({
  path: Joi.string()
    .pattern(/^[\w.-]+(\/[\w.-]+)*$/)
    .max(2048)
    .allow(""),
});

// The route is validated before the page, and so its type, is known: the
// query and payload are whatever a page type accepts.
const anyOf = (schemas) =>
  schemas.length === 1 ? schemas[0] : Joi.alternatives().try(...schemas);

export const pageQuery = anyOf(
  Object.values(pageTypes).map(({ query }) => query),
);

export const pagePayload = anyOf(
  Object.values(pageTypes).map(({ payload }) => payload),
);
