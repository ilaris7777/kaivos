// Kartta 2, K4: the island generator of map code 2 (js/map/model/islandgen.js): determinism (independent of query order), the 91-hex start island, islands that never touch, connected islands and passable
// laituri hexes, the size / bridge-length / quality-tier distributions of the plan, section 3 variety targets, section 1 fairness on 500 seeds, the needed-minerals check on real hexes, every caller on a
// code-2 world, bridges honoured by passableOf / pathOf, hexOf speed and the frozen fixture tests/fixtures/mapv2-islands-v1.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hexOf, fullHexOf, passableOf, pathOf, sitesOf, qualityOf, codeOf } from '../js/map/model/mapApi.js';
import { islandAt, ringCells, hexAtV2, bridgeSite, cellOf, cellInfo, worldPlan, clearIslandCache, islandSilhouette, hexKey } from '../js/map/model/islandgen.js';   // registers map code 2
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { neededMinerals, sourceOf } from '../js/map/data/neededMinerals.js';
import { MID_DEPOSITS } from '../js/map/model/mapgenShared.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { BIOMES_V2 } from '../js/map/data/mapv2.js';
import * as D from '../js/map/data/islands.js';
import { within, DIRS } from '../js/map/model/hex.js';
import { fairness, hexMetrics, neededReal, encodeHex, recipeSummary, world, stat, islandStats, tierShares } from '../tools/mapv2-fair.mjs';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { metaFromState } from '../js/shared/slots.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { claim, claimDrill, claimBiome, claimSpecial, claimAncientMap, isClaimed } from '../js/map/model/claims.js';
import { qualityAt, claimTier } from '../js/map/model/quality.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { claimCache } from '../js/map/model/gear.js';
import { createWanderer, sanitizeWanderer, pickHex } from '../js/map/model/wanderer.js';
import { hasMine, levelInfo } from '../js/mine/model/level.js';
import { hexAtFells } from '../js/map/model/mapgen.js';
import { FIXTURE, SEEDS as FIX_SEEDS } from './fixtures/mapv2-islands-v1.js';

const seedOf = (i) => (i * 2654435761) >>> 0;
const w2 = (s) => world(s, 2);
const N_FAIR = 200;                                  // fairness + needed minerals share one loop over 200 seeds (500+ seeds run in the sim: tools/mapv2-fair.mjs)
const nk = (q, r) => q + ',' + r;
const dist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q - b.q + a.r - b.r)) / 2;
const islandsOf = (seed, maxRing) => { const out = []; for (let k = 0; k <= maxRing; k++) for (const c of ringCells(k)) out.push(islandAt(seed, c.a, c.b)); return out; };

test('map code 2 is registered by importing the generator; code 1 and code 3 stay as they were', () => {
  const st = newGame(77, { mapVersion: 2 });
  assert.equal(codeOf(st), 2);
  assert.deepEqual(hexOf(st, 4, -3), hexAtV2(77, 4, -3));
  assert.deepEqual(hexOf(newGame(77), 4, -3), hexAtFells(77, 4, -3));        // code 1 stays classic
  assert.equal(st.map.version, 2); assert.equal(metaFromState(st).mapVersion, 2); assert.equal(migrate(JSON.parse(JSON.stringify(st))).map.version, 2);
  assert.deepEqual(hexOf(st, 0, 0).disc, null); assert.equal(hexOf(st, 0, 0).terrain, 'plain'); assert.equal(hexOf(st, 0, 0).ring, 0);
});

test('deterministic: a cold world rebuilt from the seed gives the same hexes, qualities, sites and plan, whatever order it is queried in', () => {
  const hs = within(0, 0, 36).concat(within(30, -14, 12), within(-26, 40, 10));
  const grab = (s, order) => { const w = w2(s), o = order(hs.slice()); const m = new Map(); for (const h of o) m.set(nk(h.q, h.r), [encodeHex(w, h.q, h.r), qualityOf(w, h.q, h.r), passableOf(w, h.q, h.r)]); return JSON.stringify([hs.map((h) => m.get(nk(h.q, h.r))), sitesOf(w), worldPlan(s).landmarks, worldPlan(s).lifts]); };
  const shuffle = (a) => { let x = 12345; for (let i = a.length - 1; i > 0; i--) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  for (const s of [1, 12345, 4000000000, seedOf(7)]) {
    const a = grab(s, (x) => x); clearIslandCache();
    const b = grab(s, (x) => x.reverse()); clearIslandCache();
    const c = grab(s, shuffle); assert.equal(a, b); assert.equal(a, c);
  }
  assert.notEqual(grab(1, (x) => x), grab(2, (x) => x));
  // islands asked for in a different order (and the LRU churning) give the same island
  const s = 4242; clearIslandCache(); const fwd = islandsOf(s, 5).map((i) => JSON.stringify([i.key, i.size, i.biome, i.placed, i.laituri, [...i.map.values()].map((h) => h.disc)]));
  clearIslandCache(); const back = []; for (let k = 5; k >= 0; k--) for (const c of ringCells(k).reverse()) { const i = islandAt(s, c.a, c.b); back.push(JSON.stringify([i.key, i.size, i.biome, i.placed, i.laituri, [...i.map.values()].map((h) => h.disc)])); }
  assert.deepEqual(back.sort(), fwd.slice().sort());
});

test('hex shape is the classic one plus { island, ring, coast, laituri }; sea hexes are impassable and carry no find; finds sit on passable land only', () => {
  const classic = Object.keys(hexAtFells(1, 3, 3)).concat(['island', 'ring', 'coast', 'laituri']).sort(), seen = new Set(); let sea = 0, land = 0;
  for (let i = 1; i <= 20; i++) {
    const s = seedOf(i), w = w2(s);
    for (const h of within(0, 0, 60)) {
      const x = hexOf(w, h.q, h.r);
      assert.deepEqual(Object.keys(x).sort(), classic);
      assert.ok(['plain', 'forest', 'hill', 'mountain', 'sea'].includes(x.terrain)); assert.notEqual(x.terrain, 'lake');
      assert.equal(x.passable, x.terrain !== 'mountain' && x.terrain !== 'sea');
      assert.equal(passableOf(w, h.q, h.r), x.passable); assert.deepEqual(fullHexOf(w, h.q, h.r), x);
      if (x.terrain === 'sea') { sea++; assert.equal(x.disc, null); assert.equal(x.island, null); assert.equal(x.biome, 'home'); assert.equal(qualityOf(w, h.q, h.r), 0); continue; }
      land++;
      assert.ok(/^-?\d+,-?\d+$/.test(x.island)); assert.ok(Number.isInteger(x.ring) && x.ring >= 0); assert.ok(['home', ...BIOMES_V2].includes(x.biome));
      const d = x.disc; if (!d) continue;
      assert.ok(x.passable, 'finds only on passable hexes');
      seen.add(d.type === 'special' || d.type === 'cache' ? d.type + ':' + d.kind : d.type);
      if (d.type === 'deposit') { assert.ok(Number.isInteger(d.mat) && d.mat > 0); assert.ok([1, 1.5, 2.5].includes(d.w)); }
      if (d.type === 'biome') assert.equal(d.biome, x.biome);
      if (d.type === 'relic') assert.equal(typeof d.id, 'string');
      if (d.type === 'tower') assert.equal(d.radius, 5);
    }
  }
  assert.ok(sea > land / 3 && land > 1000);
  for (const k of ['deposit', 'relic', 'tower', 'drill', 'biome', 'special:geode', 'special:pipe', 'ancientMap', 'abandoned', 'cache:heat', 'cache:cold', 'workshop', 'mineralCache']) assert.ok(seen.has(k), 'find type ' + k);
});

test('the start island is exactly 91 hexes (a regular hexagon of radius 5 around home) for 50 seeds, and is never trimmed', () => {
  for (let i = 1; i <= 50; i++) {
    const s = seedOf(i), I = islandAt(s, 0, 0);
    assert.equal(I.size, 91); assert.equal(I.biome, 'home'); assert.equal(I.ring, 0); assert.deepEqual([I.cq, I.cr], [0, 0]);
    const set = new Set(I.hexes.map((h) => nk(h.q, h.r))); for (const h of within(0, 0, 5)) assert.ok(set.has(nk(h.q, h.r)));
    assert.equal(hexOf(w2(s), 6, 0).terrain === 'sea' || hexOf(w2(s), 6, 0).island !== '0,0', true);
  }
});

test('islands never touch: every bridge site has >= 2 sea hexes, and no hex of one island lies within 2 of another island (30 seeds, rings 0-3)', () => {
  for (let i = 1; i <= 30; i++) {
    const s = seedOf(i), w = w2(s), isl = islandsOf(s, 3);
    for (const I of isl) {
      for (const h of I.hexes) for (const d of within(h.q, h.r, 2)) { const x = hexOf(w, d.q, d.r); assert.ok(x.island === null || x.island === I.key, `${I.key} (${h.q},${h.r}) touches ${x.island} (seed ${s})`); }
      for (const [da, db] of DIRS) {
        const st = bridgeSite(s, { a: I.a, b: I.b }, { a: I.a + da, b: I.b + db });
        assert.ok(st && st.length >= 2, `bridge ${st && st.key} length ${st && st.length}`);
        assert.equal(st.hexes.length, st.length); for (const h of st.hexes) assert.equal(hexOf(w, h.q, h.r).terrain, 'sea', 'a bridge crosses sea only');
        assert.equal(dist(st.ends[0], st.ends[1]), st.length + 1);
        assert.deepEqual(bridgeSite(s, { a: I.a + da, b: I.b + db }, { a: I.a, b: I.b }), st);                  // the same site from both sides
        for (let e = 0; e < 2; e++) { const x = hexOf(w, st.ends[e].q, st.ends[e].r); assert.equal(x.island, st.cells[e]); assert.ok(x.coast && x.passable && x.terrain === 'plain' && x.disc === null); assert.ok(x.laituri && x.laituri.includes(st.cells[1 - e])); }
      }
    }
  }
  assert.equal(bridgeSite(5, { a: 0, b: 0 }, { a: 2, b: 0 }), null);
});

test('every island is connected, its passable hexes are connected, laituri hexes are passable and free of finds, mountains <= 12 %, no pits (30 seeds, rings 0-4)', () => {
  let piers = 0, mount = 0, tot = 0;
  const conn = (set, start) => { const seen = new Set([start]), st = [start]; while (st.length) { const [q, r] = st.pop().split(',').map(Number); for (const [dq, dr] of DIRS) { const k = nk(q + dq, r + dr); if (set.has(k) && !seen.has(k)) { seen.add(k); st.push(k); } } } return seen.size; };
  for (let i = 1; i <= 30; i++) {
    const s = seedOf(i), w = w2(s);
    for (const I of islandsOf(s, 4)) {
      const all = new Set(I.hexes.map((h) => nk(h.q, h.r))), pass = new Set(I.hexes.filter((h) => hexOf(w, h.q, h.r).passable).map((h) => nk(h.q, h.r)));
      assert.equal(conn(all, nk(I.cq, I.cr)), all.size, 'island ' + I.key + ' is one piece'); assert.equal(conn(pass, nk(I.cq, I.cr)), pass.size, 'passable hexes of ' + I.key + ' are one piece');
      assert.ok(pass.has(nk(I.cq, I.cr)));
      assert.equal(I.laituri.length > 0, true); piers += I.laituri.length;
      for (const l of I.laituri) { const x = hexOf(w, l.q, l.r); assert.ok(x.passable && x.disc === null && x.terrain === 'plain' && x.coast); assert.ok(conn(pass, nk(l.q, l.r)) === pass.size); }
      const m = I.hexes.filter((h) => hexOf(w, h.q, h.r).terrain === 'mountain').length; mount += m; tot += I.size;
      assert.ok(m <= Math.floor(0.12 * I.size), `${m} mountains of ${I.size}`);
      for (const h of I.hexes) for (const [dq, dr] of DIRS) { /* a pit would be a sea hex whose six neighbours are all land */ const x = hexOf(w, h.q + dq, h.r + dr); if (x.terrain === 'sea') assert.ok(DIRS.some(([a, b]) => hexOf(w, h.q + dq + a, h.r + dr + b).terrain === 'sea' || hexOf(w, h.q + dq + a, h.r + dr + b).island !== I.key), 'no one-hex pit'); }
      assert.ok(I.size >= 7 && I.size <= 135, 'size ' + I.size);
      assert.ok(I.site === null || I.biome !== 'home');
    }
  }
  assert.ok(piers > 600 && mount / tot > 0.03 && mount / tot < 0.12, `piers ${piers}, mountain share ${mount / tot}`);
});

test('size and bridge-length distributions are within 15 % of the plan numbers (size mean 49 / median 46 / 8-110 hexes; bridge median 7, 80 % in 4-9)', () => {
  const seeds = Array.from({ length: 20 }, (_, i) => seedOf(i + 1)), g = islandStats(seeds);
  assert.ok(Math.abs(g.sizes.mean / 49 - 1) <= 0.15, 'size mean ' + g.sizes.mean); assert.ok(Math.abs(g.sizes.median / 46 - 1) <= 0.15, 'size median ' + g.sizes.median);
  assert.ok(g.sizes.min >= 6 && g.sizes.max <= 125, `size range ${g.sizes.min}-${g.sizes.max}`);
  assert.ok(Math.abs(g.gaps.median / 7 - 1) <= 0.15, 'bridge median ' + g.gaps.median); assert.ok(g.gaps.share49 >= 0.8 * 0.85, 'bridge 4-9 share ' + g.gaps.share49);
  assert.ok(g.gaps.min >= 2 && g.gaps.max <= 16, `bridge range ${g.gaps.min}-${g.gaps.max}`);
  const classes = new Set(); for (const s of seeds.slice(0, 5)) for (const I of islandsOf(s, 3)) classes.add(I.sizeClass);
  assert.deepEqual([...classes].sort(), ['keski', 'luoto', 'pieni', 'suuri']);
});

test('deposit tier shares per ring are within 15 % of the plan table over 20 seeds (rarer tiers within 1.5 points)', () => {
  const seeds = Array.from({ length: 20 }, (_, i) => seedOf(i + 1));
  for (const k of [0, 1, 2, 3]) {
    const t = tierShares(seeds, k), plan = D.TIER_TABLE[k];
    for (let i = 0; i < 7; i++) {
      if (plan[i] >= 7) assert.ok(Math.abs(t.pct[i] / plan[i] - 1) <= 0.15, `ring ${k} tier ${i}: ${t.pct[i].toFixed(1)} vs ${plan[i]}`);
      else assert.ok(Math.abs(t.pct[i] - plan[i]) <= 1.5, `ring ${k} tier ${i}: ${t.pct[i].toFixed(1)} vs ${plan[i]}`);
    }
  }
});

test('dv: D(k) = 2, 5, 8, 11, 14 then +2 per ring; the island table has the two top bands', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10, 12].map(D.dOfRing), [2, 5, 8, 11, 14, 16, 18, 26, 30]);
  assert.equal(D.ISLAND_TIERS.length, 7); for (const r of D.ISLAND_TIERS) assert.ok(Math.abs(r.w.reduce((a, b) => a + b, 0) - 100) < 1e-9);
  assert.ok(D.ISLAND_TIERS[5].w[5] > D.ISLAND_TIERS[4].w[5] && D.ISLAND_TIERS[6].w[6] > D.ISLAND_TIERS[5].w[6]);
});

test('section 3 variety targets on the real hexes (200 seeds, rings 0-3)', () => {
  const N = 200, M = []; for (let i = 1; i <= N; i++) M.push(hexMetrics(seedOf(i), 2));
  const dep = stat(M.map((m) => m.counts.deposit || 0)); assert.ok(dep.cv >= 0.3, 'deposit CV ' + dep.cv);
  for (const c of ['relic', 'tower', 'drill', 'geode', 'pipe', 'ancientMap', 'abandoned', 'cache', 'workshop', 'mineralCache']) assert.ok(stat(M.map((m) => m.counts[c] || 0)).cv >= 0.4, 'CV of ' + c);
  for (const b of ['bog', 'karst', 'desert', 'volcanic', 'fells']) { const st = stat(M.map((m) => m.shares[b])); assert.ok(st.p10 <= 0.02, b + ' p10 ' + st.p10); assert.ok(st.p90 >= 0.12, b + ' p90 ' + st.p90); }
  const top = {}; for (const m of M) top[m.firstBiome] = (top[m.firstBiome] || 0) + 1;
  assert.ok(Math.max(...Object.values(top)) / N <= 0.25, 'first biome ' + JSON.stringify(top)); assert.ok(Object.keys(top).length >= 5);
  const dist = stat(M.map((m) => m.distinct)); assert.ok(dist.p10 <= 3 && dist.p90 >= 5, JSON.stringify(dist));
  assert.ok(stat(M.map((m) => m.pass)).cv >= 0.1);
  for (const b of BIOMES_V2) { const st = stat(M.map((m) => m.first[b]).filter((x) => x != null)); assert.ok(st.p90 - st.p10 >= 10, b + ' site distance width ' + (st.p90 - st.p10)); }
});

test('fairness (section 1 / 4 guarantees) and needed minerals on real hexes, 200 seeds in one loop: start island coal / iron / copper / tin / quartz / drill, first biome at ring 1, every biome by ring 7, caches, pipe, workshop, mineral cache, quality lifts; every needed mineral reachable within its window (early = start island + ring 1, mid <= ring 4, late <= ring 7); the recipe checks pass too', () => {
  const bad = [], miss = [];
  for (let i = 1; i <= N_FAIR; i++) {
    const s = seedOf(i), f = fairness(s, 2); if (!f.ok) bad.push(s + ': ' + f.fails.join('; '));
    for (const r of neededReal(s, 2)) if (!r.ok) miss.push(s + ' ' + r.mat);
    const nr = neededMineralsReachable(worldRecipe(s, 2)); assert.ok(nr.ok, JSON.stringify(nr.violations));
    const I0 = islandAt(s, 0, 0), w = w2(s);
    for (const m of ['coal', 'iron', 'copper', 'tin', 'quartz']) if (!I0.hexes.some((h) => { const d = hexOf(w, h.q, h.r).disc; return d && d.type === 'deposit' && d.mat === MAT_INDEX[m]; })) miss.push(s + ' start island ' + m);
  }
  assert.deepEqual(bad, []); assert.deepEqual(miss, []);
  for (const s of [0, 4294967295, 2147483648, 1, 2, 3]) { const f = fairness(s, 2); assert.ok(f.ok, s + ': ' + f.fails.join('; ')); }
  assert.ok(neededMineralsReachable(null).ok, 'worst case (recipe = null)');
  const mid = neededMinerals().filter((n) => n.stage === 'mid' && sourceOf(n.mat).via === 'deposit').map((n) => n.mat).sort();
  assert.deepEqual(MID_DEPOSITS.slice().sort(), mid);
});

test('guarantees sit where the plan says: landmark rings drawn per seed, first biome island at ring 1, pipe on the first volcanic island, forced biomes on islands that can hold them', () => {
  const rings = {};
  for (let i = 1; i <= 150; i++) {
    const s = seedOf(i), p = worldPlan(s), rc = worldRecipe(s, 2);
    for (const [id, win] of Object.entries(D.LANDMARK_RINGS)) { const L = p.landmarks[id]; assert.ok(L.ring >= win[0] && L.ring <= win[1], `${id} ring ${L.ring}`); (rings[id] = rings[id] || new Set()).add(L.ring); const I = islandAt(s, ...L.cell.split(',').map(Number)); assert.ok(I.landmarks.includes(id)); }
    const r1 = ringCells(1).map((c) => cellInfo(s, c.a, c.b)); assert.ok(r1.some((c) => c.biome !== 'home' && !rc.scarce.includes(c.biome)), 'first biome at ring 1');
    for (const b of BIOMES_V2) { let k = 0; for (; k <= 7; k++) if (ringCells(k).some((c) => cellInfo(s, c.a, c.b).biome === b)) break; assert.ok(k <= 7, 'biome ' + b); if (rc.scarce.includes(b)) assert.ok(k >= rc.inner, `scarce ${b} at ring ${k}`); }
    for (let k = 1; k <= 7; k++) for (const c of ringCells(k)) { const ci = cellInfo(s, c.a, c.b); if (ci.biome === 'river') assert.ok(k >= 2); if (ci.biome === 'crater') assert.ok(k >= 3); if (ci.biome !== 'home') assert.ok(ci.radius >= D.HOST_MIN_RADIUS || p.forced.firstBiome, 'a biome island is not a skerry'); }
  }
  for (const [id, set] of Object.entries(rings)) assert.ok(set.size >= 2 || D.LANDMARK_RINGS[id][0] === D.LANDMARK_RINGS[id][1], id + ' ring varies by seed');
});

test('whole-island biomes: every land hex of an island has the island biome; a biome island has exactly one site hex; home islands none', () => {
  let biomeIslands = 0;
  for (let i = 1; i <= 25; i++) {
    const s = seedOf(i), w = w2(s);
    for (const I of islandsOf(s, 4)) {
      let sites = 0;
      for (const h of I.hexes) { const x = hexOf(w, h.q, h.r); assert.equal(x.biome, I.biome); if (x.disc && x.disc.type === 'biome') { sites++; assert.equal(x.disc.biome, I.biome); assert.ok(x.passable); } }
      assert.equal(sites, I.biome === 'home' ? 0 : 1); if (I.biome !== 'home') biomeIslands++;
    }
  }
  assert.ok(biomeIslands > 60);
});

test('biome islands carry their own deposits (a share of the deposit rolls), home islands never', () => {
  const own = { bog: ['amber', 'bogoak'], karst: ['marble', 'fossil', 'fluorite'], desert: ['opal'], volcanic: ['chalcedony', 'obsidian'], fells: ['scheelite'] }; let hits = 0;
  for (let i = 1; i <= 40; i++) {
    const s = seedOf(i), w = w2(s);
    for (const I of islandsOf(s, 4)) for (const h of I.hexes) {
      const d = hexOf(w, h.q, h.r).disc; if (!d || d.type !== 'deposit') continue;
      for (const [b, mats] of Object.entries(own)) for (const m of mats) if (d.mat === MAT_INDEX[m]) { assert.equal(I.biome, b, `${m} on a ${I.biome} island`); hits++; }
    }
  }
  assert.ok(hits > 20);
});

test('hexOf after warm-up costs well under 2 microseconds on average (a map redraws every frame while panning)', () => {
  const st = newGame(4242, { mapVersion: 2 }), hs = within(0, 0, 40);
  for (const h of hs) hexOf(st, h.q, h.r);                                    // warm-up: builds the plan and the islands
  let n = 0, sink = 0; const t0 = process.hrtime.bigint();
  for (let k = 0; k < 100; k++) for (const h of hs) { sink += hexOf(st, h.q, h.r).passable ? 1 : 0; n++; }
  const us = Number(process.hrtime.bigint() - t0) / 1000 / n;
  assert.ok(us < 2, `${us.toFixed(3)} us per hexOf (${sink})`);
  const t1 = process.hrtime.bigint(); for (let k = 0; k < 100; k++) for (const h of hs) { passableOf(st, h.q, h.r); qualityOf(st, h.q, h.r); }
  assert.ok(Number(process.hrtime.bigint() - t1) / 1000 / (200 * hs.length) < 2);
  clearIslandCache(); const c0 = process.hrtime.bigint(); for (const h of hs) hexOf(st, h.q, h.r);   // the cold path (plan + islands) stays cheap too
  assert.ok(Number(process.hrtime.bigint() - c0) / 1e6 < 400, 'cold build of radius 40');
});

test('the hexes are shared and frozen (a caller cannot corrupt the cache); the island cache is an LRU of 64', () => {
  const x = hexOf(w2(3), 5, 5); assert.ok(Object.isFrozen(x)); assert.strictEqual(hexOf(w2(3), 5, 5), x);
  const I = islandAt(3, 0, 0), dep = I.hexes.map((h) => hexOf(w2(3), h.q, h.r)).find((h) => h.disc && h.disc.type === 'deposit'); assert.ok(Object.isFrozen(dep.disc));
  assert.strictEqual(islandAt(3, 1, 0), islandAt(3, 1, 0));
  for (let k = 1; k <= 6; k++) islandAt(3, ringCells(k)[0].a, ringCells(k)[0].b);
  for (let k = 0; k <= 5; k++) for (const c of ringCells(k)) islandAt(3, c.a, c.b);   // 91 islands: older ones are rebuilt, equal
  assert.deepEqual(JSON.stringify(islandAt(3, 0, 0).laituri), JSON.stringify(I.laituri));
  const sil = islandSilhouette(3, 1, 0); assert.ok(sil.size > 5 && sil.coast.length && typeof sil.sizeClass === 'string');
  assert.deepEqual(cellOf(3, 0, 0), { a: 0, b: 0 });
});

test('quality: deposits on deeper rings are better on average, the lifts hold, and a higher qualityShift gives better deposits', () => {
  const mean = (ring, seeds) => { let t = 0, n = 0; for (const s of seeds) { const w = w2(s); for (const c of ringCells(ring)) for (const h of islandAt(s, c.a, c.b).hexes) { const x = hexOf(w, h.q, h.r); if (x.disc && x.disc.type === 'deposit') { t += qualityOf(w, h.q, h.r); n++; } } } return t / n; };
  const seeds = Array.from({ length: 12 }, (_, i) => seedOf(i + 1));
  assert.ok(mean(0, seeds) < mean(1, seeds) && mean(1, seeds) < mean(2, seeds) && mean(2, seeds) < mean(3, seeds) && mean(3, seeds) < mean(5, seeds.slice(0, 4)));
  // the Eeppinen / Legendaarinen lifts are a safety net (the natural rolls fill those windows); the Harvinainen lift sits on the start island since K7 and fires on about 40 % of the seeds: every lift in the plan must hold
  for (let i = 1; i <= 500; i++) { const s = seedOf(i); for (const [k, tier] of worldPlan(s).lifts) { const q = Math.floor(k / 131072) - 65536, r = (k % 131072) - 65536; assert.ok(qualityOf(w2(s), q, r) >= tier); assert.equal(hexOf(w2(s), q, r).disc.type, 'deposit'); } }
  const lo = [], hi = [];
  for (let i = 1; i <= 160; i++) { const s = seedOf(i), rc = worldRecipe(s, 2); if (Math.abs(rc.qualityShift) < 0.5) continue; (rc.qualityShift < 0 ? lo : hi).push(mean(2, [s])); }
  assert.ok(lo.length > 5 && hi.length > 5 && hi.reduce((a, b) => a + b) / hi.length > lo.reduce((a, b) => a + b) / lo.length);
});

test('placement dv: minimum distances and mineral rarity follow dvP (a relic or a Rare mineral can sit on the start island, only seldom)', () => {
  let rare = 0, relic = 0, deposits = 0, islands = 0;
  for (let i = 1; i <= 300; i++) {
    const s = seedOf(i), w = w2(s); islands++; let r0 = false;
    for (const h of islandAt(s, 0, 0).hexes) { const d = hexOf(w, h.q, h.r).disc; if (!d) continue; if (d.type === 'relic') relic++; if (d.type === 'deposit') { deposits++; if (MATERIALS[d.mat].rarity === 'Rare') r0 = true; } }
    if (r0) rare++;
  }
  assert.ok(deposits / islands > 10 && deposits / islands < 25, 'deposits on the start island ' + deposits / islands);
  assert.ok(rare / islands > 0.15 && rare / islands < 0.35, 'start islands with a Rare-mineral deposit (plan: about one in four) ' + rare / islands);
  assert.ok(relic > 0);
});

// ---- every caller on a code-2 world ----
const nearestOf = (w, f, ring = 4) => { for (let k = 0; k <= ring; k++) for (const c of ringCells(k)) for (const h of islandAt(w.seed, c.a, c.b).hexes) if (f(hexOf(w, h.q, h.r).disc, h)) return h; return null; };
test('claim / travel / wanderer / quality / level flows run on a code-2 world (walking on the start island)', () => {
  const seed = 31337, st = newGame(seed, { mapVersion: 2 });
  assert.equal(st.map.version, 2);
  const wd = createWanderer(st); assert.ok(passableOf(st, wd.q, wd.r)); assert.equal(hexOf(st, wd.q, wd.r).disc, null); assert.equal(hexOf(st, wd.q, wd.r).island, '0,0'); assert.ok(dist(wd, { q: 0, r: 0 }) >= 3);
  st.wanderer = wd; assert.deepEqual(sanitizeWanderer(JSON.parse(JSON.stringify(wd)), st), wd);
  for (let m = 0; m < 12; m++) { const h = pickHex(st, wd, m); assert.equal(hexOf(st, h.q, h.r).island, '0,0'); assert.ok(passableOf(st, h.q, h.r)); }
  const I0 = islandAt(seed, 0, 0), dep = I0.hexes.find((h) => { const d = hexOf(st, h.q, h.r).disc; return d && d.type === 'deposit' && dist(h, { q: 0, r: 0 }) >= 3; });
  const p = path(st, { q: 0, r: 0 }, dep); assert.ok(p.length >= 3); for (const h of p) assert.ok(passableOf(st, h.q, h.r)); assert.deepEqual(pathOf(st, { q: 0, r: 0 }, dep), p);
  st.player.steps = 100; for (const h of p) { const ev = stepTo(st, h); assert.ok(Array.isArray(ev)); }
  assert.deepEqual(st.map.pos, { q: dep.q, r: dep.r }); assert.ok(st.map.explored.length > 19);
  const at = (h) => { st.map.pos = { q: h.q, r: h.r }; };
  const c = claim(st, dep.q, dep.r); assert.ok(c.ok); assert.equal(c.tier, qualityOf(st, dep.q, dep.r)); assert.equal(claimTier(st, c.claim), c.tier); assert.ok(isClaimed(st, dep.q, dep.r)); assert.equal(qualityAt(st, dep.q, dep.r), c.tier);
  const dr = nearestOf(st, (d) => d && d.type === 'drill'); at(dr); assert.ok(claimDrill(st, dr.q, dr.r).ok);
  const bs = nearestOf(st, (d) => d && d.type === 'biome'); at(bs); assert.ok(claimBiome(st, bs.q, bs.r).ok);
  const gp = nearestOf(st, (d) => d && d.type === 'special' && d.kind === 'pipe', 7); if (gp) { at(gp); assert.ok(claimSpecial(st, gp.q, gp.r).ok); }
  const am = nearestOf(st, (d) => d && d.type === 'ancientMap', 6); at(am); assert.ok(claimAncientMap(st, am.q, am.r).ok);
  const hc = nearestOf(st, (d) => d && d.type === 'cache'); at(hc); assert.ok(claimCache(st, hc.q, hc.r).ok);
  const ab = nearestOf(st, (d) => d && d.type === 'abandoned'); assert.equal(hasMine(st, ab.q, ab.r), true); assert.ok(levelInfo(st, ab.q, ab.r)); assert.equal(hasMine(st, dep.q, dep.r), false);
  pinNewMine(st, 123); assert.ok(st.mine.boosts);
  for (const type of ['workshop', 'mineralCache']) { const x = nearestOf(st, (d) => d && d.type === type); assert.ok(x, type + ' on an island'); at(x); assert.equal(claim(st, x.q, x.r).ok, false); assert.equal(claimDrill(st, x.q, x.r).ok, false); assert.equal(claimBiome(st, x.q, x.r).ok, false); }
  // sea is not walkable: stepping into it is refused and a path to the next island is empty without a bridge
  const st2 = newGame(55, { mapVersion: 2 }); st2.player.steps = 50; const sea = within(0, 0, 9).find((h) => hexOf(st2, h.q, h.r).terrain === 'sea' && dist(h, { q: 0, r: 0 }) === 7);
  const edge = I0.coast[0]; st2.map.pos = { q: edge.q, r: edge.r }; const sea1 = DIRS.map(([a, b]) => ({ q: edge.q + a, r: edge.r + b })).find((h) => hexOf(st2, h.q, h.r).terrain === 'sea');
  assert.equal(stepTo(st2, sea1), null); assert.deepEqual(path(st2, { q: 0, r: 0 }, bridgeSite(55, { a: 0, b: 0 }, { a: 1, b: 0 }).ends[1]), []); assert.ok(sea);
});

test('state.map.bridges: passableOf and pathOf honour a built bridge (the sea hexes of the site), stepTo walks it; nothing else changes', () => {
  const seed = 2024, st = newGame(seed, { mapVersion: 2 }), site = bridgeSite(seed, { a: 0, b: 0 }, { a: 1, b: 0 });
  const [e0, e1] = site.ends.map((e) => ({ q: e.q, r: e.r }));
  assert.ok(site.hexes.every((h) => !passableOf(st, h.q, h.r))); assert.deepEqual(pathOf(st, { q: 0, r: 0 }, e1), []);
  st.map.bridges = [site.key];
  assert.ok(site.hexes.every((h) => passableOf(st, h.q, h.r))); assert.equal(hexOf(st, site.hexes[0].q, site.hexes[0].r).terrain, 'sea');   // the hex itself stays sea (K5 draws the planks)
  const p = pathOf(st, { q: 0, r: 0 }, e1); assert.ok(p.length >= site.length + 1); assert.deepEqual(p[p.length - 1], e1); for (const h of p) assert.ok(passableOf(st, h.q, h.r));
  st.map.pos = e0; st.player.steps = 50; for (const h of p.slice(p.findIndex((x) => x.q === site.hexes[0].q && x.r === site.hexes[0].r))) assert.ok(Array.isArray(stepTo(st, h)));
  assert.deepEqual(st.map.pos, e1);
  const other = bridgeSite(seed, { a: 0, b: 0 }, { a: 0, b: 1 }); assert.ok(other.hexes.every((h) => !passableOf(st, h.q, h.r)));
  st.map.bridges = ['bogus', '0,0|2,0', '0,0|1,0|x']; assert.doesNotThrow(() => passableOf(st, 5, 5));
});

test('the debug map flag knows both island and continent test games', async () => {
  const store = {}; globalThis.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const { devMapCode, setDevMapCode, consumeDevMapCode } = await import('../js/shared/dev/debug.js');
  assert.equal(devMapCode(), 0); setDevMapCode(2); assert.equal(devMapCode(), 2); assert.equal(consumeDevMapCode(), 2); assert.equal(devMapCode(), 0);
  setDevMapCode(true); assert.equal(devMapCode(), 3); setDevMapCode(false); assert.equal(devMapCode(), 0); store['kaivos:devMap3'] = '1'; assert.equal(consumeDevMapCode(), 3); assert.equal(devMapCode(), 0);
  delete globalThis.sessionStorage;
});

// ---- the frozen fixture: never change in place (a changed generator is a new map code) ----
for (const s of FIX_SEEDS) {
  test('frozen fixture mapv2-islands-v1: seed ' + s, () => {
    clearIslandCache();
    const fx = FIXTURE[s], w = w2(s);
    assert.deepEqual(recipeSummary(s, 2), fx.recipe);
    const islands = [], hexes = [], bridges = [];
    for (let k = 0; k <= 3; k++) for (const c of ringCells(k)) {
      const I = islandAt(s, c.a, c.b);
      islands.push(`${I.key} r${I.ring} R${I.radius} n${I.size} ${I.sizeClass} ${I.biome} @${I.cq},${I.cr}${I.site ? ' site ' + I.site.q + ',' + I.site.r : ''}${I.landmarks.length ? ' [' + I.landmarks.join(',') + ']' : ''}`);
      for (const h of I.hexes) hexes.push(encodeHex(w, h.q, h.r));
      if (k <= 2) for (const [da, db] of [[1, 0], [0, 1], [-1, 1]]) { const st = bridgeSite(s, c, { a: c.a + da, b: c.b + db }); bridges.push(`${st.key} L${st.length} ${st.ends[0].q},${st.ends[0].r} ${st.ends[1].q},${st.ends[1].r}`); }
    }
    assert.deepEqual(islands, fx.islands); assert.deepEqual([...new Set(bridges)].sort(), fx.bridges); assert.equal(hexes.length, fx.hexes.length); assert.deepEqual(hexes.sort(), fx.hexes);
  });
}
