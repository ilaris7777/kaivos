import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { MAT_CODE } from '../js/map/data/codes.js';
import { hexAt, hexAtBase } from '../js/map/model/mapgen.js';
import { hexAt as frozenHexAt } from './fixtures/mapgen-v6.js';
import { within } from '../js/map/model/hex.js';
import { path } from '../js/map/model/travel.js';
import { unlockedFor, unlockedForMine, activeClaims, levelSummary, matInBiome } from '../js/map/model/claims.js';
import { candidates } from '../js/shop/model/orders.js';
import { newGame } from '../js/shared/state.js';
import { makeOffers } from '../js/map/model/wanderer.js';
import { tickMarket } from '../js/shop/model/market.js';

const GOLD = { 12345: 1661091143, 777: 432375280, 4242: 3307116613 };   // FNV-1a of terrain + discovery (type, mineral NAME, weight) over radius 30
const fnv = (s) => { let f = 0x811c9dc5; for (let i = 0; i < s.length; i++) { f ^= s.charCodeAt(i); f = Math.imul(f, 16777619) >>> 0; } return f; };
const sig = (get, seed) => within(0, 0, 30).map((h) => {
  const x = get(seed, h.q, h.r), d = x.disc;
  return x.terrain[0] + (d ? d.type[0] + (d.mat !== undefined ? MATERIALS[d.mat].id : d.id || '') + (d.w || '') : '') + ';';
}).join('');

test('golden hash: the frozen v6 generator and hexAtBase both match the recorded map (3 seeds, mineral names)', () => {
  for (const seed of Object.keys(GOLD).map(Number)) {
    assert.equal(fnv(sig(frozenHexAt, seed)), GOLD[seed], 'fixture ' + seed);
    assert.equal(fnv(sig(hexAtBase, seed)), GOLD[seed], 'hexAtBase ' + seed);
  }
});

test('map mineral codes: two letters, unique for every material', () => {
  const seen = new Map();
  for (const m of MATERIALS) {
    if (m.id === 'air') continue;
    const c = MAT_CODE[m.id];
    assert.ok(typeof c === 'string' && c.length === 2, m.id);
    assert.ok(!seen.has(c), c + ' used by ' + seen.get(c) + ' and ' + m.id);
    seen.set(c, m.id);
  }
});

test('path passability does not depend on the biome overlay', () => {
  for (const h of within(0, 0, 25)) assert.equal(hexAt(777, h.q, h.r).passable, hexAtBase(777, h.q, h.r).passable);
  assert.ok(path(777, { q: 0, r: 0 }, { q: 3, r: -3 }).length >= 0);
});

test('an amber claim does not unlock amber for a home mine (orders, market, side panel)', () => {
  const s = newGame(21); s.map.claims = [{ q: 1, r: 1, mat: MAT_INDEX.amber, w: 1 }, { q: 2, r: 2, mat: MAT_INDEX.lead, w: 1 }];
  const act = activeClaims(s);
  assert.deepEqual(unlockedForMine(act, 'bog'), [MAT_INDEX.amber, MAT_INDEX.lead].sort((a, b) => a - b));
  assert.deepEqual(unlockedForMine(act, 'home'), [MAT_INDEX.lead]);
  assert.ok(unlockedFor(act).includes(MAT_INDEX.amber));
  // home mine as regenerate() builds it
  s.mine.biome = 'home'; s.mine.unlocked = unlockedForMine(act, s.mine.biome);
  assert.ok(!candidates(s).includes(MAT_INDEX.amber));
  for (let i = 0; i < 400; i++) { tickMarket(s, 5); assert.ok(!s.market.surge || s.market.surge.mat !== MAT_INDEX.amber); }
  for (let mv = 0; mv < 40; mv++) assert.ok(!makeOffers(s, mv).some((o) => o.mat === MAT_INDEX.amber));
  const row = levelSummary(s).find((r) => r.mat === MAT_INDEX.amber);
  assert.equal(row.inMine, false);
  // bog mine: amber is in
  s.mine.biome = 'bog'; s.mine.unlocked = unlockedForMine(act, 'bog');
  assert.ok(levelSummary(s).find((r) => r.mat === MAT_INDEX.amber).inMine);
  assert.equal(matInBiome(MAT_INDEX.amber, 'home'), false);
});
