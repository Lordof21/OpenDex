// "What the user has just changed counts until the backend has answered" — and so does every listing that was asked for before that
// answer: it may still describe the old value. One rule for all of them (lifecycleSlice's reconciliation reads it).

export function createPendingEdits() {
  let clock = 0;
  const open = new Map();      // id → requests on their way
  const settled = new Map();   // id → when the last one was answered

  return {
    /** The moment a listing is asked for; handed back to `holds`. */
    now: () => clock,

    /** Runs `request`; until it is answered (or fails) the local value of `id` stands. */
    async run(id, request) {
      open.set(id, (open.get(id) || 0) + 1);
      clock += 1;
      try {
        return await request();
      } finally {
        const left = open.get(id) - 1;
        if (left > 0) open.set(id, left);
        else open.delete(id);
        clock += 1;
        settled.set(id, clock);
      }
    },

    /** Is the local value of `id` newer than a listing asked for at `askedAt`? */
    holds: (id, askedAt) => open.has(id) || (settled.get(id) ?? -1) > askedAt,
  };
}
