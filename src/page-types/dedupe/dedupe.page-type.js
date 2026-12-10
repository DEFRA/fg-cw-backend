import { dedupePageConfig } from "./dedupe.page-config.js";
import { dedupePayload, dedupeQuery } from "./dedupe-request.schema.js";
import {
  dedupeBadge,
  submitDedupePage,
  viewDedupePage,
} from "./use-cases/dedupe-page.use-case.js";
import { prepareDedupePages } from "./use-cases/prepare-dedupe-pages.js";

// Finding and checking applications that share a grouping key, such as an
// SBI. It reads cases and workflows from the cases module and writes only
// its own issues, plus a customer contact note on each case.
export const dedupePageType = Object.freeze({
  ...dedupePageConfig,
  query: dedupeQuery,
  payload: dedupePayload,
  prepare: prepareDedupePages,
  view: viewDedupePage,
  submit: submitDedupePage,
  badge: dedupeBadge,
});
