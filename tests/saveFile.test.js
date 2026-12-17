import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { createSlots, MAX_SLOTS } from '../js/shared/slots.js';
import { createSaver } from '../js/shared/save.js';
import { parseImport, exportText, exportFileName, EXPORT_KIND, IMPORT_MAX_CHARS } from '../js/shared/saveFile.js';
import { migrate, MONEY_MAX } from '../js/shared/migrate.js';
import { createMine, getDelta, applyDelta } from '../js/mine/model/mine.js';
import { heightFor } from '../js/mine/model/gen.js';

const blobOf = (state, delta = { chunks: { '3': 'AAEC' } }, v = state.v) => JSON.stringify({ v, state, mineDelta: delta });

test('export -> import round trip keeps the stored blob byte for byte', () => {
  const s = newGame(42, { name: 'Kulta-Aarne' }); s.money = 1234;
  const raw = blobOf(s), text = exportText(raw, 'Kulta-Aarne', Date.UTC(2026, 11, 17));
  const j = JSON.parse(text);
  assert.equal(j.kind, EXPORT_KIND); assert.equal(j.format, 1); assert.equal(j.name, 'Kulta-Aarne'); assert.equal(j.exported, '2026-12-17T00:00:00.000Z');
  const r = parseImport(text);
  assert.equal(r.ok, true); assert.equal(r.raw, raw); assert.equal(r.name, 'Kulta-Aarne');
  assert.equal(r.state.money, 1234); assert.equal(r.state.v, SAVE_VERSION);
});

test('a bare save blob imports too (name from the state); an old version is migrated on a copy, the stored blob stays old', () => {
  const old = newGame(7, { name: 'Vanha' }); old.v = 14; old.player.gadgets.coolVest = true;
  const raw = blobOf(old, null, 14);
  const r = parseImport(raw);
  assert.equal(r.ok, true); assert.equal(r.name, 'Vanha');
  assert.equal(r.state.v, SAVE_VERSION); assert.deepEqual(r.state.player.gear, { heat: 1, cold: 0 });   // the v19 migration ran
  assert.equal(JSON.parse(r.raw).v, 14); assert.equal(JSON.parse(r.raw).state.player.gadgets.coolVest, true);
});

test('import refuses what is not a loadable save of this game', () => {
  const s = newGame(1);
  const bad = (text, reason) => { const r = parseImport(text); assert.equal(r.ok, false, text.slice(0, 40)); assert.equal(r.reason, reason, text.slice(0, 40)); };
  bad('', 'empty'); bad('   ', 'empty');
  bad('{not json', 'json');
  bad('[1,2]', 'kind'); bad('"x"', 'kind'); bad('{"hello":1}', 'kind');
  bad(JSON.stringify({ kind: 'other-game', save: JSON.parse(blobOf(s)) }), 'kind');
  bad(JSON.stringify({ kind: EXPORT_KIND, format: 9, save: JSON.parse(blobOf(s)) }), 'newer');
  bad(blobOf(s, null, SAVE_VERSION + 1), 'newer');
  bad(JSON.stringify({ v: 3, state: { seed: 'x', player: {}, map: {}, mine: {} } }), 'kind');
  bad(JSON.stringify({ v: 3, state: { seed: 1 } }), 'kind');
  bad(blobOf(s, { chunks: { 1: 42 } }), 'broken');
  bad(blobOf(s, { chunks: { 1: '<script>' } }), 'broken');
  bad(blobOf(s, 'nope'), 'broken');
  assert.equal(parseImport('x'.repeat(IMPORT_MAX_CHARS + 1)).reason, 'size');
  assert.equal(parseImport(null).reason, 'empty');
});

test('export file names are plain ASCII', () => {
  const d = new Date(2026, 0, 5).getTime();
  assert.equal(exportFileName('Peli 1', d), 'kaivos-peli-1-2026-01-05.json');
  assert.equal(exportFileName('Äijän öljykaivos!', d), 'kaivos-aijan-oljykaivos-2026-01-05.json');
  assert.equal(exportFileName('', d), 'kaivos-peli-2026-01-05.json');
  assert.equal(exportFileName('../../etc', d), 'kaivos-etc-2026-01-05.json');
});

test('importSlot: a new slot with the blob, a free name, the last played kept; full at 8; the slot loads', async () => {
  const storage = createMemoryBackend(), slots = createSlots({ storage });
  const saver = createSaver({ storage, getDelta: () => ({ chunks: {} }), slot: 's1', slots });
  const s1 = newGame(5, { name: 'Peli 1' });
  await saver.save(s1, null, { fresh: true }); await slots.createSlot({ id: 's1', name: 'Peli 1', state: s1 });
  const other = newGame(9, { name: 'Peli 1' }); other.money = 777;
  const r = parseImport(exportText(blobOf(other), 'Peli 1'));
  const meta = await slots.importSlot(r);
  assert.equal(meta.id, 's2'); assert.equal(meta.name, 'Peli 1 (2)'); assert.equal(meta.money, 777); assert.equal(meta.seed, 9);
  assert.equal(await storage.get('save:s2'), r.raw);
  const { last, list } = await slots.listSlots();
  assert.equal(last, 's1'); assert.equal(list.length, 2);
  assert.equal(await slots.readRaw('s2'), r.raw); assert.equal(await slots.readRaw('bad id'), null);
  saver.setSlot('s2'); const loaded = await saver.load();
  assert.equal(loaded.state.money, 777); assert.deepEqual(loaded.mineDelta, { chunks: { 3: 'AAEC' } });
  for (let i = list.length; i < MAX_SLOTS; i++) await slots.importSlot(r);
  await assert.rejects(slots.importSlot(r), /full/);
  assert.equal((await slots.listSlots()).list.length, MAX_SLOTS);
});

test('a real dug gen-7 mine (run-length coded r: chunks, trees, charges, fog) survives export -> import -> load -> applyDelta', async () => {
  const base = { seed: 4242, w: 160, h: heightFor(50), genVersion: 7, biome: 'home' };
  const m = await createMine(base);
  for (let y = 40; y < 70; y++) for (let x = 20; x < 90; x++) { const i = y * m.w + x; m.mat[i] = 0; m.den[i] = 0; }
  for (let cy = 1; cy <= 2; cy++) for (let cx = 0; cx < 3; cx++) m.changed[cy * m.cx + cx] = 1;
  if (m.trees.length) m.trees[0].cut = true;
  const delta = JSON.parse(JSON.stringify(getDelta(m)));
  assert.ok(Object.values(delta.chunks).some((s) => s.startsWith('r:')), 'the delta holds run-length coded chunks');
  const s = newGame(4242, { name: 'Syvä' }); s.mine.genVersion = 7;
  const r = parseImport(exportText(blobOf(s, delta), 'Syvä'));
  assert.equal(r.ok, true, r.reason);
  const storage = createMemoryBackend(), slots = createSlots({ storage });
  const meta = await slots.importSlot(r);
  const saver = createSaver({ storage, getDelta, slot: meta.id, slots });
  const loaded = await saver.load();
  const f = await createMine(base); applyDelta(f, loaded.mineDelta);
  assert.equal(Buffer.compare(Buffer.from(f.mat), Buffer.from(m.mat)), 0); assert.equal(Buffer.compare(Buffer.from(f.den), Buffer.from(m.den)), 0);
  if (m.trees.length) assert.equal(f.trees[0].cut, true);
});

test('import refuses a delta whose trees / gone / charges / h / fog / chunks are junk; applyDelta itself shrugs junk off', async () => {
  const s = newGame(7);
  const bad = [{ chunks: {}, trees: 5 }, { chunks: {}, gone: 'x' }, { chunks: {}, trees: [1, -1] }, { chunks: {}, gone: [0.5] }, { chunks: {}, charges: 'x' },
    { chunks: {}, h: -5 }, { chunks: {}, h: 'deep' }, { chunks: {}, fog: 7 }, { chunks: {}, fog: { chunks: 3 } }, { chunks: { 0: 'r:@@' } }, { chunks: { 0: 5 } }];
  for (const d of bad) assert.equal(parseImport(exportText(blobOf(s, d), 'X')).reason, 'broken', JSON.stringify(d));
  for (const d of [{ chunks: {}, trees: [], gone: [2], charges: [], h: 224, fog: { chunks: {} } }, { chunks: { 0: 'r:AQA=' } }, null])
    assert.equal(parseImport(exportText(blobOf(s, d), 'X')).ok, true, JSON.stringify(d));
  const m = await createMine({ seed: 5, w: 160, h: heightFor(50), genVersion: 7, biome: 'home' }), before = Buffer.from(m.mat);
  applyDelta(m, { chunks: { '-1': 'AAAA', abc: 'AAAA', 1e9: 'AAAA', 0: 5 }, trees: 5, gone: 'x', charges: 'x', h: 'deep', fog: 7 });
  assert.equal(Buffer.compare(Buffer.from(m.mat), before), 0);
});

test('migrate: money, steps and item amounts become finite numbers >= 0 (numeric strings read, junk dropped, capped)', () => {
  const s = newGame(3); s.money = '1500'; s.player.steps = '12';
  s.backpack.items = { gold: 'x', silver: -5, '1': 4.5, '2': '3', wood: Infinity, iron: 1e300, x: { a: 1 }, dynamite: 'lots' };
  s.storage.items = null;
  const out = migrate({ v: s.v, state: s });
  assert.equal(out.money, 1500); assert.equal(out.player.steps, 12);
  assert.deepEqual(out.backpack.items, { 1: 4.5, 2: 3, iron: MONEY_MAX, dynamite: 0 });
  assert.deepEqual(out.storage.items, {});
  for (const [money, want] of [[1e308, MONEY_MAX], [-3, 0], ['lots', 0], [NaN, 0], [null, 0], [{}, 0], [12.5, 12.5]]) {
    const g = newGame(3); g.money = money; g.player.steps = money; const o = migrate({ v: g.v, state: g });
    assert.equal(o.money, want, String(money)); assert.equal(o.player.steps, Math.floor(want));
  }
});

test('importSlot: when the index cannot be written the blob is taken back out; a long name is cut by code points', async () => {
  const mem = createMemoryBackend(); let failIndex = false;
  const storage = { get: mem.get, del: mem.del, async set(k, v) { if (failIndex && k === 'slots') throw new Error('quota'); return mem.set(k, v); } };
  const slots = createSlots({ storage });
  const r = parseImport(exportText(blobOf(newGame(1)), 'A'));
  failIndex = true;
  await assert.rejects(slots.importSlot(r), /quota/);
  assert.equal(await mem.get('save:s1'), undefined, 'no orphan blob');
  failIndex = false;
  const long = 'Kaivos' + '😀'.repeat(26);      // 32 code points, 58 UTF-16 units
  const a = await slots.importSlot({ ...r, name: long }), b = await slots.importSlot({ ...r, name: long });
  assert.equal(a.name, long);
  assert.equal(b.name, [...long].slice(0, 27).join('') + ' (2)'); assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(b.name), 'no lone surrogate');
});

test('loading an imported old (< v18) save does not write the global save.v17 rollback copy; the legacy-migrated slot still does', async () => {
  const storage = createMemoryBackend(), slots = createSlots({ storage });
  const old = newGame(8); old.v = 17;
  const r = parseImport(JSON.stringify({ v: 17, state: old, mineDelta: null }));
  assert.equal(r.ok, true);
  const meta = await slots.importSlot(r);
  await createSaver({ storage, getDelta, slot: meta.id, slots }).load();
  assert.equal(await storage.get('save.v17'), undefined);
  const st2 = createMemoryBackend(), legacyRaw = JSON.stringify({ v: 17, state: old, mineDelta: null });
  await st2.set('save', legacyRaw);
  const sl2 = createSlots({ storage: st2 }); await sl2.migrateLegacy();
  await createSaver({ storage: st2, getDelta, slot: 's1', slots: sl2 }).load();
  assert.equal(await st2.get('save.v17'), legacyRaw);
});
