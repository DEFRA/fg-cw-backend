import Boom from "@hapi/boom";
import { config } from "../common/config.js";
import { append, DEAD_LETTER, purgedEntry } from "./event-history.js";
import { expiryFrom } from "./event-retention.js";
import { nextRevision } from "./payload-revision.js";

// Purging is a decision, not a failure. The row keeps its payload and its
// history until the deletion date, so a redrive can still undo it.
export const PURGED = "PURGED";

// Fixed codes rather than free text, so the Purged view can group by reason.
export const BROKEN_PAYLOAD = "BROKEN_PAYLOAD";
export const SENT_IN_ERROR = "SENT_IN_ERROR";
export const OTHER = "OTHER";

export const PURGE_REASON_CODES = [BROKEN_PAYLOAD, SENT_IN_ERROR, OTHER];

export const PURGE_NOTE_MAX_LENGTH = 500;

const RETENTION_DAYS = config.get("events.retentionDays");

export const purgeUpdate = ({ at, by, reasonCode, note }) => [
  {
    $set: {
      status: PURGED,
      // A BSON Date: a TTL index silently ignores any other type.
      expireAt: expiryFrom(new Date(at), RETENTION_DAYS),
      // An editor opened before the purge must not save onto the purged row.
      payloadRevision: nextRevision,
      history: append(purgedEntry({ at, by, reasonCode, note })),
    },
  },
];

// The same body shape as `redriveConflict` - GAS maps both onto one outcome.
export const purgeConflict = (box, id, status) => {
  const error = Boom.conflict(
    `${box} event "${id}" is ${status}, not ${DEAD_LETTER}`,
  );

  error.output.payload.status = status;

  return error;
};
