// Save slots (start menu, decision 10). Pure over a storage backend ({ get, set, del }, all async): no DOM, no engine.
// Layout: index key 'slots' = { v: 1, last, list: [meta] }, per slot 'save:<id>' and 'save:<id>.bak', one global 'settings' key (device settings).
// The legacy single save ('save', 'save.bak', 'save.v17') is only ever READ here: migrateLegacy copies it to slot s1 and never touches the old keys.
import { mineDepth } from '../map/model/claims.js';
import { sanitizeMapCode } from '../map/model/mapApi.js';
import { MP_KIND, mpBlobFrom } from './mpWorld.js';

export const MAX_SLOTS = 8;
export const UNDO_MS = 8000;
export const INDEX_KEY = 'slots', SETTINGS_KEY = 'settings', LEGACY_KEY = 'save', LEGACY_BAK = 'save.bak';
export const slotKey = (id) => 'save:' + id;
export const bakKey = (id) => 'save:' + id + '.bak';
const ID_RE = /^s[1-9]\d{0,1}$/;          // s1 .. s99
const MAX_ID = 99;
export const NAME_MAX = 32;
const PROBE_MAX = 32;                       // rebuildIndex looks for slots s1..s32
export const LEGACY_SUFFIX = ' (vanha)';

/** A cheap string hash (FNV-1a 32 + length) used only to tell "this legacy blob is the one I already copied" apart from a newer one. */
export function hashString(str) {
  let x = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193); }
  return (x >>> 0).toString(16) + '.' + str.length;
}

/** Plain-text name, 1-32 characters (control characters removed). Returns '' when nothing usable is left. */
export function sanitizeName(s) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...clean].slice(0, NAME_MAX).join('').trim();
}
/** "Peli N" with the smallest N not yet used as a name. */
export function defaultName(list) {
  const used = new Set(list.map((m) => m.name));
  for (let n = 1; ; n++) if (!used.has('Peli ' + n)) return 'Peli ' + n;
}

const num = (v, def = 0) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : def);

/** The numbers the slot card shows, read from a (migrated or raw) state defensively. */
export function metaFromState(state) {
  const st = state && typeof state === 'object' ? state : {};
  let depthM = 0;
  try { depthM = num(mineDepth(st)); } catch (e) { depthM = 0; }
  const mv = st.map && st.map.version;
  return { seed: Number.isFinite(st.seed) ? st.seed >>> 0 : 0, playMs: num(st.stats && st.stats.playMs), money: num(Math.round(Number(st.money) || 0)), depthM, mapVersion: sanitizeMapCode(mv) };
}

function sanitizeMeta(m, now) {
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !ID_RE.test(m.id)) return null;
  const name = sanitizeName(m.name) || m.id;
  const out = { id: m.id, name, created: num(m.created, now), seed: num(m.seed), updated: num(m.updated, now), playMs: num(m.playMs), money: num(m.money), depthM: num(m.depthM), mapVersion: sanitizeMapCode(m.mapVersion), bytes: num(m.bytes) };
  if (m.kind === MP_KIND) out.kind = MP_KIND;     // a multiplayer world (M3): shown with a badge, opened as the host; never a single-player game
  if (m.migratedFrom === 'save') { out.migratedFrom = 'save'; if (typeof m.legacyHash === 'string') out.legacyHash = m.legacyHash.slice(0, 40); out.legacyPlayMs = num(m.legacyPlayMs); }
  return out;
}
function sanitizeLegacy(l) { return l && typeof l === 'object' && typeof l.hash === 'string' ? { hash: l.hash.slice(0, 40), playMs: num(l.playMs) } : null; }
function sanitizeIndex(raw, now) {
  const seen = new Set(), list = [];
  for (const m of Array.isArray(raw && raw.list) ? raw.list : []) { const s = sanitizeMeta(m, now); if (s && !seen.has(s.id)) { seen.add(s.id); list.push(s); } }
  const last = raw && list.some((m) => m.id === raw.last) ? raw.last : (list.slice().sort((a, b) => b.updated - a.updated)[0] || {}).id || null;
  const out = { v: 1, last, list }, legacy = sanitizeLegacy(raw && raw.legacy);
  if (legacy) out.legacy = legacy;       // survives deleting the migrated slot, so a deleted "Peli 1" does not come back from the old key
  return out;
}

async function readJson(storage, key) {
  let raw;
  try { raw = await storage.get(key); } catch (e) { return { raw: undefined, val: undefined, bad: true }; }
  if (raw === undefined || raw === null) return { raw: undefined, val: undefined, bad: false };
  try { return { raw, val: JSON.parse(raw), bad: false }; } catch (e) { return { raw, val: undefined, bad: true }; }
}

// ---- device settings (the global 'settings' key)
export const DEVICE_KEYS = ['cellPx', 'zoom', 'bindings', 'reducedMotion', 'resolution', 'fpsCap'];
export const pickDevice = (s) => { const o = {}; if (s) for (const k of DEVICE_KEYS) if (s[k] !== undefined) o[k] = s[k]; return o; };
function sanitizeDevice(d) {
  const o = {};
  if (!d || typeof d !== 'object') return o;
  if (Number.isFinite(d.cellPx) && d.cellPx >= 1 && d.cellPx <= 64) o.cellPx = Math.round(d.cellPx);
  if (Number.isFinite(d.zoom) && d.zoom >= 25 && d.zoom <= 1000) o.zoom = d.zoom;
  if (d.bindings === null || (d.bindings && typeof d.bindings === 'object' && !Array.isArray(d.bindings))) o.bindings = d.bindings;
  if (typeof d.reducedMotion === 'boolean') o.reducedMotion = d.reducedMotion;
  if (typeof d.resolution === 'string') o.resolution = d.resolution;
  if (Number.isFinite(d.fpsCap) && d.fpsCap >= 0 && d.fpsCap <= 1000) o.fpsCap = Math.floor(d.fpsCap);
  return o;
}
/** The device settings, or null when the key does not exist yet (first run after the update). */
export async function readDeviceSettings(storage) {
  const r = await readJson(storage, SETTINGS_KEY);
  return r.val && typeof r.val === 'object' ? sanitizeDevice(r.val) : null;
}
export async function writeDeviceSettings(storage, settings) { await storage.set(SETTINGS_KEY, JSON.stringify({ v: 1, ...sanitizeDevice(pickDevice(settings)) })); }

/**
 * createSlots({ storage, now, timers }) -> the slot manager. Index writes are serialised so concurrent touchMeta / rename / create calls never lose each other.
 * timers = { set, clear } (tests inject a manual clock; default: setTimeout / clearTimeout).
 */
export function createSlots({ storage, now = Date.now, timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) } }) {
  let chain = Promise.resolve();
  const pending = new Map();              // id -> { timer, finish } : deletes inside the undo window (the keys are still there)
  const queue = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };

  async function loadIndex() {
    const r = await readJson(storage, INDEX_KEY);
    if (r.val && typeof r.val === 'object' && !Array.isArray(r.val)) return { index: sanitizeIndex(r.val, now()), exists: true };
    if (r.raw === undefined && !r.bad) return { index: { v: 1, last: null, list: [] }, exists: false };
    return { index: await rebuildIndex(), exists: true, rebuilt: true };      // present but unreadable: find the slots by probing their keys
  }
  async function rebuildIndex() {
    const list = [];
    for (let n = 1; n <= PROBE_MAX; n++) {
      const id = 's' + n, found = await readSave(id), st = found && found.saved.state;
      if (!found) continue;
      list.push({ id, name: sanitizeName(st && st.name) || 'Peli ' + n, created: now(), updated: now(), bytes: found.raw.length, ...metaFromState(st), ...(found.saved.kind === MP_KIND ? { kind: MP_KIND } : {}) });
    }
    const raw = { list, last: list.length ? list[0].id : null };
    if (list.length) { const lg = await legacyInfo(); if (lg) raw.legacy = { hash: lg.hash, playMs: lg.playMs }; }   // slots existed, so the old key was handled before
    const index = sanitizeIndex(raw, now());
    try { await storage.set(INDEX_KEY, JSON.stringify(index)); } catch (e) { /* the in-memory index still works this session */ }
    return index;
  }
  async function readSave(id) {              // the first of save:<id>, save:<id>.bak that parses
    for (const key of [slotKey(id), bakKey(id)]) {
      let raw; try { raw = await storage.get(key); } catch (e) { continue; }
      if (!raw) continue;
      try { const saved = JSON.parse(raw); if (saved && typeof saved === 'object') return { raw, saved }; } catch (e) { /* try the backup */ }
    }
    return null;
  }
  async function legacyInfo() {              // the legacy blob 'save' (read only): { raw, hash, playMs } or null when absent / unreadable
    let raw; try { raw = await storage.get(LEGACY_KEY); } catch (e) { return null; }
    if (!raw || typeof raw !== 'string') return null;
    let j; try { j = JSON.parse(raw); } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    return { raw, hash: hashString(raw), playMs: metaFromState(j.state || j).playMs };
  }
  const hasData = async (key) => { try { const v = await storage.get(key); return typeof v === 'string' && v.length > 0; } catch (e) { return false; } };
  const freeIn = async (index) => {          // smallest sN that is not in the index AND has no data under its keys (orphans / a lost index entry / another tab's first save)
    const used = new Set(index.list.map((m) => m.id));
    for (let n = 1; n <= MAX_ID; n++) { const id = 's' + n; if (!used.has(id) && !(await hasData(slotKey(id))) && !(await hasData(bakKey(id)))) return id; }
    throw new Error('full');
  };
  const writeIndex = (index) => storage.set(INDEX_KEY, JSON.stringify(index));
  const visible = (index) => index.list.filter((m) => !pending.has(m.id));
  /** read-modify-write of the index; fn(index) may mutate it and returns the result; nothing is written when fn returns undefined and `index` is unchanged */
  const mutate = (fn) => queue(async () => { const { index } = await loadIndex(); const before = JSON.stringify(index); const out = await fn(index); if (JSON.stringify(index) !== before) await writeIndex(index); return out; });

  const api = {
    /** Slots shown in the menu (a slot inside its undo window is hidden), newest play first. */
    async listSlots() { const { index } = await queue(loadIndex); return { last: pending.has(index.last) ? null : index.last, list: visible(index).sort((a, b) => b.updated - a.updated) }; },
    async hasIndex() { return (await queue(loadIndex)).exists; },
    /**
     * Legacy single save -> slots. Index missing: 'save' -> 'save:s1' and 'save.bak' -> 'save:s1.bak' are copied BEFORE the index is written (a crash in between simply repeats it);
     * the s1 meta and index.legacy record migratedFrom / legacyHash / legacyPlayMs. Index present: when 'save' is a different blob than the recorded one and has more play time
     * (an old tab saved after the migration), it is imported as a NEW slot "Peli 1 (vanha)"; s1 is never overwritten. The legacy keys are only read.
     * Resolves { index, result } with result 'none' | 'migrated' | 'imported' | 'known' | 'full'; rejects when a copy fails (nothing is recorded then, so a retry starts over).
     */
    syncLegacy() {
      return queue(async () => {
        const { index, exists } = await loadIndex();
        if (!exists) {
          const raw = await storage.get(LEGACY_KEY), bak = await storage.get(LEGACY_BAK);
          if (!raw && !bak) return { index, result: 'none' };
          if (raw) await storage.set(slotKey('s1'), raw);
          if (bak) await storage.set(bakKey('s1'), bak);
          let meta = { playMs: 0, money: 0, depthM: 0, mapVersion: 1 };
          for (const src of [raw, bak]) { if (!src) continue; try { const j = JSON.parse(src); if (j && typeof j === 'object') { meta = metaFromState(j.state || j); break; } } catch (e) { /* the next source */ } }
          const t = now(), lg = { hash: raw ? hashString(raw) : '', playMs: meta.playMs };
          const out = sanitizeIndex({ last: 's1', list: [{ id: 's1', name: 'Peli 1', created: t, updated: t, bytes: (raw || bak).length, ...meta, migratedFrom: 'save', legacyHash: lg.hash, legacyPlayMs: lg.playMs }], legacy: lg }, t);
          await writeIndex(out);
          return { index: out, result: 'migrated' };
        }
        const lg = await legacyInfo();
        if (!lg) return { index, result: 'none' };
        const metas = index.list.filter((m) => m.migratedFrom === 'save');
        if (index.legacy && index.legacy.hash === lg.hash || metas.some((m) => m.legacyHash === lg.hash)) return { index, result: 'known' };
        const recorded = Math.max(index.legacy ? index.legacy.playMs : 0, ...metas.map((m) => m.legacyPlayMs || 0));
        for (const m of index.list) {                                    // a slot that already holds exactly this blob (an index from before the hash was recorded)
          const cur = await storage.get(slotKey(m.id)).catch(() => undefined);
          if (cur === lg.raw) { index.legacy = { hash: lg.hash, playMs: lg.playMs }; await writeIndex(index); return { index, result: 'known' }; }
        }
        if (lg.playMs <= recorded) return { index, result: 'known' };
        if (visible(index).length >= MAX_SLOTS) return { index, result: 'full' };
        const id = await freeIn(index).catch(() => null);
        if (!id) return { index, result: 'full' };
        const bak = await storage.get(LEGACY_BAK);
        await storage.set(slotKey(id), lg.raw);
        if (bak) await storage.set(bakKey(id), bak);
        let j = {}; try { j = JSON.parse(lg.raw); } catch (e) { /* checked in legacyInfo */ }
        const t = now(), base = sanitizeName('Peli 1' + LEGACY_SUFFIX);
        let name = base; for (let n = 2; index.list.some((m) => m.name === name); n++) name = sanitizeName('Peli 1 (vanha ' + n + ')');
        index.list.push(sanitizeMeta({ id, name, created: t, updated: t, bytes: lg.raw.length, ...metaFromState(j.state || j), migratedFrom: 'save', legacyHash: lg.hash, legacyPlayMs: lg.playMs }, t));
        index.legacy = { hash: lg.hash, playMs: lg.playMs };
        await writeIndex(index);
        return { index, result: 'imported', id };
      });
    },
    async migrateLegacy() { return (await api.syncLegacy()).index; },
    /** A free id (smallest sN not in the index and with no data under save:<id> / save:<id>.bak; slots in their undo window still count), or throws 'full' at 8 visible slots. */
    async freeId() {
      const { index } = await queue(loadIndex);
      if (visible(index).length >= MAX_SLOTS) throw new Error('full');
      return freeIn(index);
    },
    /** Add a slot to the index. `state` gives the first meta numbers. Returns the meta. */
    createSlot({ id, name, state, bytes = 0, kind = null }) {
      return mutate(async (index) => {
        if (visible(index).length >= MAX_SLOTS) throw new Error('full');
        if (typeof id !== 'string' || !ID_RE.test(id) || index.list.some((m) => m.id === id)) throw new Error('bad id');
        const t = now();
        const meta = sanitizeMeta({ id, name: sanitizeName(name) || defaultName(index.list), created: t, updated: t, bytes, ...metaFromState(state), kind }, t);
        index.list.push(meta); index.last = id;
        return meta;
      });
    },
    renameSlot(id, name) {
      return mutate(async (index) => {
        const m = index.list.find((x) => x.id === id), n = sanitizeName(name);
        if (!m || !n) return false;
        m.name = n; return true;
      });
    },
    /** After a save: refresh the slot's meta from the saved state (and make it the last played). No-op for an id that is not in the index. */
    touchMeta(id, state, bytes, meta = metaFromState(state)) {
      return mutate(async (index) => {
        const m = index.list.find((x) => x.id === id);
        if (!m) return false;
        Object.assign(m, meta, { updated: now() });
        if (Number.isFinite(bytes)) m.bytes = Math.floor(bytes);
        index.last = id; return true;
      });
    },
    /** The stored blob of a slot (save:<id>, else its .bak), or null. For the export file. */
    async readRaw(id) { if (typeof id !== 'string' || !ID_RE.test(id)) return null; const r = await readSave(id); return r ? r.raw : null; },
    /**
     * An imported save (saveFile.parseImport) as a NEW slot: the blob is written first, then the card (a card never lacks its data). A name already in use
     * gets " (2)", " (3)"... Throws 'full' at 8 visible slots. The last played slot stays as it was. Returns the meta.
     */
    importSlot({ raw, name, state, kind = null }) {
      return queue(async () => {
        const { index } = await loadIndex();
        if (visible(index).length >= MAX_SLOTS) throw new Error('full');
        if (typeof raw !== 'string' || !raw) throw new Error('bad save');
        const id = await freeIn(index);
        await storage.set(slotKey(id), raw);
        const base = sanitizeName(name) || defaultName(index.list), head = [...base].slice(0, NAME_MAX - 5).join('');   // code points: an emoji is never cut in half
        let nm = base; for (let n = 2; index.list.some((m) => m.name === nm); n++) nm = sanitizeName(head + ' (' + n + ')');
        const t = now(), meta = sanitizeMeta({ id, name: nm, created: t, updated: t, bytes: raw.length, ...metaFromState(state), kind }, t);
        index.list.push(meta);
        if (!index.last) index.last = id;
        try { await writeIndex(index); }
        catch (e) { try { await storage.del(slotKey(id)); } catch (e2) { /* left as an orphan key: freeIn skips it, nothing shows it */ } throw e; }   // no card: take the blob back out too
        return meta;
      });
    },
    /**
     * "Pohjaksi yksinpelin tallennus" (M3): a NEW multiplayer world from a copy of a single-player slot. The source slot is only read (its blob, else its .bak);
     * the copy gets kind 'mp', an empty party and cash log (mpWorld.mpBlobFrom). Throws 'full' at 8 visible slots, 'missing' / 'bad kind' for a source that is
     * gone or already a multiplayer world. The new slot becomes the last played. Returns the meta.
     */
    copyToMp(fromId, name) {
      return queue(async () => {
        const { index } = await loadIndex();
        if (visible(index).length >= MAX_SLOTS) throw new Error('full');
        const src = index.list.find((m) => m.id === fromId);
        if (!src || pending.has(fromId)) throw new Error('missing');
        if (src.kind === MP_KIND) throw new Error('bad kind');
        const found = await readSave(fromId);
        if (!found) throw new Error('missing');
        const raw = mpBlobFrom(found.raw), id = await freeIn(index);
        await storage.set(slotKey(id), raw);
        const base = sanitizeName(name) || sanitizeName(src.name + ' (moninpeli)') || defaultName(index.list), head = [...base].slice(0, NAME_MAX - 5).join('');
        let nm = base; for (let n = 2; index.list.some((m) => m.name === nm); n++) nm = sanitizeName(head + ' (' + n + ')');
        const t = now(), meta = sanitizeMeta({ id, name: nm, created: t, updated: t, bytes: raw.length, ...metaFromState(found.saved.state), kind: MP_KIND }, t);
        index.list.push(meta); index.last = id;
        try { await writeIndex(index); }
        catch (e) { try { await storage.del(slotKey(id)); } catch (e2) { /* an orphan key: freeIn skips it */ } throw e; }
        return meta;
      });
    },
    setLast(id) { return mutate(async (index) => { if (index.list.some((m) => m.id === id)) index.last = id; }); },
    /**
     * Delete a slot, deferred: nothing is removed from storage until the undo window ends. The slot is hidden at once.
     * Returns { undo(), done } ; done resolves true when the keys are gone, false when it was undone.
     */
    deleteSlot(id, undoMs = UNDO_MS) {
      if (pending.has(id)) return pending.get(id).handle;
      let finish;
      const done = new Promise((res) => { finish = res; });
      const handle = {
        done,
        undo() { const p = pending.get(id); if (!p) return false; timers.clear(p.timer); pending.delete(id); finish(false); return true; },
        flush() { const p = pending.get(id); if (p) { timers.clear(p.timer); run(); } return done; },
      };
      const run = () => {
        if (!pending.has(id)) return;
        queue(async () => {
          if (!pending.has(id)) return;                       // undone while queued
          const { index } = await loadIndex();
          const i = index.list.findIndex((m) => m.id === id);
          if (i >= 0) index.list.splice(i, 1);
          if (index.last === id) index.last = (index.list.slice().sort((a, b) => b.updated - a.updated)[0] || {}).id || null;
          await writeIndex(index);                            // index first: a crash after this leaves orphan keys, never a card without its data
          await storage.del(slotKey(id)); await storage.del(bakKey(id));
          pending.delete(id); finish(true);
        }).catch(() => { pending.delete(id); finish(false); });
      };
      pending.set(id, { timer: timers.set(run, undoMs), handle });
      return handle;
    },
    isPending: (id) => pending.has(id),
    /** Characters held by the legacy keys (they stay on disk next to the slots; they count toward the quota). */
    async legacyChars() { let n = 0; for (const k of [LEGACY_KEY, LEGACY_BAK, 'save.v17']) { try { const v = await storage.get(k); if (typeof v === 'string') n += v.length; } catch (e) { /* unreadable: not counted */ } } return n; },
    /** Total stored characters of all slots (the fallback localStorage holds about 5 million). */
    async totalBytes() { const { index } = await queue(loadIndex); return index.list.reduce((s, m) => s + (m.bytes || 0), 0); },
  };
  return api;
}
