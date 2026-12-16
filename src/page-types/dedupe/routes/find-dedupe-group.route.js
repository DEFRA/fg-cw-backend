import Joi from "joi";
import { viewDedupeGroupUseCase } from "../use-cases/view-dedupe-group.use-case.js";

export const findDedupeGroupRoute = {
  method: "GET",
  path: "/case-types/{caseType}/pages/{pageId}/groups/{groupKey}",
  options: {
    description: "Find the cases in one group of a dedupe page of a case type",
    tags: ["api"],
    validate: {
      params: Joi.object({
        caseType: Joi.string().trim().max(100).required(),
        pageId: Joi.string().trim().max(100).required(),
        groupKey: Joi.string().max(500).required(),
      }),
    },
  },
  async handler(request) {
    const { caseType, pageId, groupKey } = request.params;
    const { user } = request.auth.credentials;

    return viewDedupeGroupUseCase({ user, caseType, pageId, groupKey });
  },
};
