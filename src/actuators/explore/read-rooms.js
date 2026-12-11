import { READS_AT_ONCE, READS_PER_QUERY } from "./limits.js";

// Rooms for Explore's reads on this instance: at most `atOnce` running, and
// at most `perQuery` for one of GAS's queries, from admission until the
// answer ends or GAS goes.
export const readRooms = ({ atOnce, perQuery }) => {
  const byQuery = new Map();
  let running = 0;

  const leave = (queryId) => {
    running -= 1;

    const left = byQuery.get(queryId) - 1;

    if (left > 0) {
      byQuery.set(queryId, left);
    } else {
      byQuery.delete(queryId);
    }
  };

  // A release, called once or more, or null when either room is full.
  const enter = (queryId) => {
    const ofQuery = byQuery.get(queryId) ?? 0;

    if (running >= atOnce || ofQuery >= perQuery) {
      return null;
    }

    running += 1;
    byQuery.set(queryId, ofQuery + 1);

    let released = false;

    return () => {
      if (!released) {
        released = true;
        leave(queryId);
      }
    };
  };

  return { enter, running: () => running };
};

export const exploreReadRooms = readRooms({
  atOnce: READS_AT_ONCE,
  perQuery: READS_PER_QUERY,
});
