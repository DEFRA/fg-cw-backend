import Joi from "joi";
import { validateProps } from "../../common/validation.js";

export const NotificationChannel = {
  EMAIL: "EMAIL",
};

export const NotificationProvider = {
  GRANTS_COMMS: "GRANTS_COMMS",
};

export const NotificationStatus = {
  PENDING: "PENDING",
};

export const NotificationSubjectType = {
  CASE: "CASE",
};

export const NotificationTriggerType = {
  STAGE_OUTCOME: "STAGE_OUTCOME",
};

// Our own record of an email Caseworking asked for, kept because the outbox can
// be cleared. Its id is the request's correlationId, which outcome events will
// carry back. It holds no personal data: the CRN and SBI travel only in the
// request, and recipientRef says who it is for ("sbi", "crn" or "both").
export class Notification {
  static validationSchema = Joi.object({
    _id: Joi.string().required(),
    channel: Joi.string()
      .valid(...Object.values(NotificationChannel))
      .required(),
    provider: Joi.string()
      .valid(...Object.values(NotificationProvider))
      .required(),
    status: Joi.string()
      .valid(...Object.values(NotificationStatus))
      .required(),
    subject: Joi.object({
      type: Joi.string()
        .valid(...Object.values(NotificationSubjectType))
        .required(),
      caseRef: Joi.string().required(),
      workflowCode: Joi.string().required(),
    }).required(),
    trigger: Joi.object({
      type: Joi.string()
        .valid(...Object.values(NotificationTriggerType))
        .required(),
      actionCode: Joi.string().required(),
      createdBy: Joi.string().required(),
    }).required(),
    template: Joi.object({
      commsCode: Joi.string().required(),
      name: Joi.string().optional(),
      templateId: Joi.string().required(),
    }).required(),
    recipientRef: Joi.string().required(),
    createdAt: Joi.string().isoDate().required(),
  }).label("Notification");

  constructor(props) {
    const value = validateProps(
      props,
      Notification.validationSchema,
      `Notification "${props?._id}"`,
    );

    this._id = value._id;
    this.channel = value.channel;
    this.provider = value.provider;
    this.status = value.status;
    this.subject = {
      type: value.subject.type,
      caseRef: value.subject.caseRef,
      workflowCode: value.subject.workflowCode,
    };
    this.trigger = {
      type: value.trigger.type,
      actionCode: value.trigger.actionCode,
      createdBy: value.trigger.createdBy,
    };
    this.template = {
      commsCode: value.template.commsCode,
      ...(value.template.name !== undefined && { name: value.template.name }),
      templateId: value.template.templateId,
    };
    this.recipientRef = value.recipientRef;
    this.createdAt = value.createdAt;
  }

  // An email a caseworker's stage outcome asked for, made from the request
  // published for it and the comms entry it was built from.
  static forStageOutcome({ request, comms, actionCode, createdBy }) {
    return new Notification({
      _id: request.correlationId,
      channel: NotificationChannel.EMAIL,
      provider: NotificationProvider.GRANTS_COMMS,
      status: NotificationStatus.PENDING,
      subject: {
        type: NotificationSubjectType.CASE,
        caseRef: request.eventData.caseReference,
        workflowCode: request.eventData.grantType,
      },
      trigger: {
        type: NotificationTriggerType.STAGE_OUTCOME,
        actionCode,
        createdBy,
      },
      template: {
        commsCode: comms.code,
        name: comms.name,
        templateId: request.eventData.templateId,
      },
      recipientRef: request.eventData.recipient,
      createdAt: request.datetime,
    });
  }

  toDocument() {
    return {
      _id: this._id,
      channel: this.channel,
      provider: this.provider,
      status: this.status,
      subject: { ...this.subject },
      trigger: { ...this.trigger },
      template: { ...this.template },
      recipientRef: this.recipientRef,
      createdAt: this.createdAt,
    };
  }
}
