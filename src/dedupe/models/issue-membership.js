// Which applications currently make up an issue. Calculated on every read
// from the cases themselves; it is never stored, so a late application or a
// withdrawal is reflected straight away.
//
// Each member is a narrow projection of a case: id, caseRef, createdAt,
// statusCode and the payload fields the configuration reads (`payload`).
export class IssueMembership {
  constructor(key, members, definition) {
    this.key = key;
    this.cases = members;
    this.definition = definition;
  }

  // An issue exists while more than one application shares the key, whatever
  // their status, so rejecting a duplicate does not make the issue vanish.
  get isIssue() {
    return this.cases.length > 1;
  }

  get openCases() {
    return this.cases.filter(
      (kase) => !this.definition.isClosed(kase.statusCode),
    );
  }

  get closedCases() {
    return this.cases.filter((kase) =>
      this.definition.isClosed(kase.statusCode),
    );
  }

  get caseRefs() {
    return this.cases.map((kase) => kase.caseRef);
  }

  has(caseRef) {
    return this.caseRefs.includes(caseRef);
  }
}
