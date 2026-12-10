import { pageHrefs } from "../models/page-hrefs.js";
import { pageTypeFor } from "../models/page-types.js";
import { canOpenPage } from "./find-page.js";

export const CASES_TAB = "cases";

// The tabs above a case type's case list: the list itself, then each
// configured page when the user may open it, with the badge its page type
// gives, if any.
export const buildPageNavigation = async ({
  caseType,
  user,
  workflow,
  current,
}) => {
  const pages = canOpenPage(user, workflow)
    ? Object.entries(workflow.configuredPages)
    : [];
  const tabs = await Promise.all(
    pages.map(async ([pageKey, page]) => {
      const badge = await pageTypeFor(page).badge?.({ workflow, pageKey });
      return {
        id: pageKey,
        text: page.title,
        href: pageHrefs.page({ caseType: workflow.code, pageKey }),
        ...(badge && { badge }),
      };
    }),
  );
  return {
    label: "Case lists",
    items: [
      { id: CASES_TAB, text: "Cases", href: pageHrefs.cases(caseType) },
      ...tabs,
    ].map((tab) => ({ ...tab, current: tab.id === current })),
  };
};

// What a page type is given to serve a page: its workflow, and the tabs
// with the page current.
export const pageContext = ({ pageKey, user }, workflow) => ({
  workflow,
  navigation: () =>
    buildPageNavigation({
      caseType: workflow.code,
      user,
      workflow,
      current: pageKey,
    }),
});
