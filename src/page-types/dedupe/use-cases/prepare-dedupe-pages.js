import Boom from "@hapi/boom";
import { DedupeDefinition } from "../models/dedupe-definition.js";
import { DEDUPE_PAGE_TYPE } from "../models/dedupe-pages.js";
import { ensureGroupingIndex } from "../repositories/issue-membership.repository.js";
import { findIssueGroupedOtherwise } from "../repositories/issue.repository.js";

const describe = (grouping) =>
  grouping.map(({ name, path }) => `${name} = ${path}`).join(", ");

// A group's identity and URL are its grouping key, so changing a page's
// groupBy would orphan every stored group and break every link. Once any
// group on the page has stored progress, a config version that groups
// differently is refused; a new grouping needs a new page id.
const definitionsOf = (workflow) =>
  Object.entries(workflow.pagesOfType(DEDUPE_PAGE_TYPE)).map(
    ([pageKey, page]) => [pageKey, DedupeDefinition.compilePage(page)],
  );

export const assertGroupingUnchanged = async (workflow) => {
  for (const [pageKey, { grouping }] of definitionsOf(workflow)) {
    const stored = await findIssueGroupedOtherwise(
      workflow.code,
      pageKey,
      grouping,
    );
    if (stored) {
      throw Boom.badRequest(
        `Invalid Workflow "${workflow.code}": page "${pageKey}": groupBy cannot change once issues have stored progress (stored ${describe(stored.grouping)}, new ${describe(grouping)}); use a new page id for a new grouping`,
      );
    }
  }
};

// The page groups the cases in its scope by its configured keys, and looks
// one group up by them. The index follows the configuration, so a grant
// that groups by something other than SBI gets an index for it when the
// version is published. Creating an index that exists does nothing.
export const ensureGroupingIndexes = async (workflow) => {
  for (const [, definition] of definitionsOf(workflow)) {
    await ensureGroupingIndex(definition);
  }
};

// What publishing a config version does for its dedupe page: refuse a
// changed grouping, then index the one it keeps.
export const prepareDedupePages = async (workflow) => {
  await assertGroupingUnchanged(workflow);
  await ensureGroupingIndexes(workflow);
};
