import Boom from "@hapi/boom";

export const findDedupeGroup = ({ page, cases, groupKey }) => {
  const group = page.findGroup(cases, groupKey);

  if (!group) {
    throw Boom.notFound(
      `Group "${groupKey}" not found for page "${page.pageId}"`,
    );
  }

  return group;
};
