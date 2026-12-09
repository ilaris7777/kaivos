import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { createSaver } from '../js/shared/save.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { createSlots, MAX_SLOTS, UNDO_MS, sanitizeName, defaultName, metaFromState, readDeviceSettings, writeDeviceSettings, pickDevice } from '../js/shared/slots.js';

const getDelta = (m) => ({ chunks: { '0,0': m.tag } });
// a manual clock for the undo window
function clock() { const q = []; return { timers: { set: (f, ms) => { const t = { f, ms }; q.push(t); return t; }, clear: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); } }, fire() { for (const t of q.splice(0)) t.f(); }, get n() { return q.length; } }; }
async function legacy(storage, money = 123) {
  const s = newGame(7); s.money = money; s.stats.playMs = 5000;
  const raw = JSON.stringify({ v: s.v, state: s, mineDelta: { chunks: { a: 'AAA' } } }), bak = JSON.stringify({ v: s.v, state: { ...s, money: money - 1 }, mineDelta: { chunks: {} } });
  await storage.set('save', raw); await storage.set('save.bak', bak); await storage.set('save.v17', 'RAW17');
  return { raw, bak };
}
const snapshot = async (st, keys) => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await st.get(k)])));
const LEG = ['save', 'save.bak', 'save.v17'];

test('legacy migration: save -> save:s1 byte-identical, index written, old keys untouched', async () => {
  const st = createMemoryBackend(), { raw, bak } = await legacy(st), slots = createSlots({ storage: st });
  const before = await snapshot(st, LEG);
  await slots.migrateLegacy();
  assert.equal(await st.get('save:s1'), raw); assert.equal(await st.get('save:s1.bak'), bak);
  assert.deepEqual(await snapshot(st, LEG), before);
  const idx = JSON.parse(await st.get('slots'));
  assert.equal(idx.v, 1); assert.equal(idx.last, 's1'); assert.equal(idx.list.length, 1);
  assert.equal(idx.list[0].name, 'Peli 1'); assert.equal(idx.list[0].money, 123); assert.equal(idx.list[0].playMs, 5000); assert.equal(idx.list[0].mapVersion, 1);
});

test('legacy migration is idempotent (a second run changes nothing, even if the legacy keys changed)', async () => {
  const st = createMemoryBackend(); await legacy(st); const slots = createSlots({ storage: st });
  await slots.migrateLegacy();
  const idx1 = await st.get('slots'), s1 = await st.get('save:s1');
  await st.set('save', 'something newer');
  await createSlots({ storage: st }).migrateLegacy();
  assert.equal(await st.get('slots'), idx1); assert.equal(await st.get('save:s1'), s1);
});

test('crash between the copy and the index write: the re-run is clean', async () => {
  const st = createMemoryBackend(), { raw, bak } = await legacy(st);
  const crashing = { ...st, async set(k, v) { if (k === 'slots') throw new Error('crash'); return st.set(k, v); }, get: st.get, del: st.del };
  await assert.rejects(createSlots({ storage: crashing }).migrateLegacy());
  assert.equal(await st.get('save:s1'), raw); assert.equal(await st.get('slots'), undefined);   // copied, no index yet
  await createSlots({ storage: st }).migrateLegacy();
  assert.equal(await st.get('save:s1'), raw); assert.equal(await st.get('save:s1.bak'), bak);
  assert.equal(JSON.parse(await st.get('slots')).list.length, 1);
  assert.equal(await st.get('save'), raw);
});

test('crash after the first copy (bak not yet copied) also repeats cleanly', async () => {
  const st = createMemoryBackend(), { raw, bak } = await legacy(st);
  await st.set('save:s1', raw);                                   // a half-finished earlier run
  await createSlots({ storage: st }).migrateLegacy();
  assert.equal(await st.get('save:s1.bak'), bak);
});

test('no legacy save and no slots: nothing is created', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st });
  await slots.migrateLegacy();
  assert.equal(await st.get('slots'), undefined); assert.deepEqual((await slots.listSlots()).list, []);
});

test('the legacy v17 rollback copy and legacy keys survive a whole session of slot use', async () => {
  const st = createMemoryBackend(); await legacy(st); const before = await snapshot(st, LEG);
  const slots = createSlots({ storage: st }); await slots.migrateLegacy();
  const saver = createSaver({ storage: st, getDelta, slot: 's1', slots });
  const s = newGame(7); s.money = 500; await saver.save(s, { tag: 'X' }); await saver.save(s, { tag: 'Y' });
  const id = await slots.freeId(); await saver.save(newGame(2), null); // (writes s1 again, harmless)
  assert.equal(id, 's2');
  await saver.clear();
  assert.deepEqual(await snapshot(st, LEG), before);
});

async function twoSlots() {
  const st = createMemoryBackend(), c = clock(), slots = createSlots({ storage: st, timers: c.timers });
  const mk = async (id, name, money, tag) => {
    const saver = createSaver({ storage: st, getDelta, slot: id, slots });
    const s = newGame(money); s.money = money;
    await saver.save(s, { tag }); await slots.createSlot({ id, name, state: s }); await saver.save(s, { tag });
    return saver;
  };
  const a = await mk('s1', 'Eka', 100, 'A'), b = await mk('s2', 'Toka', 200, 'B');
  return { st, c, slots, a, b };
}

test('two slots never share data', async () => {
  const { st, a, b } = await twoSlots();
  assert.equal((await a.load()).state.money, 100); assert.equal((await b.load()).state.money, 200);
  assert.deepEqual((await a.load()).mineDelta, { chunks: { '0,0': 'A' } }); assert.deepEqual((await b.load()).mineDelta, { chunks: { '0,0': 'B' } });
  const s = newGame(1); s.money = 111; await a.save(s, { tag: 'A2' });
  assert.equal((await b.load()).state.money, 200); assert.equal(JSON.parse(await st.get('save:s2')).mineDelta.chunks['0,0'], 'B');
  assert.equal(JSON.parse(await st.get('save:s1.bak')).state.money, 100);
});

test('delete removes only its own keys, and only after the undo window', async () => {
  const { st, c, slots } = await twoSlots();
  const h = slots.deleteSlot('s1');
  assert.deepEqual((await slots.listSlots()).list.map((m) => m.id), ['s2'], 'hidden at once');
  assert.ok(await st.get('save:s1') && await st.get('save:s1.bak'), 'keys still there inside the window');
  assert.ok(JSON.parse(await st.get('slots')).list.some((m) => m.id === 's1'), 'still in the stored index (a closed tab loses nothing)');
  assert.equal(c.n, 1); c.fire(); assert.equal(await h.done, true);
  assert.equal(await st.get('save:s1'), undefined); assert.equal(await st.get('save:s1.bak'), undefined);
  assert.ok(await st.get('save:s2') && await st.get('save:s2.bak'));
  const idx = JSON.parse(await st.get('slots')); assert.deepEqual(idx.list.map((m) => m.id), ['s2']); assert.equal(idx.last, 's2');
  assert.equal(UNDO_MS, 8000);
});

test('Kumoa restores the slot and nothing is ever deleted', async () => {
  const { st, c, slots } = await twoSlots();
  const h = slots.deleteSlot('s2'); assert.equal(h.undo(), true); assert.equal(await h.done, false);
  c.fire();
  assert.deepEqual((await slots.listSlots()).list.map((m) => m.id).sort(), ['s1', 's2']);
  assert.ok(await st.get('save:s2') && await st.get('save:s2.bak'));
  assert.equal(h.undo(), false);
});

test('a slot inside its undo window keeps its id (no reuse) and does not count toward the limit', async () => {
  const { st, slots } = await twoSlots();
  slots.deleteSlot('s1');
  assert.equal(await slots.freeId(), 's3');
  await slots.createSlot({ id: 's3', name: 'x', state: newGame(1) });
  assert.equal((await slots.listSlots()).list.length, 2);
  assert.equal(JSON.parse(await st.get('slots')).list.length, 3);
});

test('8-slot limit', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st });
  for (let i = 0; i < MAX_SLOTS; i++) { const id = await slots.freeId(); await slots.createSlot({ id, name: '', state: newGame(i) }); }
  assert.equal((await slots.listSlots()).list.length, 8);
  await assert.rejects(slots.freeId(), /full/);
  await assert.rejects(slots.createSlot({ id: 's9', name: 'x', state: newGame(1) }), /full/);
  assert.deepEqual((await slots.listSlots()).list.map((m) => m.name).sort(), ['Peli 1', 'Peli 2', 'Peli 3', 'Peli 4', 'Peli 5', 'Peli 6', 'Peli 7', 'Peli 8']);
});

test('the index meta matches the state after a save', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st, now: () => 5000 });
  const s = newGame(9); await slots.createSlot({ id: 's1', name: 'Test', state: s });
  const saver = createSaver({ storage: st, getDelta, slot: 's1', slots });
  s.money = 1234.6; s.stats.playMs = 90 * 60000; s.map.drills = ['1,1', '2,2', '3,3'];
  await saver.save(s, { tag: 'T' });
  const m = (await slots.listSlots()).list[0], want = metaFromState(s);
  assert.equal(m.money, 1235); assert.equal(m.playMs, 90 * 60000); assert.ok(m.depthM > 0); assert.equal(m.depthM, want.depthM); assert.equal(m.updated, 5000);
  assert.equal(m.seed, 9); assert.equal(m.bytes, (await st.get('save:s1')).length); assert.equal(m.name, 'Test');
  s.money = 5; await saver.save(s, null); assert.equal((await slots.listSlots()).list[0].money, 5);
});

test('touchMeta for an id that is not in the index is a no-op; rename keeps the rest', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st });
  assert.equal(await slots.touchMeta('s5', newGame(1), 10), false); assert.equal(await st.get('slots'), undefined);
  await slots.createSlot({ id: 's1', name: 'A', state: newGame(1) });
  assert.equal(await slots.renameSlot('s1', '  Ilarin   saaret  '), true);
  assert.equal((await slots.listSlots()).list[0].name, 'Ilarin saaret');
  assert.equal(await slots.renameSlot('s1', '   '), false);
});

test('a corrupt slot falls back to its own .bak (and not to another slot)', async () => {
  const { st, a, b } = await twoSlots();
  const s = newGame(1); s.money = 150; await a.save(s, { tag: 'A3' });          // bak = money 100
  await st.set('save:s1', '{broken');
  assert.equal((await a.load()).state.money, 100);
  assert.equal((await b.load()).state.money, 200);
  await st.set('save:s1.bak', 'also broken'); assert.equal(await a.load(), null);
});

test('existing saver behaviour on slot s1: bak kept, a missing delta keeps the previous one, v17 copy once, clear keeps it', async () => {
  const st = createMemoryBackend(), saver = createSaver({ storage: st, getDelta });
  assert.equal(saver.slot, 's1');
  await saver.save(newGame(3), { tag: 'AAA' }); await saver.save(newGame(3), null);
  assert.deepEqual((await saver.load()).mineDelta, { chunks: { '0,0': 'AAA' } });
  await st.set('save:s1', JSON.stringify({ v: 17, state: newGame(3), mineDelta: null })); await saver.load();
  assert.ok(await st.get('save.v17'));
  await saver.clear(); assert.equal(await st.get('save:s1'), undefined); assert.ok(await st.get('save.v17'));
  const none = createSaver({ storage: st, getDelta, slot: null });
  await assert.rejects(none.save(newGame(1), null), /no active slot`?/); assert.equal(await none.load(), null);
});

test('map.version: missing -> 1, 2 kept, junk -> 1; newGame takes mapVersion and name', () => {
  const s = newGame(5); delete s.map.version;
  assert.equal(migrate({ v: s.v, state: s }).map.version, 1);
  assert.equal(newGame(5).map.version, 1); assert.equal(newGame(5, { mapVersion: 2, name: 'Saaret' }).map.version, 2); assert.equal(newGame(5, { name: 'Saaret' }).name, 'Saaret');
  const s2 = newGame(5, { mapVersion: 2 }); assert.equal(migrate({ v: s2.v, state: s2 }).map.version, 2);
  s2.map.version = 'x'; assert.equal(migrate({ v: s2.v, state: s2 }).map.version, 1);
  assert.equal(metaFromState(s).mapVersion, 1);
});

test('names: plain text 1-32 characters, default Peli N', () => {
  assert.equal(sanitizeName('a'.repeat(50)).length, 32); assert.equal(sanitizeName('  \n\t '), ''); assert.equal(sanitizeName(5), '');
  assert.equal(sanitizeName('<b>x</b>'), '<b>x</b>');          // plain text: the UI uses textContent
  assert.equal(defaultName([{ name: 'Peli 1' }, { name: 'Peli 3' }]), 'Peli 2');
});

test('a corrupt index is rebuilt from the slot keys; the global device settings roundtrip', async () => {
  const { st } = await twoSlots();
  await st.set('slots', '{nope');
  const slots = createSlots({ storage: st });
  assert.deepEqual((await slots.listSlots()).list.map((m) => m.id).sort(), ['s1', 's2']);
  assert.equal(await readDeviceSettings(st), null);
  const s = newGame(1); s.settings.zoom = 150; s.settings.fpsCap = 60; s.settings.reducedMotion = true; s.settings.smartAim = false;
  await writeDeviceSettings(st, s.settings);
  assert.deepEqual(await readDeviceSettings(st), { cellPx: 4, zoom: 150, bindings: null, reducedMotion: true, resolution: 'auto', fpsCap: 60 });
  assert.deepEqual(Object.keys(pickDevice(s.settings)).sort(), ['bindings', 'cellPx', 'fpsCap', 'reducedMotion', 'resolution', 'zoom']);
  await st.set('settings', '{"zoom":"evil"}'); assert.deepEqual(await readDeviceSettings(st), {});
});

// ---- chunk S review fixes
import { hashString } from '../js/shared/slots.js';
import { localStorageChars } from '../js/shared/storage.js';
import { estimateChars, QUOTA_WARN_CHARS } from '../js/menu/startMenu.js';

test('freeId skips an orphan save:<id> key, an orphan .bak, and a slot whose index entry was lost', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st });
  await st.set('save:s1', '{"v":1}'); await st.set('save:s2.bak', '{"v":1}');
  assert.equal(await slots.freeId(), 's3');
  await slots.createSlot({ id: 's3', name: '', state: newGame(1) });
  await st.set('save:s4', ''); assert.equal(await slots.freeId(), 's4');       // an empty value is not data
  const saver = createSaver({ storage: st, getDelta, slot: 's4', slots }); await saver.save(newGame(2), null);   // data on disk, no index entry (lost)
  assert.equal(await slots.freeId(), 's5');
});

test('two tabs: the second freeId sees the first tab\'s key once written, and createSlot of both keeps both cards', async () => {
  const st = createMemoryBackend(), a = createSlots({ storage: st }), b = createSlots({ storage: st });
  const ida = await a.freeId();
  const sa = createSaver({ storage: st, getDelta, slot: ida, slots: a }); await sa.save(newGame(1), null, { fresh: true });
  const idb = await b.freeId(); assert.notEqual(idb, ida);
  const sb = createSaver({ storage: st, getDelta, slot: idb, slots: b }); await sb.save(newGame(2), null, { fresh: true });
  await a.createSlot({ id: ida, name: 'A', state: newGame(1) }); await b.createSlot({ id: idb, name: 'B', state: newGame(2) });
  assert.deepEqual((await a.listSlots()).list.map((m) => m.id).sort(), [ida, idb].sort());
});

test('a fresh first save writes an explicit empty delta and no .bak', async () => {
  const st = createMemoryBackend(), saver = createSaver({ storage: st, getDelta, slot: 's1' });
  await st.set('save:s1', JSON.stringify({ v: 1, state: {}, mineDelta: { chunks: { x: 'OLD' } } }));   // stale leftovers must not leak in or be rotated
  await saver.save(newGame(3), null, { fresh: true });
  assert.deepEqual(JSON.parse(await st.get('save:s1')).mineDelta, { chunks: {} });
  assert.equal(await st.get('save:s1.bak'), undefined);
  await saver.save(newGame(3), null);                      // later saves keep the delta and rotate as before
  assert.ok(await st.get('save:s1.bak'));
});

test('legacy migration records migratedFrom, legacyHash and legacyPlayMs', async () => {
  const st = createMemoryBackend(), { raw } = await legacy(st), slots = createSlots({ storage: st });
  await slots.migrateLegacy();
  const idx = JSON.parse(await st.get('slots')), m = idx.list[0];
  assert.equal(m.migratedFrom, 'save'); assert.equal(m.legacyHash, hashString(raw)); assert.equal(m.legacyPlayMs, 5000);
});

async function migrated(playMs2) {
  const st = createMemoryBackend(); await legacy(st); const slots = createSlots({ storage: st }); await slots.migrateLegacy();
  const s = newGame(7); s.money = 999; s.stats.playMs = playMs2;
  const newer = JSON.stringify({ v: s.v, state: s, mineDelta: { chunks: {} } });
  return { st, slots, newer };
}
test('a newer legacy save written by an old tab after migration is imported as a NEW slot; s1 is untouched', async () => {
  const { st, slots, newer } = await migrated(9000);
  const s1 = await st.get('save:s1'); await st.set('save', newer);
  const r = await slots.syncLegacy();
  assert.equal(r.result, 'imported');
  const list = (await slots.listSlots()).list;
  assert.equal(list.length, 2); assert.equal(await st.get('save:s1'), s1);
  const m = list.find((x) => x.id === r.id); assert.equal(m.name, 'Peli 1 (vanha)'); assert.equal(m.money, 999); assert.equal(await st.get('save:' + r.id), newer);
  assert.equal(await st.get('save'), newer);
  assert.equal((await slots.syncLegacy()).result, 'known');   // recorded: not imported twice
  assert.equal((await slots.listSlots()).list.length, 2);
  slots.deleteSlot('s1', 0); await slots.deleteSlot('s1').flush(); slots.deleteSlot(r.id).flush && await slots.deleteSlot(r.id).flush();
  assert.equal((await slots.syncLegacy()).result, 'known');   // deleting the imported slots does not bring the old key back
  assert.equal((await slots.listSlots()).list.length, 0);
});
test('legacy with less or equal play time, or unreadable, is not imported', async () => {
  const a = await migrated(100); await a.st.set('save', a.newer);
  assert.equal((await a.slots.syncLegacy()).result, 'known');
  const b = await migrated(9000); await b.st.set('save', 'garbage');
  assert.equal((await b.slots.syncLegacy()).result, 'none');
  assert.equal((await b.slots.listSlots()).list.length, 1);
});
test('an index from before hashes were recorded does not duplicate a slot that already holds the legacy blob', async () => {
  const st = createMemoryBackend(), { raw } = await legacy(st), slots = createSlots({ storage: st }); await slots.migrateLegacy();
  const idx = JSON.parse(await st.get('slots')); delete idx.legacy; delete idx.list[0].legacyHash; delete idx.list[0].legacyPlayMs; delete idx.list[0].migratedFrom;
  await st.set('slots', JSON.stringify(idx));
  assert.equal((await slots.syncLegacy()).result, 'known'); assert.equal((await slots.listSlots()).list.length, 1);
  assert.equal(await st.get('save'), raw);
});
test('newer legacy save with all 8 slots used: result full, nothing written', async () => {
  const { st, slots, newer } = await migrated(9000);
  for (let i = 1; i < MAX_SLOTS; i++) await slots.createSlot({ id: await slots.freeId(), name: '', state: newGame(i) });
  await st.set('save', newer); const before = await st.get('slots');
  assert.equal((await slots.syncLegacy()).result, 'full'); assert.equal(await st.get('slots'), before);
});
test('migration copy that throws rejects and records nothing; a retry then succeeds', async () => {
  const st = createMemoryBackend(); await legacy(st);
  let fail = true; const flaky = { ...st, async set(k, v) { if (fail && k === 'save:s1.bak') throw new Error('boom'); return st.set(k, v); } };
  const slots = createSlots({ storage: flaky });
  await assert.rejects(slots.syncLegacy(), /boom/);
  assert.equal(await st.get('slots'), undefined);
  fail = false; assert.equal((await slots.syncLegacy()).result, 'migrated');
  assert.equal((await slots.listSlots()).list.length, 1);
});
test('a rebuilt index probes s1..s32 and uses the name kept inside the save', async () => {
  const st = createMemoryBackend(), slots = createSlots({ storage: st });
  const a = newGame(1, { name: 'Kultakaivos' }), b = newGame(2);
  await st.set('save:s1', JSON.stringify({ v: a.v, state: a, mineDelta: { chunks: {} } })); await st.set('save:s30', JSON.stringify({ v: b.v, state: b, mineDelta: { chunks: {} } }));
  await st.set('slots', '{broken');
  const list = (await slots.listSlots()).list;
  assert.deepEqual(list.map((m) => m.name).sort(), ['Kultakaivos', 'Peli 30']);
});
test('quota estimate: real localStorage chars when used, else 2x slots + legacy keys; warn at 2.5M', () => {
  assert.equal(QUOTA_WARN_CHARS, 2500000);
  assert.equal(estimateChars({ total: 1000, legacyChars: 50 }), 2050);
  assert.equal(estimateChars({ total: 1000, localChars: 777, legacyChars: 50 }), 777);
  const ls = { length: 2, key: (i) => ['ab', 'cde'][i], getItem: (k) => (k === 'ab' ? 'xyz' : '12') };
  assert.equal(localStorageChars(ls), 2 + 3 + 3 + 2);
});
