// Chunk-4 follow-ups: geode density by pinned finds, chamber shell without gaps, failed new mine restores the state, v17 rollback copy, new-mine panel texts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, checksum, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { geodesOfBand, geodeDensity } from '../js/mine/model/gen6deep.js';
import { chamberSpot } from '../js/mine/model/features.js';
import { CHAMBER } from '../js/mine/data/features.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { createSaver } from '../js/shared/save.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { newMineRefund } from '../js/shop/model/economy.js';
import { pinNewMine, snapshotNewMine, restoreNewMine } from '../js/map/model/newMine.js';
import { geodeRate } from '../js/map/model/claims.js';
import { newMineDepthText, createNextMine } from '../js/map/ui/nextMine.js';
import { t } from '../js/shared/i18n.js';
import { depthFor } from '../js/mine/data/depth.js';

test('geode density: 0.6 + 0.35 per pinned find (max 8 = 3.4 per 100 m per 160 columns); no features = base', () => {
  assert.equal(geodeDensity(0), 0.6); assert.ok(Math.abs(geodeDensity(8) - 3.4) < 1e-9); assert.ok(Math.abs(geodeDensity(3) - 1.65) < 1e-9); assert.equal(geodeDensity(99), geodeDensity(8));
  let n0 = 0, n8 = 0, n3 = 0;
  for (let seed = 1; seed <= 60; seed++) for (let b = 1; b <= 4; b++) { n0 += geodesOfBand(seed, 160, b, null, [], 0).length; n3 += geodesOfBand(seed, 160, b, null, [], 3).length; n8 += geodesOfBand(seed, 160, b, null, [], 8).length; }
  const per = (n) => n / (60 * 4);
  assert.ok(Math.abs(per(n0) - 0.6) < 0.15, 'base ' + per(n0)); assert.ok(Math.abs(per(n3) - 1.65) < 0.25, '3 ' + per(n3)); assert.ok(per(n8) > 2.8 && per(n8) <= 3.4, '8 ' + per(n8));
  assert.deepEqual(geodesOfBand(5, 320, 2, null, [], 4), geodesOfBand(5, 320, 2, null, [], 4));   // deterministic, row-local (band rng)
});
test('v6 generation uses the pinned geode count; a mine without features counts as 0', () => {
  const base = { genVersion: 6, seed: 777, w: 480, h: heightFor(300), zones: [] };
  const chal = (f) => { let n = 0; for (const m of f.mat) if (m === MAT_INDEX.chalcedony) n++; return n; };
  const a = generate({ ...base }), b = generate({ ...base, features: { geodes: 0, pipes: 0 } }), c = generate({ ...base, features: { geodes: 8, pipes: 0 } });
  assert.equal(checksum(a.mat), checksum(b.mat));
  assert.ok(chal(c) > chal(a) * 2, chal(a) + ' vs ' + chal(c));
});
test('v6 chamber shell has no gaps (pinned pipes, geodes and zone veins avoided or overwritten)', () => {
  const A = MAT_INDEX.ancient;
  for (let s = 1; s <= 12; s++) {
    const depth = [80, 150, 250, 400][s % 4], w = 480, features = { geodes: 3 + (s % 4), pipes: s % 3 }, zones = ['karst', 'volcanic'], seed = s * 7919;
    const ch = chamberSpot(seed, w, depth, features, 6, zones), f = generate({ seed, w, h: heightFor(depth), genVersion: 6, zones, features, chamber: ch });
    assert.ok(f.treasure, 'seed ' + s);
    const { x0, x1, y0, y1 } = f.treasure; let gaps = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const shell = !(x >= x0 + CHAMBER.WALL && x < x1 - CHAMBER.WALL && y >= y0 + CHAMBER.WALL && y < y1 - CHAMBER.WALL); if (shell && f.mat[y * w + x] !== A) gaps++; }
    assert.equal(gaps, 0, 'seed ' + s);
  }
});
test('a failed new mine puts refund, pin, beacons, elevator and map use back (snapshot / restore)', () => {
  const s = newGame(31); s.mine.built = 40; s.money = 123.5; s.player.beacons = { owned: 2, placed: [{ x: 1, y: 2 }] }; s.player.elevator = { owned: 1 }; s.mine.elevator = { x: 5 };
  s.map.ancientMaps = 2; s.map.useAncient = true; s.storage.items.dynamite = 1;
  const mine = { charges: [{ x: 1 }, { x: 2 }] }, chargesRef = mine.charges;
  const before = JSON.stringify([s.mine, s.player, s.money, s.storage, s.backpack, s.map.ancientMaps, s.map.useAncient]);
  const snap = snapshotNewMine(s, mine);
  newMineRefund(s); s.storage.items.dynamite += 2; mine.charges = []; pinNewMine(s, 99);
  assert.notEqual(JSON.stringify([s.mine, s.player, s.money, s.storage, s.backpack, s.map.ancientMaps, s.map.useAncient]), before);
  restoreNewMine(s, snap, mine);
  assert.equal(JSON.stringify([s.mine, s.player, s.money, s.storage, s.backpack, s.map.ancientMaps, s.map.useAncient]), before);
  assert.equal(mine.charges, chargesRef);
});
test('v17 save: a raw copy is kept once under save.v17, never overwritten, never cleared; v18 saves leave none', async () => {
  const storage = createMemoryBackend(), saver = createSaver({ storage, getDelta: () => ({ chunks: {} }) });
  const s = newGame(8); s.v = 17;
  const raw = JSON.stringify({ v: 17, state: s, mineDelta: { chunks: {} } });
  await storage.set('save:s1', raw);
  const out = await saver.load(); assert.equal(out.state.v, SAVE_VERSION);
  assert.equal(await storage.get('save.v17'), raw);
  await saver.save(out.state, null); await saver.save(out.state, null);    // 'save:s1' and its .bak are now v18
  assert.equal(JSON.parse(await storage.get('save:s1')).v, SAVE_VERSION);
  await saver.load(); assert.equal(await storage.get('save.v17'), raw, 'one-time');
  await storage.set('save:s1', JSON.stringify({ v: 17, state: { ...s, money: 5 }, mineDelta: { chunks: {} } })); await saver.load();
  assert.equal(await storage.get('save.v17'), raw, 'written only if absent');
  await saver.clear(); assert.equal(await storage.get('save.v17'), raw, 'clear() keeps it');
  const st2 = createMemoryBackend(), sv2 = createSaver({ storage: st2, getDelta: () => ({ chunks: {} }) });
  await sv2.save(newGame(9), null); await sv2.load(); assert.equal(await st2.get('save.v17'), undefined);
});
test('texts: new-mine wording, geode rates, depth line with the current depth when it differs', () => {
  assert.match(t('map.pop.ancientInfo', { n: 1 }), /Kytke kartta päälle Uusi kaivos -valinnoissa, niin uuteen kaivokseen tulee aarrekammio/);
  assert.match(t('map.biomeSiteInfo'), /Biomi tulee vyöhykkeenä uusiin kaivoksiin \(kytkettävissä pois\)/);
  assert.match(t('map.pop.biomeUnlock', { name: 'Suo' }), /Biomi tulee vyöhykkeenä uusiin kaivoksiin \(kytkettävissä pois\)/);
  assert.match(t('nmx.ancient.help'), /^Uuteen kaivokseen/);
  assert.match(t('ui.toast.appraised', { list: 'x' }), /katso kartan sivupaneeli/);
  for (const k of ['ui.toast.newBest', 'map.side.ancientNext', 'shop.new.chamberNext', 'shop.new.biome', 'map.side.biomeTitle']) assert.equal(t(k), k, k + ' deleted');
  assert.ok(geodeRate(0, 160) === 0.6 && geodeRate(8, 160) === 3.4 && geodeRate(0, 480) === 1.8);
  assert.match(t('map.pop.specialGeode', { x: '1,8' }), /1,8 geodia \/ 100 m/);
  const s = newGame(3); s.mine.genVersion = 5; s.map.drills = Array.from({ length: 30 }, () => ({}));
  const txt = newMineDepthText(s); assert.ok(txt.includes(depthFor(30, 6) + ' m') && txt.includes('nykyinen ' + depthFor(30, 5) + ' m'), txt);
  s.mine.genVersion = 6; assert.ok(!/nykyinen/.test(newMineDepthText(s)));
  assert.equal(t('ui.whatsnew.6'), 'Muinainen kartta käytetään vain, jos kytket sen päälle.'); assert.match(t('ui.whatsnew.7'), /Kertyneet kairaukset syventävät uutta kaivosta/);
});
