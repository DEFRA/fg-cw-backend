// The audits of GAS's queries this instance has written, or is writing, a
// read for, one per query and collection, each kept until its query's
// deadline: a query's collection is audited once, at its first read of it,
// and every read of it, concurrent ones included, waits for that audit and
// fails with it. Bounded, the oldest forgotten first; a pair forgotten, or
// read on another instance, is audited again.
export const MAX_REMEMBERED = 10_000;

// A query id is a UUID, which never holds a space, so no two pairs share a key.
const keyOf = ({ queryId, collection }) => `${queryId} ${collection}`;

export const auditedQueries = ({ most = MAX_REMEMBERED } = {}) => {
  const audits = new Map();

  const forgetExpired = () => {
    for (const [key, { deadline }] of audits) {
      if (deadline <= Date.now()) {
        audits.delete(key);
      }
    }
  };

  const remember = (key, audit) => {
    if (audits.size >= most) {
      forgetExpired();
    }

    if (audits.size >= most) {
      audits.delete(audits.keys().next().value);
    }

    audits.set(key, audit);
  };

  const written = (key, deadline, write) => {
    const audit = { deadline, promise: null };

    // An audit that was not written is written again at the pair's next read.
    audit.promise = Promise.resolve()
      .then(write)
      .catch((error) => {
        if (audits.get(key) === audit) {
          audits.delete(key);
        }

        throw error;
      });

    return audit;
  };

  // The audit of the query's reads of the collection, written by `write`
  // unless it is being or was written, and remembered until the latest of
  // those reads' deadlines.
  const auditOf = ({ queryId, collection }, deadline, write) => {
    const key = keyOf({ queryId, collection });
    const known = audits.get(key);

    if (known && known.deadline > Date.now()) {
      known.deadline = Math.max(known.deadline, deadline);
      audits.delete(key);
      audits.set(key, known);

      return known.promise;
    }

    audits.delete(key);

    const audit = written(key, deadline, write);

    remember(key, audit);

    return audit.promise;
  };

  return { auditOf, size: () => audits.size };
};

export const exploreAuditedQueries = auditedQueries();
