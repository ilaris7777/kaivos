import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { createSlots, MAX_SLOTS } from '../js/shared/slots.js';
import { createSaver } from '../js/shared/save.js';
import { parseImport, exportText, exportFileName, EXPORT_KIND, IMPORT_MAX_CHARS } from '../js/shared/saveFile.js';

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
