import { ObjectId } from "mongodb";
import { createPagesMock } from "../../models/create-pages-mock.js";
import { CommsDocument } from "./comms-document.js";
import { EndpointDocument } from "./endpoint-document.js";
import { PhaseDocument } from "./phase-document.js";
import { RequiredRolesDocument } from "./required-roles-document.js";

export class WorkflowDocument {
  constructor(props) {
    this._id = props._id
      ? ObjectId.createFromHexString(props._id)
      : new ObjectId();

    this.code = props.code;
    this.schemeName = props.schemeName;
    this.version = props.version;
    this.pages = props.pages;
    this.phases = props.phases.map((phase) => new PhaseDocument(phase));
    this.requiredRoles = new RequiredRolesDocument(props.requiredRoles);
    this.definitions = props.definitions;
    this.templates = props.templates;
    this.endpoints = mapEndpoints(props.endpoints);

    // Only include externalActions if it's defined and not null
    if (props.externalActions !== null && props.externalActions !== undefined) {
      this.externalActions = props.externalActions;
    }

    // Only stored for a workflow that defines comms.
    if (props.comms !== null && props.comms !== undefined) {
      this.comms = props.comms.map((comms) => new CommsDocument(comms));
    }
  }

  static createMock(props) {
    return new WorkflowDocument({
      code: "workflow-code",
      version: "0.0.0",
      pages: createPagesMock(),
      phases: [PhaseDocument.createMock()],
      requiredRoles: {
        allOf: ["ROLE_1", "ROLE_2"],
        anyOf: ["ROLE_3"],
      },
      definitions: {
        key1: "value1",
      },
      templates: {
        testTemplateGroup: {
          testTemplate: {
            content: [{ component: "text", text: "Template content" }],
          },
        },
      },
      endpoints: [EndpointDocument.createMock()],
      externalActions: [
        {
          code: "RECALCULATE_RULES",
          name: "Run calculations again",
          description: "Rerun the business rules validation",
          display: true,
          endpoint: {
            code: "rules-engine-endpoint",
          },
          target: {
            position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
            targetNode: "landGrantsRulesRun",
            dataType: "ARRAY",
            place: "append",
          },
        },
      ],
      ...props,
    });
  }
}

const mapEndpoints = (endpoints) =>
  endpoints?.map((endpoint) => new EndpointDocument(endpoint));
