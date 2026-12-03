import Boom from "@hapi/boom";
import { CleanTheListDefinition } from "../models/clean-the-list-definition.js";
import { ensureGroupingIndex } from "../repositories/issue-membership.repository.js";
import { findIssueGroupedOtherwise } from "../repositories/issue.repository.js";

const describe = (grouping) =>
  grouping.map(({ name, path }) => `${name} = ${path}`).join(", ");

// Decision 6: an issue's identity and URL are its grouping key, so changing
// a page's groupBy would orphan every stored issue and break every link.
// Once any issue on the page has stored progress, a config version that
// groups differently is refused; a new grouping needs a new page key.
const definitionsOf = (workflow) =>
  Object.entries(workflow.caseListPages).map(([pageKey, tab]) => [
    pageKey,
    CleanTheListDefinition.compile(tab["page-type"].configuration),
  ]);

export const assertGroupingUnchanged = async (workflow) => {
  for (const [pageKey, { grouping }] of definitionsOf(workflow)) {
    const stored = await findIssueGroupedOtherwise(
      workflow.code,
      pageKey,
      grouping,
    );
    if (stored) {
      throw Boom.badRequest(
        `Invalid Workflow "${workflow.code}": case list page "${pageKey}": groupBy cannot change once issues have stored progress (stored ${describe(stored.grouping)}, new ${describe(grouping)}); use a new page key for a new grouping`,
      );
    }
  }
};

// Each page groups the cases in its scope by its configured keys, and looks
// one issue up by them. The index follows the configuration, so a grant
// that groups by something other than SBI gets an index for it when the
// version is published. Creating an index that exists does nothing.
export const ensureGroupingIndexes = async (workflow) => {
  for (const [, definition] of definitionsOf(workflow)) {
    await ensureGroupingIndex(definition);
  }
};

// What publishing a config version does for its Clean the list pages:
// refuse a changed grouping, then index the one it keeps.
export const prepareCaseListPages = async (workflow) => {
  await assertGroupingUnchanged(workflow);
  await ensureGroupingIndexes(workflow);
};
