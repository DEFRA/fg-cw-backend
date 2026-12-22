import { dedupeGroupParamsSchema } from "../schemas/dedupe-group-params.schema.js";
import { viewDedupeCompareUseCase } from "../use-cases/view-dedupe-compare.use-case.js";

export const findDedupeCompareRoute = {
  method: "GET",
  path: "/case-types/{caseType}/pages/{pageId}/groups/{groupKey}/compare",
  options: {
    description:
      "Compare the cases in one group of a dedupe page of a case type",
    tags: ["api"],
    validate: {
      params: dedupeGroupParamsSchema,
    },
  },
  async handler(request) {
    const { caseType, pageId, groupKey } = request.params;
    const { user } = request.auth.credentials;

    return viewDedupeCompareUseCase({ user, caseType, pageId, groupKey });
  },
};
