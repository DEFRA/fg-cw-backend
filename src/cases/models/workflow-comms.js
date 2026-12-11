import Joi from "joi";
import jsonata from "jsonata";
import { validateProps } from "../../common/validation.js";
import { Code } from "../schemas/task.schema.js";

const JSONATA_PREFIX = "jsonata:";

const checkJsonata = (value, helpers) => {
  try {
    jsonata(value.slice(JSONATA_PREFIX.length));
  } catch (error) {
    return helpers.error("casePath.jsonata", { reason: error.message });
  }

  return value;
};

const isJsonPath = (value) => /^\$\..+/.test(value);

const messages = {
  "casePath.base":
    '{{#label}} must be a path into the case ("$." or "jsonata:")',
  "casePath.jsonata":
    "{{#label}} must be a valid JSONata expression: {{#reason}}",
};

const CasePath = Joi.string()
  .custom((value, helpers) => {
    if (value.startsWith(JSONATA_PREFIX)) {
      return checkJsonata(value, helpers);
    }

    return isJsonPath(value) ? value : helpers.error("casePath.base");
  })
  .messages(messages);

const PersonalisationValue = Joi.string()
  .custom((value, helpers) => {
    if (value.startsWith(JSONATA_PREFIX)) {
      return checkJsonata(value, helpers);
    }

    if (value.startsWith("$.") && !isJsonPath(value)) {
      return helpers.error("casePath.base");
    }

    return value;
  })
  .messages(messages);

// GOV.UK Notify gives its ids as hyphenated UUIDs. Joi's guid() would also
// accept colons, no separators and braces, so a mistyped id could get through.
const NotifyId = Joi.string()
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
  notifyTemplateId: Joi.string().required(),
  recipient: Joi.string().required(),
  crn: Joi.string().required(),
  sbi: Joi.string().required(),
  personalisation: Joi.object().pattern(Joi.string(), Joi.string()).optional(),
  emailReplyToId: Joi.string().optional(),
}).label("WorkflowComms");

WorkflowComms.definitionSchema = Joi.object({
  code: Code.required(),
  notifyTemplateId: NotifyId.required(),
  recipient: CasePath.required(),
  crn: CasePath.required(),
  sbi: CasePath.required(),
  personalisation: Joi.object()
    .pattern(Joi.string(), PersonalisationValue)
    .optional(),
  emailReplyToId: NotifyId.optional(),
}).label("WorkflowComms");
