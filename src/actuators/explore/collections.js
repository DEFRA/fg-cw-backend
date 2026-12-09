// The collections Explore may read of Caseworking, and the indexes a read
// may hint on each (fg-gas-backend's explore-query-contract.md, section 2).
// GAS defines everything else about Explore; it and this list agree by
// agreement, and a read naming anything not listed here is refused.
//
// `indexes`: index keys, in key order, each built by a migration (checked by
// collections.test.js). `{ _id: 1 }` is always allowed besides.
// `scan`: the collection is small, and may be read without a hint.

const BY_CREATED = { createdAt: -1, _id: -1 };
const BY_PUBLISHED = { publicationDate: -1, _id: -1 };
const BY_RECEIVED = { receivedAt: -1, _id: -1 };

// The outbox and inbox are indexed alike, by when each event was published.
const eventIndexes = () => [
  { ...BY_PUBLISHED },
  { status: 1, ...BY_PUBLISHED },
  { eventType: 1, ...BY_PUBLISHED },
  { eventType: 1, status: 1, ...BY_PUBLISHED },
  { status: 1, "lastError.name": 1, ...BY_PUBLISHED },
  { status: 1, errorKey: 1, eventType: 1, ...BY_PUBLISHED },
  { refs: 1, ...BY_PUBLISHED },
];

const deepFreeze = (value) => {
  Object.values(value).forEach((inner) => {
    if (typeof inner === "object" && inner !== null) {
      deepFreeze(inner);
    }
  });

  return Object.freeze(value);
};

export const EXPLORE_COLLECTIONS = deepFreeze({
  cases: {
    indexes: [
      { ...BY_CREATED },
      { workflowCode: 1, ...BY_CREATED },
      { workflowCode: 1, currentConfigVersion: 1, ...BY_CREATED },
      { refs: 1, ...BY_CREATED },
    ],
    scan: false,
  },
  outbox: { indexes: eventIndexes(), scan: false },
  inbox: { indexes: eventIndexes(), scan: false },
  config_versions: {
    indexes: [
      { ...BY_RECEIVED },
      { grantCode: 1, status: 1, fetchStatus: 1, ...BY_RECEIVED },
      { status: 1, fetchStatus: 1, ...BY_RECEIVED },
      { refs: 1, ...BY_RECEIVED },
    ],
    scan: true,
  },
  workflows: { indexes: [], scan: true },
});

const byName = new Map(Object.entries(EXPLORE_COLLECTIONS));

// The collection's entry, or undefined when Explore may not read it.
export const exploreCollectionOf = (name) => byName.get(name);
