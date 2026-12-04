import { createHash } from "node:crypto";
import { IssueRuleError } from "./dedupe-errors.js";

const scalar = (value) =>
  (typeof value === "string" && value.trim().length > 0) ||
  (typeof value === "number" && Number.isFinite(value));

// What makes applications one issue: the case type plus the configured
// grouping values, such as the SBI. Values keep their type, so "1" and 1 differ.
export class IssueKey {
  constructor(caseType, values) {
    if (!values || Array.isArray(values) || !Object.keys(values).length) {
      throw new IssueRuleError("Invalid issue key");
    }
    if (!Object.values(values).every(scalar)) {
      throw new IssueRuleError("Issue key values must be non-empty scalars");
    }
    this.caseType = caseType;
    this.values = Object.fromEntries(
      Object.entries(values).sort(([a], [b]) => a.localeCompare(b)),
    );
  }

  get canonical() {
    return JSON.stringify(this.values);
  }

  get hash() {
    return createHash("sha256")
      .update(JSON.stringify([this.caseType, this.canonical]))
      .digest("hex");
  }

  // Reversible, so a detail page can query its cases before any issue record
  // exists. It is not a secret: role checks protect every read and write.
  get token() {
    return Buffer.from(this.canonical).toString("base64url");
  }

  equals(other) {
    return this.caseType === other.caseType && this.hash === other.hash;
  }

  static fromToken(caseType, token, names) {
    try {
      const key = new IssueKey(
        caseType,
        JSON.parse(Buffer.from(token, "base64url").toString("utf8")),
      );
      const matches =
        key.token === token &&
        JSON.stringify(Object.keys(key.values)) ===
          JSON.stringify([...names].sort());
      if (!matches) throw new Error("Key does not match the definition");
      return key;
    } catch {
      throw new IssueRuleError("Invalid issue key");
    }
  }
}
