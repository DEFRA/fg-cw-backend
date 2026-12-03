import { canOpenPage, pageFor } from "./load-clean-the-list.js";
import { hrefs } from "./dedupe-presentation.js";
import { isOpen, loadIssues } from "./load-issues.js";

export const CASES_TAB = "cases";

// The tabs above a case type's case list: the list itself, then each page
// the user may open, with a count of what still needs doing.
export const buildNavigation = async ({
  caseType,
  user,
  workflow,
  current,
}) => {
  const pages = Object.entries(workflow.caseListPages).filter(([, tab]) =>
    canOpenPage(user, workflow, tab),
  );
  const tabs = await Promise.all(
    pages.map(async ([pageKey, tab]) => {
      const page = pageFor(workflow, pageKey);
      const open = (await loadIssues(page)).filter(isOpen).length;
      return {
        id: pageKey,
        text: tab.title,
        href: hrefs.page(page),
        ...(open && {
          badge: {
            text: String(open),
            label: `Issues not ${page.definition.journey.status(page.definition.journey.completedStatus).text.toLowerCase()}:`,
          },
        }),
      };
    }),
  );
  return {
    label: "Case lists",
    items: [
      { id: CASES_TAB, text: "Cases", href: hrefs.cases(caseType) },
      ...tabs,
    ].map((tab) => ({ ...tab, current: tab.id === current })),
  };
};
