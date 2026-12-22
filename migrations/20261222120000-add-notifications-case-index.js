// Finds a case's notifications, newest first.
export const up = async (db) => {
  await db.collection("notifications").createIndex({
    "subject.caseRef": 1,
    "subject.workflowCode": 1,
    createdAt: -1,
  });
};
