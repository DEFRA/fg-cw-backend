import Boom from "@hapi/boom";
import { logger } from "../../common/logger.js";
import { resolveJSONPath } from "../../common/resolve-json.js";
import {
  CommsRequestEvent,
  InvalidCommsRequestError,
} from "../events/comms-request.event.js";

const createRequest = (props) => {
  try {
    return { request: new CommsRequestEvent(props), reasons: [] };
  } catch (error) {
    if (!(error instanceof InvalidCommsRequestError)) {
      throw error;
    }

    return { request: null, reasons: error.reasons };
  }
};

const buildCommsRequest = async ({ comms, kase }) => {
  const { templateData, missing } = await comms.resolvePersonalisation(kase);
  const { request, reasons } = createRequest({
    comms,
    caseRef: kase.caseRef,
    workflowCode: kase.workflowCode,
    crn: await resolveJSONPath({ root: kase, path: comms.crn }),
    sbi: await resolveJSONPath({ root: kase, path: comms.sbi }),
    templateData,
  });

  const allReasons = [
    ...reasons,
    ...missing.map(
      ({ key }) => `"templateData.${key}" could not be found on the case`,
    ),
  ];

  if (allReasons.length === 0) {
    return { comms, request };
  }

  // The log names the paths, for whoever fixes the config or the case. The
  // caseworker only needs to know which value is missing.
  const logged = [
    ...reasons,
    ...missing.map(({ key, path }) => `no "${key}" at ${path}`),
  ];
  logger.warn(
    `Cannot send comms "${comms.code}" for case ${kase.caseRef} in workflow ${kase.workflowCode}: ${logged.join(", ")}`,
  );

  // Stored workflows may predate comms names, so fall back to the code.
  throw Boom.badData(
    `Cannot send "${comms.name ?? comms.code}": ${allReasons.join(", ")}`,
  );
};

// One request to the grants comms orchestrator for each comms code a
// transition sends, with the comms entry it was built from. The CRN and SBI are
// read from the case.
//
// templateData holds every placeholder the Notify template uses, from the comms
// personalisation: paths are read from the case, text is sent as it is, and an
// empty value is left for the orchestrator to fill from the DAL. A path that
// finds nothing on the case stops the request, so no email goes out with a
// blank in it. It is what the
// customer reads, so a placeholder can repeat a field of the request in a
// readable form: the request's grantType is the grant's code
// ("pigs-might-fly"), while a grantType placeholder is its name
// ("Pigs Might Fly").
//
// A request that fails validation, such as one for a case with no CRN or a
// placeholder value the case doesn't have, is the caller's to fix, so it is a
// 422 naming the comms and every value at fault.
export const buildCommsRequests = ({ workflow, kase, sendComms = [] }) =>
  Promise.all(
    sendComms.map((code) =>
      buildCommsRequest({ comms: workflow.findComms(code), kase }),
    ),
  );
