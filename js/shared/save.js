// Save/load. Saved blob = JSON string of { v, state, mineDelta }. Each slot has its own pair of keys: 'save:<id>' and the previous save as 'save:<id>.bak'.
import { SAVE_VERSION } from './state.js';
import { migrate } from './migrate.js';
import { createDefaultBackend } from './storage.js';
import { createSlots, slotKey, bakKey, metaFromState } from './slots.js';

const V17 = 'save.v17';   // V17: one-time copy of the raw pre-v18 save (rollback safety); written only if absent, never deleted by the game (clear() leaves it)

// getDelta(mine) -> { chunks } is injected so this module stays DOM- and engine-free for tests.
// slot: the active slot id ('s1' by default; null = none chosen yet, saving then fails). slots (optional): the slot manager; every save refreshes that slot's meta in the index.
export function createSaver({ storage, getDelta, slot = 's1', slots = null }) {
  let chain = Promise.resolve();
  // The global 'save.v17' rollback copy belongs to the old single save only: with a slot manager it is written just for a slot copied from it (migratedFrom 'save'),
  // never for an imported old file (that would pin a stranger's save as the rollback copy). Without a manager (tests, the pre-slot saver) every slot counts.
  async function isLegacySlot(id) {
    if (!slots) return true;
    try { const { list } = await slots.listSlots(); const m = list.find((x) => x.id === id); return !!(m && m.migratedFrom === 'save'); } catch (e) { return false; }
  }
  // stateJson and delta are snapshotted synchronously by save(), before any await.
  async function doSave(id, stateJson, delta, fresh) {
    const KEY = slotKey(id), BAK = bakKey(id);
    const prev = fresh ? undefined : await storage.get(KEY);   // fresh (a brand-new slot): nothing to carry over and nothing to rotate into .bak
    if (!delta && prev) { try { delta = JSON.parse(prev).mineDelta; } catch (e) { /* keep empty */ } }
    const blob = '{"v":' + SAVE_VERSION + ',"state":' + stateJson + ',"mineDelta":' + JSON.stringify(delta || { chunks: {} }) + '}';
    if (prev) await storage.set(BAK, prev);
    await storage.set(KEY, blob);
    return blob.length;
  }
  return {
    storage, slots,
    get slot() { return slot; },
    setSlot(id) { slot = id; },
    save(state, mine, opts = null) {
      if (!slot) return Promise.reject(new Error('no active slot'));
      const id = slot, stateJson = JSON.stringify(state), meta = slots ? metaFromState(state) : null;   // snapshot (state, delta, meta) before any await
      const fresh = !!(opts && opts.fresh), delta = mine ? getDelta(mine) : (fresh ? { chunks: {} } : null);   // fresh = explicit empty delta
      const p = chain.then(() => doSave(id, stateJson, delta, fresh)).then(async (bytes) => {
        if (slots) { try { await slots.touchMeta(id, null, bytes, meta); } catch (e) { /* the save itself is safe; the card refreshes with the next save */ } }
        return undefined;
      });
      chain = p.catch(() => {});
      return p;
    },
    async load() {
      if (!slot) return null;
      for (const key of [slotKey(slot), bakKey(slot)]) {
        let raw;
        try { raw = await storage.get(key); } catch (e) { continue; }
        if (!raw) continue;
        try {
          const saved = JSON.parse(raw);
          if ((saved.v | 0) < 18 && await isLegacySlot(slot)) { try { if (!(await storage.get(V17))) await storage.set(V17, raw); } catch (e) { /* the copy is a bonus: loading goes on */ } }   // the v18 save will overwrite 'save' and 'save.bak'
          return { state: migrate(saved), mineDelta: saved.mineDelta || null };
        } catch (e) { /* try backup */ }
      }
      return null;
    },
    async clear() { if (slot) { await storage.del(slotKey(slot)); await storage.del(bakKey(slot)); } },   // this slot only: never 'save.v17' and never the legacy keys
  };
}

let defaultSaver = null, loadingSaver = null;
/** Load the default saver (IndexedDB backend + the mine's getDelta). main.js awaits this at boot so saveGame can snapshot synchronously afterwards. */
export function preloadSaver() {
  if (defaultSaver) return Promise.resolve(defaultSaver);
  return loadingSaver || (loadingSaver = import('../mine/model/mine.js').then(({ getDelta }) => { const storage = createDefaultBackend(); return (defaultSaver = createSaver({ storage, getDelta, slot: null, slots: createSlots({ storage }) })); }));
}
/** Test hook: use this saver for saveGame / loadGame. */
export function setSaver(s) { defaultSaver = s; }
/**
 * Save the game. With the saver loaded (preloadSaver) the state and the mine delta are snapshotted SYNCHRONOUSLY in this call, so a caller that goes on to change
 * the state (a new mine: new seed, no delta) cannot get a mixed snapshot into the save. Before that, the first call waits for the saver, then snapshots.
 */
export function saveGame(state, mine) { return defaultSaver ? defaultSaver.save(state, mine) : preloadSaver().then((sv) => sv.save(state, mine)); }
export async function loadGame() { return (await preloadSaver()).load(); }
