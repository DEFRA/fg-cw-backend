// GAS says how long it has left; Caseworking reads no longer, and never
// longer than a request may take.
export const MAX_TIME_MS = 10_000;

// The protocol this service answers, as GAS names it on every read.
export const PROTOCOL = "1";

// What one read of Explore's may ask of Caseworking (fg-gas-backend's
// explore-query-contract.md, protocol 1). 0 would be no limit to mongod, so
// a limit is at least 1.
export const READ_LIMIT = 20_001;
export const READ_SKIP = 4_999;
export const READ_STAGES = 20;
export const READ_DEPTH = 32;
export const READ_BODY_BYTES = 4 * 1024 * 1024;

// The most record frames one answer sends, previews counted as sent.
export const READ_ANSWER_BYTES = 32 * 1024 * 1024;

// Reads admitted at once on one instance, and for one of GAS's queries.
export const READS_AT_ONCE = 8;
export const READS_PER_QUERY = 4;

export const READ_BATCH_SIZE = 1_000;
