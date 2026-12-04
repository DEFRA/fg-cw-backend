import Joi from "joi";
import {
  pageParams,
  pagePathParams,
  pagePayload,
  pageQuery,
} from "./page-request.schema.js";
import { viewCaseTypeNavigationUseCase } from "./use-cases/case-type-navigation.use-case.js";
import { submitPageUseCase } from "./use-cases/submit-page.use-case.js";
import { viewPageUseCase } from "./use-cases/view-page.use-case.js";

// The tab, and every page configured below it. Which pages exist and what
// each does come from the case type's configuration, so there is one route
// for reading and one for changing rather than one per page.
const page = "/types/{caseType}/pages/{pageKey}";

const user = (request) => request.auth.credentials.user;

// A refused change answers with the page to show again and its status code.
const reply = (h, result) =>
  result.status ? h.response(result.page).code(result.status) : result;

const options = (description, validate) => ({
  tags: ["api"],
  description,
  validate,
});

const view = (request) =>
  viewPageUseCase({
    ...request.params,
    path: request.params.path ?? "",
    query: request.query,
    user: user(request),
  });

export const pageRoutes = [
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
    options: options("View a case list page (the tab)", {
      params: pageParams,
      query: pageQuery,
    }),
    handler: view,
  },
  {
    method: "GET",
    path: `${page}/{path*}`,
    options: options("View a configured page below a case list tab", {
      params: pagePathParams,
      query: pageQuery,
    }),
    handler: view,
  },
  {
    method: "POST",
    path: `${page}/{path*}`,
    options: options("Post a form from a configured page", {
      params: pagePathParams,
      payload: pagePayload,
    }),
    handler: async (request, h) =>
      reply(
        h,
        await submitPageUseCase({
          ...request.params,
          path: request.params.path ?? "",
          payload: request.payload ?? {},
          user: user(request),
        }),
      ),
  },
];
