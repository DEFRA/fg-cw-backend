import { dedupeGroupParamsSchema } from "../schemas/dedupe-group-params.schema.js";
import { viewDedupeGroupUseCase } from "../use-cases/view-dedupe-group.use-case.js";

export const findDedupeGroupRoute = {
  method: "GET",
  path: "/case-types/{caseType}/pages/{pageId}/groups/{groupKey}",
  options: {
    description: "Find the cases in one group of a dedupe page of a case type",
    tags: ["api"],
    validate: {
      params: dedupeGroupParamsSchema,
    },
  },
  async handler(request) {
    const { caseType, pageId, groupKey } = request.params;
    const { user } = request.auth.credentials;

    return viewDedupeGroupUseCase({ user, caseType, pageId, groupKey });
  },
};
