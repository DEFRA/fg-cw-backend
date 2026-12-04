import { logger } from "../src/common/logger.js";

// The broker publishes the frps-private-beta workflow under its folder name,
// farm-payments, too. Those versions are for another code and can never load,
// so they go. No case should be on one: GAS creates FPTT cases as
// frps-private-beta.
export const up = async (db) => {
  const cases = await db
    .collection("cases")
    .countDocuments({ workflowCode: "farm-payments" });

  if (cases > 0) {
    throw new Error(`Cases on workflowCode farm-payments: ${cases}`);
  }

  const { deletedCount } = await db
    .collection("config_versions")
    .deleteMany({ grantCode: "farm-payments" });

  logger.info(`Removed ${deletedCount} farm-payments config versions`);
};
