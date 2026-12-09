import Joi from "joi";
import { validateProps } from "../../common/validation.js";
import { Code } from "../schemas/task.schema.js";

// A path into the case: JSONPath ($.…) or a JSONata expression (jsonata:…)
const CasePath = Joi.string()
  .pattern(/^(\$\.|jsonata:)/)
  .messages({
    "string.pattern.base":
      '{{#label}} must be a path into the case ("$." or "jsonata:")',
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
  notifyTemplateId: Joi.string().guid().required(),
  recipient: CasePath.required(),
  crn: CasePath.required(),
  sbi: CasePath.required(),
  personalisation: Joi.object().pattern(Joi.string(), Joi.string()).optional(),
  emailReplyToId: Joi.string().guid().optional(),
}).label("WorkflowComms");
