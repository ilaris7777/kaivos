// Async key/value storage: IndexedDB first, localStorage fallback. Values are strings.
// A backend is { get(key), set(key, value), del(key) } (all async).

export function createMemoryBackend() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? m.get(k) : undefined; }, async set(k, v) { m.set(k, v); }, async del(k) { m.delete(k); } };
}

export function createLocalBackend(ls) {
  const P = 'kaivos:';
  return {
    async get(k) { const v = ls.getItem(P + k); return v === null ? undefined : v; },
    async set(k, v) { ls.setItem(P + k, v); },
    async del(k) { ls.removeItem(P + k); },
  };
}

/** Characters localStorage really holds: every key + value (other keys of the origin count toward the same quota). -1 when it cannot be read. */
export function localStorageChars(ls) {
  try { let n = 0; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); n += k.length + (ls.getItem(k) || '').length; } return n; } catch (e) { return -1; }
}

export function createIdbBackend(idb, dbName = 'kaivos', store = 'kv') {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((resolve, reject) => {
    const req = idb.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('idb open failed'));
    req.onblocked = () => reject(new Error('idb blocked'));
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const r = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(r && r.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('idb tx failed'));
    });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    del: (k) => run('readwrite', (s) => s.delete(k)),
  };
}

// Reads try primary then secondary; writes go to primary and fall back to secondary on failure.
export function createFallbackBackend(primary, secondary) {
  return {
    async get(k) {
      try { const v = await primary.get(k); if (v !== undefined) return v; } catch (e) { /* fall through */ }
      return secondary.get(k);
    },
    async set(k, v) { try { await primary.set(k, v); } catch (e) { await secondary.set(k, v); } },
    async del(k) { try { await primary.del(k); } catch (e) { /* ignore */ } try { await secondary.del(k); } catch (e) { /* ignore */ } },
  };
}

export function createDefaultBackend(g = globalThis) {
  let local = null;
  try { if (g.localStorage) local = createLocalBackend(g.localStorage); } catch (e) { /* blocked */ }
  let idb = null;
  try { if (g.indexedDB) idb = createIdbBackend(g.indexedDB); } catch (e) { /* blocked */ }
  if (idb && local) return createFallbackBackend(idb, local);
  return idb || local || createMemoryBackend();
}
