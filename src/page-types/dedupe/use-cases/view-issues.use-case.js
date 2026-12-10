import { auditActions } from "../../../common/audit-constants.js";
import { createPageResponse } from "../../../common/create-page-response.js";
import { withAudit } from "../../../common/with-audit.js";
import { canWork } from "../../../pages/use-cases/find-page.js";
import {
  buildGroupViewModel,
  buildListViewModel,
} from "./build-dedupe-view-models.js";
import { dedupeAudit } from "./dedupe-audit.js";
import { loadIssue, loadIssues } from "./load-issues.js";

// The tabs above the case list, as the page layer builds them.
const navigationFor = (page) => page.navigation();

const viewListPage = async ({ page }, user, query = {}) =>
  createPageResponse({
    user,
    data: buildListViewModel({
      page,
      entries: await loadIssues(page),
      navigation: await navigationFor(page),
      canAssign: page.canAssign(user),
      pageNumber: query.page ?? 1,
    }),
  });

export const renderGroupPage = async ({ page, key }, user, extra = {}) => {
  const { membership, issue } = await loadIssue(page, key);
  return createPageResponse({
    user,
    data: {
      ...buildGroupViewModel({
        page,
        membership,
        issue,
        navigation: await navigationFor(page),
        canWork: canWork(user),
      }),
      ...extra,
    },
  });
};

export const viewList = withAudit(
  (command) => viewListPage(command.located, command.user, command.query),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUES),
);

export const viewGroup = withAudit(
  (command) => renderGroupPage(command.located, command.user),
  dedupeAudit(auditActions.VIEW_DEDUPE_ISSUE),
);
