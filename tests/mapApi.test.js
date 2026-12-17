// Kartta 2, K1: the map API (js/map/model/mapApi.js). Code 1 must equal the direct layers; codes 2 / 3 run through every switched caller on a stub generator.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/map/model/mapgen.js';
import { hexOf, fullHexOf, passableOf, pathOf, sitesOf, qualityOf, registerMapGenerator, sanitizeMapCode, codeOf } from '../js/map/model/mapApi.js';
import { qualityAt as qualityDirect } from '../js/map/model/qualityV1.js';
import { qualityAt, claimTier } from '../js/map/model/quality.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { claim, claimDrill, claimBiome, claimSpecial, claimAncientMap, activeClaims } from '../js/map/model/claims.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { claimCache, veinMapTarget } from '../js/map/model/gear.js';
import { createWanderer, pickHex, sanitizeWanderer } from '../js/map/model/wanderer.js';
import { hasMine, levelInfo } from '../js/mine/model/level.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { metaFromState } from '../js/shared/slots.js';
import { t } from '../js/shared/i18n.js';

const SEEDS = [1, 7, 12345, 99991, 4000000000, 31337];
const sample = (f) => { for (const s of SEEDS) for (let q = -14; q <= 14; q += 2) for (let r = -14; r <= 14; r += 3) f(s, q, r); };

test('code 1 API equals the direct layers (hex, full hex, passable, quality, sites)', () => {
  sample((s, q, r) => {
    const st = newGame(s);
    assert.deepEqual(hexOf(st, q, r), M.hexAtHoard(s, q, r));        // chunk 10 / 11b: the game's hex = hexAtFells + the workshop layer + the mineral-cache layer
    assert.deepEqual(hexOf(s, q, r), M.hexAtHoard(s, q, r));          // a bare seed is the classic map
    const fz = M.hexAtFells(s, q, r), x = hexOf(st, q, r);             // the workshop and the cache only land where hexAtFells has no find: everything else is the frozen layer
    if (x.disc && (x.disc.type === 'workshop' || x.disc.type === 'mineralCache')) assert.equal(fz.disc, null); else assert.deepEqual(x, fz);
    assert.deepEqual(fullHexOf(st, q, r), M.hexAtFull(s, q, r));
    assert.equal(passableOf(st, q, r), M.hexAt(s, q, r).passable);
    assert.equal(passableOf(st, q, r), M.hexAtBase(s, q, r).passable);
    assert.equal(qualityOf(st, q, r), qualityDirect(s, q, r));
    assert.equal(qualityAt(st, q, r), qualityDirect(s, q, r));
    assert.equal(qualityAt(s, q, r), qualityDirect(s, q, r));
  });
  for (const s of SEEDS) {
    const st = newGame(s), sites = sitesOf(st);
    assert.deepEqual(sites.biome, M.allBiomeSites(s)); assert.deepEqual(sites.special, M.specialSites(s));
    assert.deepEqual(sites.abandoned, M.abandonedSite(s)); assert.deepEqual(sites.fells, M.fellsSite(s)); assert.deepEqual(sites.cache, M.cacheSites(s)); assert.deepEqual(sites.workshop, M.workshopSite(s));
  }
});

test('code 2 / 3 without a registered generator fall back to the classic layers', () => {
  for (const code of [2, 3]) { const st = newGame(77, { mapVersion: code }); assert.equal(st.map.version, code); assert.deepEqual(hexOf(st, 3, -2), M.hexAtHoard(77, 3, -2)); }
});

test('code-1 pathOf equals the old A*', () => {
  for (const s of SEEDS) {
    const st = newGame(s);
    for (const to of [{ q: 4, r: -3 }, { q: -6, r: 5 }, { q: 9, r: 2 }, { q: 0, r: 0 }]) {
      const p = pathOf(st, { q: 0, r: 0 }, to);
      assert.deepEqual(path(st, { q: 0, r: 0 }, to), p); assert.deepEqual(path(s, { q: 0, r: 0 }, to), p);
      if (p.length) { assert.deepEqual(p[p.length - 1], to); for (const h of p) assert.ok(passableOf(st, h.q, h.r)); }
    }
  }
});

test('sanitizer and slot meta keep 1 / 2 / 3 and map anything else to 1', () => {
  for (const v of [1, 2, 3]) assert.equal(sanitizeMapCode(v), v);
  for (const v of [0, 4, -1, '2', null, undefined, NaN, 2.5, {}, true]) assert.equal(sanitizeMapCode(v), 1);
  for (const v of [1, 2, 3, 9, undefined, '3']) {
    const st = newGame(5); st.map.version = v;
    const m = migrate(JSON.parse(JSON.stringify(st)));
    assert.equal(m.map.version, [1, 2, 3].includes(v) ? v : 1);
    assert.equal(metaFromState(st).mapVersion, [1, 2, 3].includes(v) ? v : 1);
  }
  assert.equal(codeOf(newGame(1, { mapVersion: 3 })), 3); assert.equal(codeOf(12), 1);
  assert.equal(newGame(1, { mapVersion: 9 }).map.version, 1);
});

test('map type labels', () => {
  assert.equal(t('menu.map.1'), 'Manner (klassinen)'); assert.equal(t('menu.map.2'), 'Saaristo'); assert.equal(t('menu.map.3'), 'Manner');
});

// ---- a stub generator: an open plain with a lake wall at q = 6, and one find of every kind next to home ----
const FIND = { '1,0': { type: 'deposit', mat: 1, w: 0 }, '0,1': { type: 'drill' }, '-1,0': { type: 'biome', biome: 'bog' }, '0,-1': { type: 'special', kind: 'geode' }, '-1,1': { type: 'ancientMap' }, '1,-1': { type: 'cache', kind: 'heat' }, '2,0': { type: 'abandoned' }, '3,0': { type: 'deposit', mat: 1, w: 0 } };
const stub = (tag) => ({
  hex: (seed, q, r) => ({ terrain: q === 6 ? 'lake' : 'plain', passable: q !== 6, biome: tag, disc: FIND[q + ',' + r] || null }),
  quality: (seed, q, r) => (q + r) & 3 | 4,
  sites: (seed) => ({ tag }),
});

for (const code of [2, 3]) {
  test('stub generator for code ' + code + ' runs through every switched caller', () => {
    registerMapGenerator(code, stub('s' + code));
    try {
      const st = newGame(4242, { mapVersion: code });
      assert.equal(hexOf(st, 2, 2).biome, 's' + code); assert.equal(fullHexOf(st, 2, 2).biome, 's' + code);
      assert.equal(passableOf(st, 6, 0), false); assert.equal(passableOf(st, 5, 0), true);
      assert.deepEqual(sitesOf(st), { tag: 's' + code }); assert.equal(qualityOf(st, 1, 0), 5); assert.equal(qualityAt(st, 1, 0), 5);
      // path around the lake wall does not exist (q = 6 is a full wall in the stub only within the ranged search): the target itself is impassable
      assert.deepEqual(pathOf(st, { q: 0, r: 0 }, { q: 6, r: 0 }), []);
      const p = path(st, { q: 0, r: 0 }, { q: 4, r: 1 }); assert.equal(p.length, 5); assert.deepEqual(p[p.length - 1], { q: 4, r: 1 });
      // wanderer: placed on a passable find-free hex of the stub, sanitizer keeps it
      const w = createWanderer(st); assert.ok(passableOf(st, w.q, w.r)); assert.equal(hexOf(st, w.q, w.r).disc, null);
      const h = pickHex(st, w, 1); assert.ok(passableOf(st, h.q, h.r));
      st.wanderer = w; assert.deepEqual(sanitizeWanderer(JSON.parse(JSON.stringify(w)), st), w);
      assert.equal(migrate(JSON.parse(JSON.stringify(st))).map.version, code);
      // claims
      const at = (q, r) => { st.map.pos = { q, r }; };
      st.player.steps = 50;
      at(1, 0); const c = claim(st, 1, 0); assert.ok(c.ok); assert.equal(c.tier, 5); assert.equal(claimTier(st, c.claim), 5);
      at(0, 1); assert.ok(claimDrill(st, 0, 1).ok);
      at(-1, 0); assert.ok(claimBiome(st, -1, 0).ok);
      at(0, -1); assert.ok(claimSpecial(st, 0, -1).ok);
      at(-1, 1); assert.ok(claimAncientMap(st, -1, 1).ok);
      at(1, -1); assert.ok(claimCache(st, 1, -1).ok);
      assert.ok(activeClaims(st).length >= 1);
      // travel: a step onto a find raises its event; the wall blocks
      at(0, 0); const ev = stepTo(st, { q: 1, r: 0 }); assert.ok(Array.isArray(ev)); at(5, 0); assert.equal(stepTo(st, { q: 6, r: 0 }), null);
      // gear: the vein-map search reads hexes and quality through the API (nothing at tier >= 4 unclaimed? the stub's 3,0 is tier 6)
      st.map.pos = { q: 0, r: 0 }; const vm = veinMapTarget(st); assert.ok(vm === null || vm.tier >= 4);
      // level scene and the next mine
      assert.equal(hasMine(st, 2, 0), true); assert.equal(hasMine(st, 1, 0), false); assert.equal(levelInfo(st, 2, 0).biome, 's' + code);
      pinNewMine(st, 123); assert.ok(st.mine.boosts);
    } finally { registerMapGenerator(code, null); }
  });
}

test('a generator can bring its own path and passability; unregistering restores the fallback', () => {
  registerMapGenerator(2, { hex: () => ({ passable: false, disc: null }), passable: () => true, path: (s, a, b) => [b] });
  const st = newGame(9, { mapVersion: 2 });
  assert.equal(passableOf(st, 1, 1), true); assert.deepEqual(pathOf(st, { q: 0, r: 0 }, { q: 3, r: 0 }), [{ q: 3, r: 0 }]);
  registerMapGenerator(2, null);
  assert.deepEqual(hexOf(st, 3, 3), M.hexAtFells(9, 3, 3));
  assert.throws(() => registerMapGenerator(1, {}));
});

test('hexOf hot path is as fast as the direct call (no extra allocation, no hidden cost)', () => {
  const st = newGame(12345);
  const run = (f) => { for (let i = 0; i < 3000; i++) f(i % 60 - 30, (i * 7) % 60 - 30); const t0 = process.hrtime.bigint(); for (let k = 0; k < 6; k++) for (let i = 0; i < 3000; i++) f(i % 60 - 30, (i * 7) % 60 - 30); return Number(process.hrtime.bigint() - t0); };
  run((q, r) => M.hexAtFells(12345, q, r));
  const direct = Math.min(run((q, r) => M.hexAtFells(12345, q, r)), run((q, r) => M.hexAtFells(12345, q, r)));
  const viaApi = Math.min(run((q, r) => hexOf(st, q, r)), run((q, r) => hexOf(st, q, r)));
  assert.ok(viaApi < direct * 1.5 + 2e6, `api ${viaApi} ns vs direct ${direct} ns`);
  const m0 = process.memoryUsage().heapUsed; let sink = 0;
  for (let i = 0; i < 20000; i++) sink += passableOf(st, 1, 0) ? 1 : 0;   // a cheap wrapper path: must not grow the heap per call
  assert.ok(process.memoryUsage().heapUsed - m0 < 5e6 + sink * 0);
});
