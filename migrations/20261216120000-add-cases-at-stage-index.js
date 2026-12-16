export const up = async (db) => {
  await db.collection("cases").createIndex({
    workflowCode: 1,
    currentPhase: 1,
    currentStage: 1,
  });
};
