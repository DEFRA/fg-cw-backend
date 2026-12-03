// Clean the list: one record per issue per page, and the case lookups it
// depends on. The cases index serves the SBI grouping; another grouping key
// needs its own.
export const up = async (db) => {
  await db
    .collection("dedupe_issues")
    .createIndex({ caseType: 1, pageKey: 1, keyHash: 1 }, { unique: true });
  await db.collection("cases").createIndex({
    workflowCode: 1,
    currentPhase: 1,
    currentStage: 1,
    "payload.identifiers.sbi": 1,
  });
};
