import { dedupeGroupParamsSchema } from "../schemas/dedupe-group-params.schema.js";
import { downloadDedupeCompareUseCase } from "../use-cases/download-dedupe-compare.use-case.js";

export const downloadDedupeCompareRoute = {
  method: "GET",
  path: "/case-types/{caseType}/pages/{pageId}/groups/{groupKey}/compare.csv",
  options: {
    description: "Download the comparison of one group of a dedupe page as CSV",
    tags: ["api"],
    validate: {
      params: dedupeGroupParamsSchema,
    },
  },
  async handler(request, h) {
    const { caseType, pageId, groupKey } = request.params;
    const { user } = request.auth.credentials;

    const { filename, content } = await downloadDedupeCompareUseCase({
      user,
      caseType,
      pageId,
      groupKey,
    });

    return h
      .response(content)
      .type("text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${filename}"`);
  },
};
