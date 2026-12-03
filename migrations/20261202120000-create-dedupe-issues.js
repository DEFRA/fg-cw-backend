// Clean the list: one record per issue per page. The cases index for each
// page's grouping is created when its config version is published
// (prepareCaseListPages), so it follows the configuration.
export const up = async (db) => {
  await db
    .collection("dedupe_issues")
    .createIndex({ caseType: 1, pageKey: 1, keyHash: 1 }, { unique: true });
};
