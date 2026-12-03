// Which live applications currently make up an issue. Calculated on every
// read from the cases themselves; it is never stored, so a late application
// or a withdrawal is reflected straight away. Cases in an excluded status
// (withdrawn, rejected) are never members.
//
// Each member is a narrow projection of a case: id, caseRef, createdAt,
// statusCode and the payload fields the configuration reads (`payload`).
export class IssueMembership {
  constructor(key, members) {
    this.key = key;
    this.cases = members;
  }

  // An issue exists while two or more live applications share the key.
  get isIssue() {
    return this.cases.length > 1;
  }

  get caseRefs() {
    return this.cases.map((kase) => kase.caseRef);
  }

  has(caseRef) {
    return this.caseRefs.includes(caseRef);
  }
}
