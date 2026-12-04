import { dedupePageConfig } from "../../page-types/dedupe/dedupe.page-config.js";

// How each page type is configured and checked, by the `page-type.type` a
// page in a Workflow Definition names. The Workflow model and schema read
// this; serving a page goes through page-types.js. They are separate
// because the handlers read workflows, so the Workflow model cannot import
// them without an import cycle.
//
// A page config is an object with:
//   type         the `page-type.type` value
//   schema       Joi schema for `page-type.configuration`
//   maxPages     optional: how many pages of this type a workflow may have
//   assertFits   (page, workflow) throws when the page does not fit the workflow
export const pageConfigs = Object.freeze({
  [dedupePageConfig.type]: dedupePageConfig,
});

export const pageConfigFor = (page) => pageConfigs[page["page-type"].type];
