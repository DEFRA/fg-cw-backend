import Joi from "joi";
import {
  assignIssuesUseCase,
  viewAssignIssuesUseCase,
} from "../use-cases/assign-issues.use-case.js";
import {
  updateIssueUseCase,
  viewIssueFormUseCase,
} from "../use-cases/update-issue.use-case.js";
import {
  viewCaseTypeNavigationUseCase,
  viewCleanTheListUseCase,
  viewIssueUseCase,
} from "../use-cases/view-clean-the-list.use-case.js";
import {
  assignPayload,
  assignQuery,
  issueActionParams,
  issueActionPayload,
  issueFormParams,
  issueParams,
  pageParams,
} from "../schemas/clean-the-list-request.schema.js";

const page = "/types/{caseType}/pages/{pageKey}";
const issue = `${page}/issues/{issueKey}`;

const user = (request) => request.auth.credentials.user;

// A refused change answers with the page to show again and its status code.
const reply = (h, result) =>
  result.status ? h.response(result.page).code(result.status) : result;

const options = (description, validate) => ({
  tags: ["api"],
  description,
  validate,
});

export const cleanTheListRoutes = [
  {
    method: "GET",
    path: "/types/{caseType}/navigation",
    options: options("Tabs above a case type's case list", {
      params: Joi.object({ caseType: pageParams.extract("caseType") }),
    }),
    handler: (request) =>
      viewCaseTypeNavigationUseCase({
        caseType: request.params.caseType,
        user: user(request),
      }),
  },
  {
    method: "GET",
    path: page,
    options: options("View Clean the list", { params: pageParams }),
    handler: (request) =>
      viewCleanTheListUseCase({ ...request.params, user: user(request) }),
  },
  {
    method: "GET",
    path: issue,
    options: options("View a Clean the list issue", { params: issueParams }),
    handler: (request) =>
      viewIssueUseCase({ ...request.params, user: user(request) }),
  },
  {
    method: "GET",
    path: `${issue}/{action}`,
    options: options("View an issue's contact or completion form", {
      params: issueFormParams,
    }),
    handler: (request) =>
      viewIssueFormUseCase({ ...request.params, user: user(request) }),
  },
  {
    method: "POST",
    path: `${issue}/{action}`,
    options: options("Start, contact, complete or re-open an issue", {
      params: issueActionParams,
      payload: issueActionPayload,
    }),
    handler: async (request, h) =>
      reply(
        h,
        await updateIssueUseCase({
          ...request.params,
          payload: request.payload,
          user: user(request),
        }),
      ),
  },
  {
    method: "GET",
    path: `${page}/assignments`,
    options: options("Choose who to assign issues to", {
      params: pageParams,
      query: assignQuery,
    }),
    handler: (request) =>
      viewAssignIssuesUseCase({
        ...request.params,
        issues: request.query.issue,
        user: user(request),
      }),
  },
  {
    method: "POST",
    path: `${page}/assignments`,
    options: options("Assign issues", {
      params: pageParams,
      payload: assignPayload,
    }),
    handler: async (request, h) =>
      reply(
        h,
        await assignIssuesUseCase({
          ...request.params,
          issues: request.payload.issues,
          assigneeId: request.payload.assigneeId,
          user: user(request),
        }),
      ),
  },
];
