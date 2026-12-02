import { IssueRuleError } from "./dedupe-errors.js";

const CRM_ID_MAX = 40;
const NOTE_MAX = 2000;

// The caseworker has already contacted the customer in the CRM. This records
// where, so the contact can be found from every application on the issue.
export class CustomerContact {
  constructor({ crmId, note }) {
    const id = String(crmId ?? "").trim();
    const text = String(note ?? "")
      .replace(/\r\n/g, "\n")
      .trim();
    if (!id) throw new IssueRuleError("Enter the CRM ID", "crmId");
    if (id.length > CRM_ID_MAX) {
      throw new IssueRuleError(
        `CRM ID must be ${CRM_ID_MAX} characters or less`,
        "crmId",
      );
    }
    if (text.length > NOTE_MAX) {
      throw new IssueRuleError(
        `Note must be ${NOTE_MAX} characters or less`,
        "note",
      );
    }
    this.crmId = id;
    this.note = text;
  }

  get caseNoteText() {
    return this.note
      ? `CRM ID: ${this.crmId}\n\n${this.note}`
      : `CRM ID: ${this.crmId}`;
  }
}
