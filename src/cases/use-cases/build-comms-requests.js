import { resolveJSONPath } from "../../common/resolve-json.js";
import { CommsRequestEvent } from "../events/comms-request.event.js";

// One request to the grants comms orchestrator for each comms code a
// transition sends. Only the CRN and SBI are read from the case: the
// orchestrator looks up everything else, so templateData stays empty. A
// missing CRN or SBI fails the event's own validation, which names the comms.
export const buildCommsRequests = ({ workflow, kase, sendComms = [] }) =>
  Promise.all(
    sendComms.map(async (code) => {
      const comms = workflow.findComms(code);

      return new CommsRequestEvent({
        comms,
        caseRef: kase.caseRef,
        workflowCode: kase.workflowCode,
        crn: await resolveJSONPath({ root: kase, path: comms.crn }),
        sbi: await resolveJSONPath({ root: kase, path: comms.sbi }),
      });
    }),
  );
