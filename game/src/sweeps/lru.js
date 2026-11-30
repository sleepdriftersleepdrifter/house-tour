// Byte-budgeted LRU. Pure data structure (no GL): the tile loader owns the textures and disposes them in onEvict.
// Map iteration order = recency order (oldest first), so `get`/`set` re-insert to mark an entry as most recent.
export function createLRU({ budgetBytes, onEvict = () => {} }) {
  const map = new Map(); // key -> { value, bytes }
  let bytes = 0;
  let evictions = 0;

  const evictOne = (key) => {
    const e = map.get(key);
    map.delete(key);
    bytes -= e.bytes;
    evictions++;
    onEvict(key, e.value);
  };

  return {
    get(key) {
      const e = map.get(key);
      if (!e) return undefined;
      map.delete(key); map.set(key, e);
      return e.value;
    },
    peek: (key) => map.get(key)?.value,
    has: (key) => map.has(key),
    /** Evict oldest entries (except those `keep` returns true for) until `extra` more bytes would fit. Returns true if they fit. */
    makeRoom(extra, keep = () => false) {
      for (const key of [...map.keys()]) {
        if (bytes + extra <= budgetBytes) break;
        if (!keep(key, map.get(key).value)) evictOne(key);
      }
      return bytes + extra <= budgetBytes;
    },
    set(key, value, entryBytes) {
      const old = map.get(key);
      if (old) { map.delete(key); bytes -= old.bytes; }
      map.set(key, { value, bytes: entryBytes });
      bytes += entryBytes;
    },
    delete(key) {
      const e = map.get(key);
      if (!e) return false;
      map.delete(key); bytes -= e.bytes;
      return true;
    },
    keys: () => [...map.keys()],
    stats: () => ({ entries: map.size, bytes, budgetBytes, evictions }),
  };
}
