import { db } from "../../common/mongo-client.js";

const collection = "notifications";

export const insertMany = async (notifications, session) => {
  // The driver refuses an empty insert, and most stage outcomes send no email.
  if (notifications.length === 0) {
    return;
  }

  await db.collection(collection).insertMany(
    notifications.map((notification) => notification.toDocument()),
    { session },
  );
};
