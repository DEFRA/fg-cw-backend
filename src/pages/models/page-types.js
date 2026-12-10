import { dedupePageType } from "../../page-types/dedupe/dedupe.page-type.js";

// Every page type the service can serve, by the `page-type.type` a page in a
// Workflow Definition names. A page type is code: its capabilities and
// process. A page is configuration: its key, title, and the page type's
// configuration.
//
// A page type is its page config (see page-configs.js) plus:
//   query      Joi schema for the query string of the page's URLs
//   payload    Joi schema for what the page's forms post
//   prepare    optional (workflow) run when a config version is published
//   view       (command, context) the response for a GET
//   submit     (command, context) the response for a POST
//   badge      optional ({ workflow, pageKey }) the tab's badge, or null
//
// `context` is { workflow, navigation }, where navigation() builds the tabs
// above the case list with this page current.
export const pageTypes = Object.freeze({
  [dedupePageType.type]: dedupePageType,
});

export const pageTypeFor = (page) => pageTypes[page["page-type"].type];
