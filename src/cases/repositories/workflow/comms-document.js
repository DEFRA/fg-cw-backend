export class CommsDocument {
  constructor(comms) {
    this.code = comms.code;
    this.name = comms.name;
    this.notifyTemplateId = comms.notifyTemplateId;
    this.recipient = comms.recipient;
    this.crn = comms.crn;
    this.sbi = comms.sbi;

    if (comms.personalisation !== undefined) {
      this.personalisation = { ...comms.personalisation };
    }

    if (comms.emailReplyToId !== undefined) {
      this.emailReplyToId = comms.emailReplyToId;
    }
  }

  static createMock(props) {
    return new CommsDocument({
      code: "DRAFT_AGREEMENT_READY",
      name: "Draft Agreement Ready",
      notifyTemplateId: "5f2b8c4e-9d1a-4c3b-8e7f-1a2b3c4d5e6f",
      recipient: "both",
      crn: "$.payload.identifiers.crn",
      sbi: "$.payload.identifiers.sbi",
      personalisation: { caseRef: "$.caseRef" },
      ...props,
    });
  }
}
