import { config } from "../common/config.js";
import { toIsoOrNull } from "../common/date-helpers.js";
import { DEAD_LETTER, historyOf } from "./event-history.js";
import { expiryFrom } from "./event-retention.js";
import { payloadRevisionOf } from "./payload-revision.js";
import { isPlainJson, withJsonNumbers } from "./plain-json.js";

const RETENTION_DAYS = config.get("events.retentionDays");

// Not stored data: what the deletion date would be if the row were purged now.
// DEAD_LETTER only - on any other status a purge would be refused, so a date
// would promise something untrue.
const toPurgeDeletionDate = (doc, now) =>
  doc.status === DEAD_LETTER
    ? expiryFrom(now, RETENTION_DAYS).toISOString()
    : null;

const BOX_FIELDS = {
  inbox: ({ messageId, traceparent }) => ({ messageId, traceparent }),
  outbox: () => ({}),
};

// Named one by one: response schemas only log, so this is what keeps the rest
// of the row in the service.
export const toDetailDocument = (doc, maxAttempts, box) => ({
  _id: doc._id.toHexString(),
  status: doc.status,
  completionAttempts: doc.completionAttempts,
  maxAttempts,
  // A BSON number is given as the JSON an edit can send back, at any depth.
  event: withJsonNumbers(doc.event),
  eventType: doc.eventType,
  publicationDate: toIsoOrNull(doc.publicationDate),
  completionDate: doc.completionDate,
  expireAt: toIsoOrNull(doc.expireAt),
  purgeDeletionDate: toPurgeDeletionDate(doc, new Date()),
  // The editor posts this back as its fence.
  payloadRevision: payloadRevisionOf(doc),
  // From the stored document, whose BSON types the wire would erase.
  payloadIsPlainJson: isPlainJson(doc.event),
  history: historyOf(doc).map(withJsonNumbers),
  ...BOX_FIELDS[box](doc),
});
