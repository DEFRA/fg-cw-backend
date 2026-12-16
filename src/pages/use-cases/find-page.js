import Boom from "@hapi/boom";
import { findPageType, RESERVED_PAGE_ID } from "../models/page-types.js";

const findDefinition = (workflow, pageId) => {
  const pages = workflow.pages ?? {};

  return pageId !== RESERVED_PAGE_ID && Object.hasOwn(pages, pageId)
    ? pages[pageId]
    : null;
};

// The page of the given type at pageId. The case list and keys a page
// definition only inherits, such as "toString", are not pages.
export const findPage = (workflow, pageId, pageType) => {
  const definition = findDefinition(workflow, pageId);

  if (definition?.pageType !== pageType || !findPageType(pageType)) {
    throw Boom.notFound(
      `Page "${pageId}" not found for case type "${workflow.code}"`,
    );
  }

  return findPageType(pageType).from(pageId, definition);
};
