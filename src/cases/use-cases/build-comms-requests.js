import Boom from "@hapi/boom";
import { logger } from "../../common/logger.js";
import { resolveJSONPath } from "../../common/resolve-json.js";
import {
  CommsRequestEvent,
  InvalidCommsRequestError,
} from "../events/comms-request.event.js";

const buildCommsRequest = async ({ comms, kase }) => {
  try {
    return new CommsRequestEvent({
      comms,
      caseRef: kase.caseRef,
      workflowCode: kase.workflowCode,
      crn: await resolveJSONPath({ root: kase, path: comms.crn }),
      sbi: await resolveJSONPath({ root: kase, path: comms.sbi }),
    });
  } catch (error) {
    if (!(error instanceof InvalidCommsRequestError)) {
      throw error;
    }

    logger.warn(
      `Cannot send comms "${comms.code}" for case ${kase.caseRef} in workflow ${kase.workflowCode}: ${error.message}`,
    );

    // Stored workflows may predate comms names, so fall back to the code.
    throw Boom.badData(
      `Cannot send "${comms.name ?? comms.code}": ${error.reasons.join(", ")}`,
    );
  }
};

// One request to the grants comms orchestrator for each comms code a
// transition sends. Only the CRN and SBI are read from the case: the
// orchestrator looks up everything else, so templateData stays empty. A
// request that fails validation, such as one for a case with no CRN, is the
// caller's to fix, so it is a 422 naming the comms.
export const buildCommsRequests = ({ workflow, kase, sendComms = [] }) =>
  Promise.all(
    sendComms.map((code) =>
      buildCommsRequest({ comms: workflow.findComms(code), kase }),
    ),
  );
