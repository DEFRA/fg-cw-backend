import Joi from "joi";
import { viewDedupeListUseCase } from "../use-cases/view-dedupe-list.use-case.js";

export const findDedupeListRoute = {
  method: "GET",
  path: "/case-types/{caseType}/pages/{pageId}",
  options: {
    description: "Find the groups of cases for a dedupe page of a case type",
    tags: ["api"],
    validate: {
      params: Joi.object({
        caseType: Joi.string().trim().max(100).required(),
        pageId: Joi.string().trim().max(100).required(),
      }),
    },
  },
  async handler(request) {
    const { caseType, pageId } = request.params;
    const { user } = request.auth.credentials;

    return viewDedupeListUseCase({ user, caseType, pageId });
  },
};
