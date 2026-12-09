import Joi from "joi";
import jsonata from "jsonata";
import { validateProps } from "../../common/validation.js";
import { Code } from "../schemas/task.schema.js";

const JSONATA_PREFIX = "jsonata:";

// A JSONata expression is compiled here, so one that cannot be evaluated fails
// when the workflow is ingested rather than when an email is sent.
// NB this proves the expression is valid, not that it finds anything.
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

// A path into the case: JSONPath ($.…) or a JSONata expression (jsonata:…).
const CasePath = Joi.string()
  .custom((value, helpers) => {
    if (value.startsWith(JSONATA_PREFIX)) {
      return checkJsonata(value, helpers);
    }

    return isJsonPath(value) ? value : helpers.error("casePath.base");
  })
  .messages(messages);

// A personalisation value: a path into the case, or fixed text.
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

  // A missing or repeated code is reported by the Workflow, naming the entry by its position.
  static fromDefinition(definition) {
    return new WorkflowComms(definition);
  }
}

// Checked on every load, stored workflows included.
WorkflowComms.validationSchema = Joi.object({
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
