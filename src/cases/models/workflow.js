import Boom from "@hapi/boom";
import Joi from "joi";
import { ObjectId } from "mongodb";
import { validateProps } from "../../common/validation.js";
import {
  pagesSchema,
  RESERVED_PAGE_ID,
} from "../schemas/dedupe-page.schema.js";
import { requiredRolesSchema } from "../schemas/requiredRoles.schema.js";
import { uniqueCodes } from "../schemas/unique-codes.schema.js";
import { createPagesMock } from "./create-pages-mock.js";
import { DedupePage } from "./dedupe-page.js";
import { Position } from "./position.js";
import { RequiredAppRoles } from "./required-app-roles.js";
import { WorkflowComms } from "./workflow-comms.js";
import { WorkflowEndpoint } from "./workflow-endpoint.js";
import { WorkflowExternalAction } from "./workflow-external-action.js";
import { WorkflowPhase } from "./workflow-phase.js";

const caseDetailsTabs = (pages) => pages?.cases?.details?.tabs;

export class Workflow {
  constructor(props) {
    this._id = props._id || new ObjectId().toHexString();
    this.code = props.code;
    this.schemeName = props.schemeName;
    this.version = props.version;
    this.pages = props.pages;
    this.phases = props.phases;
    this.requiredRoles = props.requiredRoles;
    this.definitions = props.definitions;
    this.templates = props.templates;
    this.externalActions = props.externalActions;
    this.endpoints = props.endpoints;
    this.comms = props.comms;
  }

  // Only a published definition is held to these rules: a stored workflow has
  // to load as it is.
  static fromDefinition(definition, version) {
    validateProps(
      definition,
      Workflow.definitionSchema,
      `Workflow "${definition?.code}"`,
    );

    const endpoints = (definition.endpoints ?? []).map(
      WorkflowEndpoint.fromDefinition,
    );

    const workflow = new Workflow({
      ...definition,
      version,
      phases: definition.phases.map(WorkflowPhase.fromDefinition),
      endpoints,
      externalActions: definition.externalActions?.map((action) =>
        WorkflowExternalAction.fromDefinition(action, endpoints),
      ),
      comms: definition.comms?.map(WorkflowComms.fromDefinition),
    });

    workflow.#assertInitialPosition();
    workflow.#assertTransitionTargetsExist();
    workflow.#assertTabActionsExist();
    workflow.#assertSendCommsExist();
    workflow.#assertDedupePages();

    return workflow;
  }

  #invalid(message) {
    return Boom.badRequest(`Invalid Workflow "${this.code}": ${message}`);
  }

  #assertInitialPosition() {
    const status = this.phases[0]?.stages[0]?.statuses[0];

    if (!status) {
      throw this.#invalid(
        "it has no initial position, its first phase needs a stage with a status",
      );
    }
  }

  hasPosition(position) {
    return this.phases.some(
      (phase) =>
        phase.code === position.phaseCode &&
        phase.stages.some(
          (stage) =>
            stage.code === position.stageCode &&
            stage.statuses.some(
              (status) => status.code === position.statusCode,
            ),
        ),
    );
  }

  #transitions() {
    return this.phases.flatMap((phase) =>
      phase.stages.flatMap((stage) =>
        stage.statuses.flatMap((status) =>
          status.transitions.map((transition) => ({
            from: new Position({
              phaseCode: phase.code,
              stageCode: stage.code,
              statusCode: status.code,
            }),
            to: transition.targetPosition,
            sendComms: transition.sendComms,
          })),
        ),
      ),
    );
  }

  #assertTransitionTargetsExist() {
    const missing = this.#transitions()
      .filter(({ to }) => !this.hasPosition(to))
      .map(({ from, to }) => `${from} -> ${to}`);

    if (missing.length > 0) {
      throw this.#invalid(
        `it has transitions to positions it does not contain: ${missing.join(", ")}`,
      );
    }
  }

  #assertSendCommsExist() {
    const missing = this.#transitions().flatMap(({ from, to, sendComms }) =>
      (sendComms ?? [])
        .filter((code) => !this.findComms(code))
        .map((code) => `${from} -> ${to} sends "${code}"`),
    );

    if (missing.length > 0) {
      throw this.#invalid(
        `it has transitions that send comms it does not define: ${missing.join(", ")}`,
      );
    }
  }

  #tabActions() {
    const tabs = caseDetailsTabs(this.pages) ?? {};

    return Object.entries(tabs).flatMap(([tabId, tab]) =>
      Object.entries(tab.action ?? {}).map(([key, actionCode]) => ({
        tabId,
        key,
        actionCode,
      })),
    );
  }

  #assertTabActionsExist() {
    const missing = this.#tabActions().find(
      ({ actionCode }) => !this.findExternalAction(actionCode),
    );

    if (missing) {
      throw this.#invalid(
        `tab "${missing.tabId}" action "${missing.key}" names external action "${missing.actionCode}", which is not defined`,
      );
    }
  }

  #assertDedupePages() {
    const pages = this.dedupePages();

    if (pages.length > 1) {
      const pageIds = pages.map(({ pageId }) => `"${pageId}"`).join(", ");
      throw this.#invalid(
        `it has more than one dedupe page (${pageIds}), it can have one`,
      );
    }

    for (const page of pages) {
      this.#assertPageIdNotReserved(page);
      this.#assertDedupeScopeExists(page);
      this.#assertDedupeColumnsHaveData(page);
      this.#assertDedupeGroupKeysUnique(page);
    }
  }

  #assertPageIdNotReserved({ pageId }) {
    if (pageId === RESERVED_PAGE_ID) {
      throw this.#invalid(
        `page "${pageId}" is the case list, so it cannot be a dedupe page`,
      );
    }
  }

  #assertDedupeScopeExists({ pageId, scope }) {
    const { phase, stage, excludeStatuses } = scope;
    const phaseDefinition = this.phases.find((p) => p.code === phase);

    if (!phaseDefinition) {
      throw this.#invalid(
        `page "${pageId}" scope.phase "${phase}" is not one of its phases`,
      );
    }

    if (!phaseDefinition.stages.some((s) => s.code === stage)) {
      throw this.#invalid(
        `page "${pageId}" scope.stage "${stage}" is not one of its positions`,
      );
    }

    const notFound = excludeStatuses.find(
      (statusCode) =>
        !this.hasPosition(
          new Position({ phaseCode: phase, stageCode: stage, statusCode }),
        ),
    );

    if (notFound) {
      throw this.#invalid(
        `page "${pageId}" scope.excludeStatuses "${notFound}" is not one of its positions`,
      );
    }
  }

  #assertDedupeColumnsHaveData({ pageId, configuration }) {
    const missing = Object.keys(configuration.columns).find(
      (key) => !Object.hasOwn(configuration.data, key),
    );

    if (missing) {
      throw this.#invalid(
        `page "${pageId}" columns.${missing} has no matching data.${missing}`,
      );
    }
  }

  #assertDedupeGroupKeysUnique(page) {
    const names = page.groupKeyNames;
    const repeated = names.find((name, i) => names.indexOf(name) !== i);

    if (repeated) {
      throw this.#invalid(
        `page "${page.pageId}" groupBy has more than one entry ending in "${repeated}", so @.key.${repeated} would clash`,
      );
    }
  }

  dedupePages() {
    return Object.entries(this.pages ?? {})
      .filter(([, page]) => DedupePage.isDedupePage(page))
      .map(([pageId, page]) => DedupePage.from(pageId, page));
  }

  findDedupePage(pageId) {
    const pages = this.pages ?? {};
    const page = Object.hasOwn(pages, pageId) ? pages[pageId] : null;

    if (pageId === RESERVED_PAGE_ID || !DedupePage.isDedupePage(page)) {
      return null;
    }

    return DedupePage.from(pageId, page);
  }

  findTask({ phaseCode, stageCode, taskGroupCode, taskCode }) {
    const task = this.findPhase(phaseCode)
      .findStage(stageCode)
      .findTaskGroup(taskGroupCode)
      .findTask(taskCode);

    return task;
  }

  validateStageActionComment({ position, actionCode, comment }) {
    const action = this.getStage(position).getActionByCode(
      position,
      actionCode,
    );

    if (!action) {
      throw Boom.notFound(
        `Action with code "${actionCode}" not found for position ${position}`,
      );
    }

    this.validateComment({
      phaseCode: position.phaseCode,
      stageCode: position.stageCode,
      actionCode,
      action,
      comment,
    });

    return true;
  }

  hasPhase(phaseCode) {
    return this.phases.some((phase) => phase.code === phaseCode);
  }

  hasTask({ phaseCode, stageCode, taskGroupCode, taskCode }) {
    const phase = this.phases.find((p) => p.code === phaseCode);
    const stage = phase?.stages.find((s) => s.code === stageCode);
    const group = stage?.taskGroups.find((g) => g.code === taskGroupCode);
    return Boolean(group?.hasTask(taskCode));
  }

  findPhase(phaseCode) {
    const phase = this.phases.find((p) => p.code === phaseCode);

    if (!phase) {
      throw Boom.badRequest(`Phase with code "${phaseCode}" not found`);
    }

    return phase;
  }

  getStage(position) {
    return this.findPhase(position.phaseCode).findStage(position.stageCode);
  }

  getApplicableRoles(position, task) {
    const phase = this.findPhase(position.phaseCode);
    const stage = phase.findStage(position.stageCode);
    return (
      [task?.requiredRoles, stage.requiredRoles, phase.requiredRoles].find(
        (roles) => roles && (roles.allOf.length || roles.anyOf.length),
      ) ?? this.requiredRoles
    );
  }

  getStatus(position) {
    return this.getStage(position).getStatus(position.statusCode);
  }

  isFor(code) {
    return this.code === code;
  }

  getSchemeName() {
    return this.schemeName ?? this.code;
  }

  getTransitionForTargetPosition(casePosition, targetPosition) {
    const transitions = this.getStatus(casePosition).transitions;
    const targetTransition = transitions.find((transition) =>
      transition.targetPosition.equals(targetPosition),
    );

    return targetTransition;
  }

  canClose(targetPosition) {
    return this.getStatus(targetPosition).closes;
  }

  validateComment({ phaseCode, stageCode, actionCode, action, comment }) {
    if (this.isMissingRequiredComment(action, comment)) {
      throw Boom.badRequest(
        `Phase "${phaseCode}", Stage "${stageCode}", Action "${actionCode}" requires a comment`,
      );
    }
  }

  isMissingRequiredComment(action, comment) {
    return action.comment?.mandatory && !comment?.trim();
  }

  getInitialPosition() {
    const [phase] = this.phases;
    const [stage] = phase.stages;
    const [status] = stage.statuses;

    return new Position({
      phaseCode: phase.code,
      stageCode: stage.code,
      statusCode: status.code,
    });
  }

  getNextPosition(position, actionCode) {
    const stage = this.getStage(position);
    const transition = stage.getTransition(position, actionCode);

    if (!transition) {
      throw new Error(
        `Workflow ${this.code} does not support transition from ${position} with action ${actionCode}`,
      );
    }

    return transition.targetPosition;
  }

  findExternalAction(actionCode) {
    if (typeof actionCode !== "string" || !this.externalActions) {
      return null;
    }

    return this.externalActions.find((action) => action.code === actionCode);
  }

  findEndpoint(endpointCode) {
    if (!this.endpoints) {
      return null;
    }

    return this.endpoints.find((endpoint) => endpoint.code === endpointCode);
  }

  findComms(commsCode) {
    if (!this.comms) {
      return null;
    }

    return this.comms.find((comms) => comms.code === commsCode) ?? null;
  }

  static createMock(props) {
    return new Workflow({
      code: "workflow-code",
      version: "0.0.0",
      pages: createPagesMock(),
      phases: [WorkflowPhase.createMock(1), WorkflowPhase.createMock(2)],
      requiredRoles: new RequiredAppRoles({
        allOf: ["ROLE_1", "ROLE_2"],
        anyOf: ["ROLE_3"],
      }),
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
      endpoints: [WorkflowEndpoint.createMock()],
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

Workflow.definitionSchema = Joi.object({
  _id: Joi.string().hex().length(24).optional(),
  code: Joi.string()
    .pattern(/^[a-zA-Z0-9-]+$/)
    .required(),
  requiredRoles: requiredRolesSchema.required(),
  pages: pagesSchema.optional(),
  phases: uniqueCodes.required(),
  endpoints: uniqueCodes.optional(),
  externalActions: uniqueCodes.allow(null).optional(),
  comms: uniqueCodes.optional(),
}).unknown();
