import Joi from "joi";
import {
  dedupePageSchema,
  pageIdPattern,
} from "../../dedupe/schemas/dedupe-page.schema.js";
import { requiredRolesSchema } from "./requiredRoles.schema.js";
import { Phase } from "./task.schema.js";

export const componentSchema = Joi.object({
  id: Joi.string().optional(),
  component: Joi.string().optional(),
})
  .unknown()
  .label("Component");

export const bannerSchema = Joi.object({
  title: Joi.object({
    text: Joi.string().allow("").optional(),
    type: Joi.string().required(),
  }),
  summary: Joi.object()
    .pattern(
      Joi.string(),
      Joi.object({
        label: Joi.string().required(),
        text: Joi.string().allow("").optional(),
        type: Joi.string()
          .valid("string", "number", "boolean", "date")
          .required(),
        format: Joi.string().optional(),
      }),
    )
    .optional(),
}).unknown(true);

const caseSchema = Joi.object({
  banner: bannerSchema.required(),
  tabLinks: Joi.array().optional(),
  tabs: Joi.object()
    .pattern(
      Joi.string(),
      Joi.object({
        title: Joi.string().optional(),
        renderIf: Joi.string().optional(),
        link: Joi.object().optional(),
        content: Joi.array().items(componentSchema).min(1).required(),
      }).unknown(true),
    )
    .unknown(true)
    .required(),
}).unknown(true);

const ExternalActionTarget = Joi.object({
  targetNode: Joi.string().required(),
  dataType: Joi.string().valid("ARRAY", "OBJECT").required(),
  position: Joi.string().allow(null).required(),
  key: Joi.string().optional(),
  place: Joi.string().valid("append").required(),
}).label("ExternalActionTarget");

const ExternalActionEndpoint = Joi.object({
  code: Joi.string().required(),
  endpointParams: Joi.object().optional(),
}).label("ExternalActionEndpoint");

const Endpoint = Joi.object({
  code: Joi.string().required(),
  service: Joi.string().required(),
  path: Joi.string().required(),
  method: Joi.string().required(),
}).label("Endpoint");

const ExternalAction = Joi.object({
  code: Joi.string().required(),
  name: Joi.string().required(),
  description: Joi.string().optional(),
  display: Joi.boolean().required(),
  endpoint: Joi.alternatives()
    .try(Joi.string(), ExternalActionEndpoint)
    .required(),
  target: ExternalActionTarget.allow(null).required(),
}).label("ExternalAction");

const WorkflowData = Joi.object({
  code: Joi.string()
    .pattern(/^[a-zA-Z0-9-]+$/)
    .required(),
  schemeName: Joi.string().optional().label("schemeName"),
  version: Joi.string()
    .pattern(/^\d+\.\d+\.\d+$/)
    .optional()
    .label("version"),
  // `cases` holds the case details pages; any other key is a page of its
  // own, such as a `dedupe` page (Clean the list).
  pages: Joi.object({
    cases: Joi.object({
      details: caseSchema.required(),
    }),
  }).pattern(pageIdPattern, dedupePageSchema),
  phases: Joi.array().items(Phase).min(1).required(),
  requiredRoles: requiredRolesSchema.required(),
  definitions: Joi.object().optional(),
  externalActions: Joi.array().items(ExternalAction).optional(),
  endpoints: Joi.array().items(Endpoint).required(),
}).unknown(true);

const Workflow = WorkflowData.keys({
  _id: Joi.string().hex().length(24).required(),
}).label("Workflow");

export const workflowSchema = {
  WorkflowData,
  Workflow,
};
