import Boom from "@hapi/boom";
import { IssueStatus } from "../models/issue.js";
import { findIssue, findIssues } from "../repositories/issue.repository.js";
import {
  findMembership,
  findMemberships,
} from "../repositories/issue-membership.repository.js";

// Pairs each calculated membership with its stored issue state.
export const loadIssues = async (page) => {
  const memberships = await findMemberships(page.caseType, page.definition);
  const issues = await findIssues(memberships.map(({ key }) => key));
  return memberships.map((membership, index) => ({
    membership,
    issue: issues[index],
  }));
};

export const loadIssue = async (page, key, session) => {
  const membership = await findMembership(key, page.definition, session);
  if (!membership.isIssue) throw Boom.notFound("Issue not found");
  return { membership, issue: await findIssue(key, session) };
};

// Recheck required counts as not resolved.
export const isOpen = ({ membership, issue }) =>
  issue.statusFor(membership) !== IssueStatus.RESOLVED;
