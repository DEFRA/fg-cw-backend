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

// A path that can't be read, such as a stored row path or a malformed filter,
// is a fault in the config, not the server, so it is a reason like any other.
const readIdentifier = async (kase, field, path) => {
  try {
    return { value: await resolveJSONPath({ root: kase, path }) };
  } catch (error) {
    return { value: "", failure: { field: `eventData.${field}`, path, error } };
  }
};

const describeFailure = ({ field, error }) =>
  `"${field}" ${error ? "could not be read from" : "could not be found on"} the case`;

const logFailure = ({ field, path, error }) =>
  error
    ? `cannot read "${field}" at ${path}: ${error.message}`
    : `no "${field}" at ${path}`;

const buildCommsRequest = async ({ comms, kase }) => {
  const crn = await readIdentifier(kase, "crn", comms.crn);
  const sbi = await readIdentifier(kase, "sbi", comms.sbi);
  const { templateData, unresolved } = await comms.resolvePersonalisation(kase);

  const { request, reasons } = createRequest({
    comms,
    caseRef: kase.caseRef,
    workflowCode: kase.workflowCode,
    crn: crn.value,
    sbi: sbi.value,
    templateData,
  });

  const failures = [
    crn.failure,
    sbi.failure,
    ...unresolved.map(({ key, path, error }) => ({
      field: `templateData.${key}`,
      path,
      error,
    })),
  ].filter(Boolean);

  // A CRN or SBI that couldn't be read is reported once, not also as empty.
  const otherReasons = reasons.filter(
    (reason) => !failures.some(({ field }) => reason.startsWith(`"${field}"`)),
  );

  if (otherReasons.length === 0 && failures.length === 0) {
    return { comms, request };
  }

  // The log names the paths and errors, for whoever fixes the config or the
  // case. The caseworker only needs to know which value is at fault.
  logger.warn(
    `Cannot send comms "${comms.code}" for case ${kase.caseRef} in workflow ${kase.workflowCode}: ${[...otherReasons, ...failures.map(logFailure)].join(", ")}`,
  );

  throw Boom.badData(
    `Cannot send "${comms.displayName}": ${[...otherReasons, ...failures.map(describeFailure)].join(", ")}`,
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
// A request that fails validation, such as one for a case with no CRN, a
// placeholder value the case doesn't have or a path that can't be read, is the
// caller's to fix, so it is a 422 naming the comms and every value at fault.
export const buildCommsRequests = ({ workflow, kase, sendComms = [] }) =>
  Promise.all(
    sendComms.map((code) =>
      buildCommsRequest({ comms: workflow.findComms(code), kase }),
    ),
  );
