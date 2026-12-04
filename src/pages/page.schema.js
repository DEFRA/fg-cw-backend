import Joi from "joi";
import { pageConfigs } from "./models/page-configs.js";

// A page id is its URL segment. `cases` is the case details pages' key.
export const pageIdPattern = /^(?!cases$)[a-z][a-z0-9-]*$/;

// A page in a Workflow Definition: `pages.<pageId>` with a `title` and a
// nested `page-type`. The type names the code that serves the page; the
// configuration is checked by that page type's schema.
export const pageSchema = Joi.object({
  title: Joi.string().required(),
  "page-type": Joi.object({
    type: Joi.string()
      .valid(...Object.keys(pageConfigs))
      .required(),
    configuration: Joi.when("type", {
      switch: Object.values(pageConfigs).map(({ type, schema }) => ({
        is: type,
        then: schema.required(),
      })),
    }),
  }).required(),
});
