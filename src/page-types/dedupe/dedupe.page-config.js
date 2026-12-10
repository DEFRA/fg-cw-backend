import { dedupeConfigurationSchema } from "./dedupe-page.schema.js";
import { DedupeDefinition } from "./models/dedupe-definition.js";
import { DEDUPE_PAGE_TYPE } from "./models/dedupe-pages.js";

// What the cases module needs to check a dedupe page in a Workflow
// Definition: its configuration schema and how it fits the workflow. It
// imports only schemas and models, so the Workflow model can read it
// without reaching the handlers, which read workflows themselves.
export const dedupePageConfig = Object.freeze({
  type: DEDUPE_PAGE_TYPE,
  schema: dedupeConfigurationSchema,
  maxPages: 1,
  assertFits: (page, workflow) =>
    DedupeDefinition.compilePage(page).assertFits(workflow),
});
