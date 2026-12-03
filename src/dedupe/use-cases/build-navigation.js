import { canOpenPage, pageFor } from "./load-clean-the-list.js";
import { hrefs } from "./dedupe-presentation.js";
import { isOpen, loadIssues } from "./load-issues.js";

export const CASES_TAB = "cases";

// The tabs above a case type's case list: the list itself, then its dedupe
// page when the user may open it, with the configured badge counting the
// groups not yet completed.
export const buildNavigation = async ({
  caseType,
  user,
  workflow,
  current,
}) => {
  const pageKeys = canOpenPage(user, workflow)
    ? Object.keys(workflow.dedupePages)
    : [];
  const tabs = await Promise.all(
    pageKeys.map(async (pageKey) => {
      const page = pageFor(workflow, pageKey);
      const { content } = page.definition;
      const open = content.showBadge
        ? (await loadIssues(page)).filter(isOpen).length
        : 0;
      return {
        id: pageKey,
        text: page.title,
        href: hrefs.page(page),
        ...(open && {
          badge: {
            text: String(open),
            label: `${content.badgeLabel ?? "Issues not completed"}:`,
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
