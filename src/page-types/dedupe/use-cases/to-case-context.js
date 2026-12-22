import Boom from "@hapi/boom";
import { logger } from "../../../common/logger.js";

const HTTP_NOT_FOUND = 404;

const createCaseHref = (kase) => `/cases/${encodeURIComponent(kase._id)}`;

// A case whose status the workflow no longer has still gets a row.
// Only a 404 (status removed from the workflow) is degraded; other errors
// propagate so they are not hidden.
const findStatus = (workflow, kase) => {
  try {
    return workflow.getStatus(kase.position);
  } catch (error) {
    if (!Boom.isBoom(error, HTTP_NOT_FOUND)) {
      throw error;
    }

    logger.warn(
      error,
      `Failed to find the status of case ${kase.caseRef}, showing it as unknown`,
    );
    return { name: "Unknown", theme: null };
  }
};

// A group's case as its pages read it through @.: the case, its link and its
// status name and theme.
export const toCaseContext = (workflow, kase) => {
  const status = findStatus(workflow, kase);

  return {
    ...kase,
    caseHref: createCaseHref(kase),
    statusName: status.name,
    statusTheme: status.theme,
  };
};
