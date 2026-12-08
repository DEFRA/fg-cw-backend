import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// The pin of the shared Explore engine, which fg-gas-backend and this service
// each carry a copy of; it ships with the rest of src/common/explore.
const SHARED_PIN = new URL(
  "../../common/explore/SHARED.sha256",
  import.meta.url,
);

// Which engine this service runs: the sha256 of the pin's bytes, in lowercase
// hex. GAS computes the same of its own copy and refuses an upstream whose
// answer differs. Read once, as the file cannot change while the service runs.
export const engine = createHash("sha256")
  .update(readFileSync(SHARED_PIN))
  .digest("hex");
