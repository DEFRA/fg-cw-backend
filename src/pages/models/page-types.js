import { dedupePageType } from "../../page-types/dedupe/dedupe.page-type.js";

// The case list and case details pages, which are not a page type.
export const RESERVED_PAGE_ID = "cases";

// Each page type gives the schema of its definition, the checks it needs
// against the rest of the workflow, and how to build its page from the
// definition.
export const pageTypes = {
  dedupe: dedupePageType,
};

export const findPageType = (pageType) =>
  Object.hasOwn(pageTypes, pageType) ? pageTypes[pageType] : null;
