import { pageTypes } from "../models/page-types.js";

// What publishing a config version does for its configured pages: each page
// type may refuse the version or set up what its pages need.
export const preparePagesUseCase = async (workflow) => {
  for (const pageType of Object.values(pageTypes)) {
    await pageType.prepare?.(workflow);
  }
};
