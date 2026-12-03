import Boom from "@hapi/boom";
import { CleanTheListDefinition } from "../models/clean-the-list-definition.js";
import { findIssueGroupedOtherwise } from "../repositories/issue.repository.js";

const describe = (grouping) =>
  grouping.map(({ name, path }) => `${name} = ${path}`).join(", ");

// Decision 6: an issue's identity and URL are its grouping key, so changing
// a page's groupBy would orphan every stored issue and break every link.
// Once any issue on the page has stored progress, a config version that
// groups differently is refused; a new grouping needs a new page key.
export const assertGroupingUnchanged = async (workflow) => {
  for (const [pageKey, tab] of Object.entries(workflow.caseListPages)) {
    const { grouping } = CleanTheListDefinition.compile(
      tab["page-type"].configuration,
    );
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
