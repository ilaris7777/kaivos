import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { GEN_VERSION } from '../js/mine/model/gen.js';
import { createSaver } from '../js/shared/save.js';
import { createMemoryBackend } from '../js/shared/storage.js';

test('newGame has the contract shape', () => {
  const s = newGame(12345);
  assert.equal(s.v, SAVE_VERSION); assert.equal(s.seed, 12345); assert.equal(s.money, 0); assert.equal(s.scene, 'mine');
  assert.deepEqual(s.settings, { cellPx: 4, zoom: 200, bindings: null, reducedMotion: false, smartAim: true, mineralAim: true, resolution: 'auto', fpsCap: 0 });
  assert.deepEqual(s.player.hotbar, ['pickaxe', 'shovel', 'axe', 'ladder', 'platform', 'rope', 'beacon', null, null, null]);
  assert.equal(s.player.hotbar.length, 10); assert.equal(s.player.sel, 0);
  assert.deepEqual(s.player.upgrades, { pickPower: 0, pickSpeed: 0, shovelSpeed: 0, capacity: 0, drillBlade: 0, drillCool: 0, hammerTank: 0, hammerWidth: 0, blastRadius: 0, blastYield: 0, hookLen: 0, wedgeDepth: 0, swingPower: 0, diamondTip: 0, glint: 0, beam: 0 });
  assert.deepEqual(s.player.beacons, { owned: 0, placed: [] });
  assert.deepEqual(s.backpack, { items: {} }); assert.deepEqual(s.storage, { items: { wood: 10, rope: 0 } });
  assert.deepEqual(s.map, { version: 1, pos: { q: 0, r: 0 }, explored: ['0,0'], visited: ['0,0'], claims: [], used: [], drills: [], off: [], zonesOff: [], useAncient: false, active: {}, mythic: null, biomes: [], special: [], ancientMaps: 0, abandoned: {}, caches: [], workshops: [], events: {}, hoards: {} });
  assert.equal(s.mine.genVersion, GEN_VERSION); assert.equal(GEN_VERSION, 7); assert.deepEqual(s.mine.unlocked, []); assert.equal(s.mine.biome, 'home'); assert.equal(s.map.nextBiome, undefined); assert.deepEqual(s.mine.zones, []); assert.deepEqual(s.mine.deposits, {}); assert.equal(s.mine.built, 0); assert.equal(typeof s.mine.seed, 'number');
  assert.deepEqual(s.stats, { playMs: 0, hoardBest: 0 });
  assert.equal(s.market.tick, 0); assert.equal(s.market.surge, null); assert.equal(s.market.rates[1], 1);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);            // plain JSON
  assert.notDeepEqual(newGame(1).mine.seed, newGame(2).mine.seed);
});

test('migrate passes v1 through and fills missing keys', () => {
  const s = newGame(5); s.money = 99;
  assert.equal(migrations.length, SAVE_VERSION - 1); assert.equal(SAVE_VERSION, 25);
  const out = migrate({ v: 1, state: s, mineDelta: null });
  assert.equal(out.money, 99); assert.equal(out.v, SAVE_VERSION);
  const partial = JSON.parse(JSON.stringify(s)); delete partial.stats; delete partial.settings.smartAim;
  const fixed = migrate({ v: 1, state: partial });
  assert.deepEqual(fixed.stats, { playMs: 0, hoardBest: 0 }); assert.equal(fixed.settings.smartAim, true);
  assert.throws(() => migrate({ v: 99, state: s }));
  assert.throws(() => migrate(null));
});

test('save/load roundtrip with fake storage, backup kept', async () => {
  const storage = createMemoryBackend();
  const saver = createSaver({ storage, getDelta: (m) => ({ chunks: { '0,0': m.tag } }) });
  assert.equal(await saver.load(), null);
  const s = newGame(7); s.money = 10;
  await saver.save(s, { tag: 'AAA' });
  s.money = 20;
  await saver.save(s, { tag: 'BBB' });
  const loaded = await saver.load();
  assert.equal(loaded.state.money, 20); assert.deepEqual(loaded.mineDelta, { chunks: { '0,0': 'BBB' } });
  const bak = JSON.parse(await storage.get('save:s1.bak'));
  assert.equal(bak.state.money, 10);
  await storage.set('save:s1', '{broken');                      // corrupted main save falls back to backup
  assert.equal((await saver.load()).state.money, 10);
});

test('v1 -> v2 migration unlocks claimed minerals and adds drills', async () => {
  const { MAT_INDEX } = await import('../js/mine/data/materials.js');
  const s = newGame(5); s.v = 1; delete s.map.drills; delete s.mine.unlocked;
  s.map.claims = [{ q: 1, r: 1, mat: MAT_INDEX.coal, w: 1 }, { q: 2, r: 1, mat: MAT_INDEX.iron, w: 1 }];
  const out = migrate({ v: 1, state: s });
  assert.deepEqual(out.map.drills, []);
  assert.deepEqual(out.mine.unlocked, [MAT_INDEX.iron]);      // coal is Common: never locked
});

test('v2 -> v3 puts the axe in the first free hotbar slot, once', () => {
  const st = newGame(5); st.player.hotbar = ['pickaxe', 'shovel', 'ladder', 'platform', 'rope', 'beacon', null, null, null];
  const out = migrate({ v: 2, state: st });
  assert.deepEqual(out.player.hotbar.slice(0, 7), ['pickaxe', 'shovel', 'ladder', 'platform', 'rope', 'beacon', 'axe']);
  assert.equal(out.player.hotbar.filter(x => x === 'axe').length, 1);
});

test('hotbar: 10 slots (key 0), older 9-slot saves padded', () => {
  assert.equal(newGame(1).player.hotbar.length, 10);
  const st = newGame(2); st.player.hotbar = ['pickaxe', 'shovel', 'axe', null, null, null, null, null, null];
  assert.equal(migrate({ v: SAVE_VERSION, state: st }).player.hotbar.length, 10);
});

test('v3 -> v4 adds a fresh market; old saves load', () => {
  const st = newGame(9); st.v = 3; delete st.market;
  const out = migrate({ v: 3, state: st });
  assert.equal(out.v, SAVE_VERSION); assert.ok(out.market && out.market.rates[1] === 1 && out.market.hist[1].length === 1);
  const old = newGame(9); delete old.market;
  assert.ok(migrate({ v: 1, state: old }).market.nextSurge >= 120);
});

test('migrate never bumps an existing mine genVersion (old mines keep generating with their own version)', () => {
  const st = newGame(5); st.mine.genVersion = 2;
  assert.equal(migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(st)) }).mine.genVersion, 2);
  const old = newGame(5); delete old.mine.genVersion;                 // pre-versioning save: marked as v1 so main.js starts it fresh
  assert.equal(migrate({ v: 1, state: old }).mine.genVersion, 1);
  assert.equal(migrate({ v: 1, state: { ...newGame(5), mine: { ...newGame(5).mine, genVersion: 2 } } }).mine.genVersion, 2);
});
