import {
  RECIPIENT_BOTH,
  RECIPIENT_CRN,
  RECIPIENT_SBI,
} from "@defra/grants-comms-publisher";
import Joi from "joi";
import {
  compileJSONataExpression,
  isJSONataExpression,
  isRootRef,
  isRowRef,
} from "../../common/resolve-json.js";
import { validateProps } from "../../common/validation.js";
import { Code } from "../schemas/task.schema.js";

const checkPath = (value, helpers, { allowText }) => {
  if (isRowRef(value)) {
    return helpers.error("casePath.row");
  }

  if (isJSONataExpression(value)) {
    if (value.includes("@.")) {
      return helpers.error("casePath.row");
    }

    try {
      compileJSONataExpression(value);
    } catch (error) {
      return helpers.error("casePath.jsonata", { reason: error.message });
    }

    return value;
  }

  if (isRootRef(value)) {
    return value === "$." ? helpers.error("casePath.base") : value;
  }

  return allowText ? value : helpers.error("casePath.base");
};

const messages = {
  "casePath.base":
    '{{#label}} must be a path into the case ("$." or "jsonata:")',
  "casePath.jsonata":
    "{{#label}} must be a valid JSONata expression: {{#reason}}",
  "casePath.row":
    '{{#label}} cannot refer to a row ("@."): comms are resolved against the case',
};

const CasePath = Joi.string()
  .custom((value, helpers) => checkPath(value, helpers, { allowText: false }))
  .messages(messages);

// An empty value is a placeholder the orchestrator fills, such as a name it
// looks up from the DAL.
const PersonalisationValue = Joi.string()
  .allow("")
  .custom((value, helpers) => checkPath(value, helpers, { allowText: true }))
  .messages(messages);

// GOV.UK Notify gives its ids as hyphenated UUIDs. Joi's guid() would also
// accept colons, no separators and braces, so a mistyped id could get through.
export const NotifyId = Joi.string()
  .pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .messages({
    "string.pattern.base":
      "{{#label}} must be a UUID in the form xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  });

export class WorkflowComms {
  constructor(props) {
    const value = validateProps(
      props,
      WorkflowComms.validationSchema,
      `WorkflowComms "${props?.code}"`,
    );

    this.code = value.code;
    this.name = value.name;
    this.notifyTemplateId = value.notifyTemplateId;
    this.recipient = value.recipient;
    this.crn = value.crn;
    this.sbi = value.sbi;
    this.personalisation = value.personalisation;
    this.emailReplyToId = value.emailReplyToId;
  }

  static fromDefinition(definition) {
    validateProps(
      definition,
      WorkflowComms.definitionSchema,
      `WorkflowComms "${definition?.code}"`,
    );

    return new WorkflowComms(definition);
  }
}

WorkflowComms.validationSchema = Joi.object({
  code: Joi.string().required(),
  name: Joi.string().optional(),
  notifyTemplateId: Joi.string().required(),
  recipient: Joi.string().required(),
  crn: Joi.string().required(),
  sbi: Joi.string().required(),
  personalisation: Joi.object()
    .pattern(Joi.string(), Joi.string().allow(""))
    .optional(),
  emailReplyToId: Joi.string().optional(),
}).label("WorkflowComms");

WorkflowComms.definitionSchema = Joi.object({
  code: Code.required(),
  name: Joi.string().required(),
  notifyTemplateId: NotifyId.required(),
  // Who the grants comms orchestrator sends to: the business, the customer or
  // both. The values come from the publisher package, so this rule matches the
  // orchestrator's schema.
  recipient: Joi.string()
    .valid(RECIPIENT_SBI, RECIPIENT_CRN, RECIPIENT_BOTH)
    .required(),
  crn: CasePath.required(),
  sbi: CasePath.required(),
  personalisation: Joi.object()
    .pattern(Joi.string(), PersonalisationValue)
    .optional(),
  emailReplyToId: NotifyId.optional(),
}).label("WorkflowComms");
