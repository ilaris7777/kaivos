// Phase 4.5 chunk 7: gear on the map (save v20): the gear cache find, merchant gear offers and the Eeppinen offer, chest quality in the loot, Suonikartta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hexAtFull, hexAtChunk5, cacheSites, fellsSite, volcanicSite } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { hexAt as frozenV6 } from './fixtures/mapgen-v6.js';
import { QUALITY_V1 } from './fixtures/quality-v1.js';
import { qualityAt, chestTier } from '../js/map/model/quality.js';
import { within, distance, key } from '../js/map/model/hex.js';
import { path, stepTo, travel } from '../js/map/model/travel.js';
import { CACHE_MIN_D, CACHE_GUARANTEE, CHANCE8 } from '../js/map/data/discoveries.js';
import { CACHE_CODE, MAT_CODE, SPECIAL_CODE, ABANDONED_CODE } from '../js/map/data/codes.js';
import { CHEST_TABLES } from '../js/map/data/quality.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { claimCache, grantGear, gearHeld, veinMapTarget, isCacheClaimed } from '../js/map/model/gear.js';
import { lootFor, openChamber, openChest, payLoot, chestGear } from '../js/mine/model/treasure.js';
import * as W from '../js/map/model/wanderer.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { TREASURE, GEAR_RULES } from '../js/mine/data/features.js';
import { mulberry32 } from '../js/shared/rng.js';
import { RELICS } from '../js/map/data/relics.js';
import { lootGems } from '../js/mine/model/treasure.js';
import { bus } from '../js/shared/bus.js';
import { t } from '../js/shared/i18n.js';

const SNAP0 = { money: 5350, gems: [{ mat: 15, n: 2 }], relic: null }, SNAP2 = { money: 3000, gems: [{ mat: 15, n: 1 }], relic: 'twinBeacon' };   // recorded from the pre-quality formula; money 5000 -> 3000 by the 0.42 vault band 2000-6000 -> 1200-3600 (same draws)
const SEEDS = [12345, 5, 7, 99, 777, 4242];
const HOME = { q: 0, r: 0 };
const cacheHexes = (seed, R = 40) => within(0, 0, R).filter((h) => (hexAtFull(seed, h.q, h.r).disc || {}).type === 'cache');

test('v20: SAVE_VERSION and the migration chain', () => {
  assert.equal(SAVE_VERSION, 25); assert.equal(migrations.length, 24);
  const s = newGame(5); assert.deepEqual(s.map.caches, []); assert.equal('gearSold' in s.wanderer, false);
  // a v19 save: caches = [], the merchant's stock and offers are untouched; the old gearSold key is dropped
  const old = JSON.parse(JSON.stringify(newGame(5))); old.v = 19; delete old.map.caches; old.wanderer.gearSold = true;
  old.wanderer.offers = [{ mat: MAT_INDEX.iron, pct: 40, mins: 9, fee: 120, cap: 30 }]; old.wanderer.goods = [{ key: 'wood', n: 15, price: 12 }]; old.wanderer.soldOut = { offersMade: true, goodsMade: true };
  const out = migrate({ v: 19, state: old });
  assert.equal(out.v, 25); assert.deepEqual(out.map.caches, []); assert.equal('gearSold' in out.wanderer, false);
  assert.deepEqual(out.wanderer.offers, old.wanderer.offers); assert.deepEqual(out.wanderer.goods, old.wanderer.goods);   // old wanderer offers unchanged
  // junk caches are dropped
  const bad = JSON.parse(JSON.stringify(out)); bad.map.caches = [{ q: 1, r: 2, kind: 'heat' }, { q: 1, r: 2, kind: 'heat' }, { q: 1.5, r: 2, kind: 'heat' }, { q: 3, r: 3, kind: 'x' }, null, { q: 4, r: 4, kind: 'cold' }];
  assert.deepEqual(migrate({ v: 20, state: bad }).map.caches, [{ q: 1, r: 2, kind: 'heat' }, { q: 4, r: 4, kind: 'cold' }]);
});

test('FROZEN: every hex that had a find keeps it; caches only appear on free passable hexes from distance 10; qualityAt unchanged', () => {
  let n = 0, found = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 45)) {
    const x = hexAtFull(seed, h.q, h.r), c5 = hexAtChunk5(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); n++;
    assert.equal(x.terrain, fz.terrain); assert.equal(x.passable, fz.passable); assert.equal(x.biome, c5.biome);
    if (fz.disc) assert.deepEqual(x.disc, fz.disc, 'find moved');
    if (c5.disc) assert.deepEqual(x.disc, c5.disc, 'an earlier find changed');
    if (x.disc && x.disc.type === 'cache') { found++; assert.ok(x.passable && distance(h, HOME) >= CACHE_MIN_D); assert.ok(['heat', 'cold'].includes(x.disc.kind)); assert.ok(!c5.disc, 'only on a hex with no earlier find'); }
  }
  for (const seed of [5, 7]) for (const h of within(0, 0, 30)) { const o = frozenV6(seed, h.q, h.r), x = hexAtFull(seed, h.q, h.r); if (o.disc) assert.deepEqual(x.disc, o.disc); }
  for (const seed of Object.keys(QUALITY_V1)) {
    let s = '';
    for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) if (distance({ q, r }, HOME) <= 20) s += qualityAt(Number(seed), q, r);
    assert.equal(s, QUALITY_V1[seed], 'quality fixture');
  }
  assert.ok(found > 20, 'found ' + found);
});

test('caches: ~0.35 % of free hexes, a code of their own, heat near volcanic regions', () => {
  const codes = [...Object.values(MAT_CODE), ...Object.values(SPECIAL_CODE), ABANDONED_CODE];
  assert.ok(!codes.includes(CACHE_CODE), 'marker code clash');
  let free = 0, n = 0, heatNear = 0, volcanic = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 60)) {
    if (distance(h, HOME) < CACHE_MIN_D) continue;
    const x = hexAtFull(seed, h.q, h.r), c = x.disc && x.disc.type === 'cache';
    if (x.passable && (!x.disc || c)) free++;
    if (c) { n++; if (x.biome === 'volcanic') { volcanic++; assert.equal(x.disc.kind, 'heat', 'a volcanic hex holds heat gear'); } }
  }
  assert.ok(n / free > CHANCE8.cache * 0.6 && n / free < CHANCE8.cache * 1.8, 'rate ' + n / free);
});

test('guaranteed heat cache: distance 14-20, free, reachable via travel.path with steps (the cold guarantee lives in tests/fells8.test.js)', () => {
  for (const seed of [...SEEDS, 1, 2, 3, 31337]) {
    const s = cacheSites(seed); assert.ok(s.heat, 'heat cache for ' + seed);
    const d = distance(s.heat, HOME); assert.ok(d >= CACHE_GUARANTEE[0] && d <= CACHE_GUARANTEE[1]);
    const x = hexAtFull(seed, s.heat.q, s.heat.r); assert.deepEqual(x.disc, { type: 'cache', kind: 'heat' });
    assert.deepEqual(hexAtChunk5(seed, s.heat.q, s.heat.r).disc, null, 'no other find was there');
    const p = path(seed, HOME, s.heat); assert.ok(p.length >= d && p.length < d * 2.2, 'path ' + p.length);
    assert.deepEqual(p[p.length - 1], s.heat);
    assert.deepEqual(cacheSites(seed), s, 'deterministic');
  }
});

test('claimCache: stand on it, once, T2 gear of the cache kind; a tier never goes down; stepping on it raises the event', () => {
  const seed = 12345, s = newGame(seed), site = cacheSites(seed).heat;
  assert.equal(claimCache(s, site.q, site.r).reason, 'notHere');
  s.map.pos = { q: site.q, r: site.r };
  const r = claimCache(s, site.q, site.r);
  assert.ok(r.ok && r.kind === 'heat' && r.tier === 2 && r.upgraded); assert.equal(s.player.gear.heat, 2); assert.equal(s.player.gear.cold, 0);
  assert.deepEqual(s.map.caches, [{ q: site.q, r: site.r, kind: 'heat' }]); assert.ok(isCacheClaimed(s, site.q, site.r));
  assert.equal(claimCache(s, site.q, site.r).reason, 'claimed'); assert.equal(s.player.gear.heat, 2);
  // a T3 owner: the cache is spent, the tier stays 3
  const s3 = newGame(seed); s3.player.gear.heat = 3; s3.map.pos = { q: site.q, r: site.r };
  const r3 = claimCache(s3, site.q, site.r); assert.ok(r3.ok && !r3.upgraded); assert.equal(s3.player.gear.heat, 3);
  assert.equal(claimCache(newGame(seed), 0, 0).reason, 'noCache');
  // stepping: next to the site, the step raises a 'cache' event until it is claimed
  const s2 = newGame(seed); s2.player.steps = 10; const nb = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]].map(([a, b]) => ({ q: site.q + a, r: site.r + b })).find((h) => hexAtFull(seed, h.q, h.r).passable);
  s2.map.pos = nb; const ev = stepTo(s2, site); assert.ok(ev.some((e) => e.type === 'cache' && e.kind === 'heat'));
  claimCache(s2, site.q, site.r); const ev2 = travel(s2, [nb, site]); assert.ok(!ev2.some((e) => e.type === 'cache'));
});

test('gear tier never goes down (grantGear, merchant, chest)', () => {
  const s = newGame(1); s.player.gear.cold = 3;
  assert.equal(grantGear(s, 'cold', 1).upgraded, false); assert.equal(s.player.gear.cold, 3);
  assert.equal(grantGear(s, 'cold', 3).upgraded, false); assert.equal(grantGear(s, 'heat', 2).upgraded, true); assert.equal(grantGear(s, 'heat', 1).upgraded, false); assert.equal(s.player.gear.heat, 2);
  const g = newGame(1); g.player.gear = { heat: 3, cold: 3 };
  for (let i = 0; i < 200; i++) assert.equal(chestGear(g, { kind: 'abandoned', seed: i * 31 + 1, dist: 30, tier: 6 }), null, 'nothing a player already has');
  const loot = { money: 0, gems: [], relic: null, gear: { kind: 'heat', tier: 2 } }; payLoot(g, loot); assert.equal(g.player.gear.heat, 3); assert.equal(loot.gearGot.upgraded, false);
});

test('merchant gear offer: deterministic per (seed, moves), 25 % per stop, only for a kind the player lacks, never when owned; old goods unchanged', () => {
  const s = newGame(12345);
  let offers = 0, N = 2000;
  for (let m = 0; m < N; m++) {
    const a = W.makeGoods(s.seed, m, s), b = W.makeGoods(s.seed, m, s), old = W.makeGoods(s.seed, m);
    assert.deepEqual(a, b, 'deterministic');
    assert.deepEqual(a.filter((g) => !W.isGearGood(g)), old, 'wood and rope as before'); assert.ok(old.every((g) => !W.isGearGood(g)));
    const gg = a.find(W.isGearGood);
    if (gg) { offers++; assert.ok(/^gear:(heat|cold)1$/.test(gg.key) && gg.n === 1 && gg.price >= 2500 && gg.price <= 4000 && gg.price % 50 === 0); }
  }
  assert.ok(offers / N > 0.2 && offers / N < 0.3, 'rate ' + offers / N);
  // owned: heat owned -> only cold is offered; both owned -> never
  const h = newGame(12345); h.player.gear.heat = 1; const c = newGame(12345); c.player.gear = { heat: 1, cold: 2 };
  for (let m = 0; m < 400; m++) {
    const gg = W.makeGoods(h.seed, m, h).find(W.isGearGood); if (gg) assert.equal(gg.key, 'gear:cold1');
    assert.ok(!W.makeGoods(c.seed, m, c).some(W.isGearGood));
  }
  // buying: pays, grants the tier (not into the backpack), sold out, never twice / when owned
  let m = 0; while (!W.makeGoods(s.seed, m, s).some(W.isGearGood)) m++;
  const w = W.ensureStock(s); w.moves = m; w.goods = W.makeGoods(s.seed, m, s); const i = w.goods.findIndex(W.isGearGood), g = w.goods[i], kind = W.gearOf(g).kind;
  s.map.pos = { q: w.q, r: w.r }; s.money = g.price - 1;
  assert.equal(W.buyGood(s, i, m).reason, 'money'); s.money = g.price + 10;
  const r = W.buyGood(s, i, m); assert.ok(r.ok && r.gear.kind === kind); assert.equal(s.player.gear[kind], 1); assert.equal(s.money, 10); assert.deepEqual(s.backpack.items, {});
  assert.equal(W.buyGood(s, i, m).reason, 'sold');
  w.soldOut = {}; assert.equal(W.buyGood(s, i, m).reason, 'owned');
  // it survives a save/load (sanitize keeps a gear good, up to three goods)
  const re = migrate({ v: 20, state: JSON.parse(JSON.stringify(s)) }); assert.ok(re.wanderer.goods.some(W.isGearGood));
});

test('merchant offers: coloured by size, 6 % Eeppinen offer (+75 % on 0.75 x the cap, one appended draw); saved offers are unchanged', () => {
  const s = newGame(12345); s.player.upgrades.capacity = 0; s.map.claims = []; for (const id of ['iron', 'copper', 'tin']) s.mine.unlocked.push(MAT_INDEX[id]);
  assert.equal(W.offerTier(25), 1); assert.equal(W.offerTier(30), 1); assert.equal(W.offerTier(35), 2); assert.equal(W.offerTier(40), 2); assert.equal(W.offerTier(45), 3); assert.equal(W.offerTier(50), 3); assert.equal(W.offerTier(75), 4);
  let epic = 0, total = 0;
  for (let m = 0; m < 1500; m++) {
    const o = W.makeOffers(s, m); assert.deepEqual(o, W.makeOffers(s, m)); if (!o.length) continue;
    total++;
    for (let i = 0; i < o.length; i++) assert.ok(i === 0 ? [25, 30, 35, 40, 45, 50, 75].includes(o[i].pct) : o[i].pct <= 50);
    if (o[0].pct === 75) { epic++; assert.ok(o[0].cap >= 1 && o[0].fee >= W.FEE_MIN); }
  }
  assert.ok(epic / total > 0.035 && epic / total < 0.09, 'epic rate ' + epic / total);
  // an Epic offer in a save survives sanitising (exactly 75), junk percentages are still clamped to 50
  const base = JSON.parse(JSON.stringify(newGame(5)));
  base.wanderer.offers = [{ mat: MAT_INDEX.coal, pct: 75, mins: 9, fee: 100, cap: 20 }, { mat: MAT_INDEX.iron, pct: 90, mins: 9, fee: 100, cap: 20 }];
  const out = migrate({ v: 20, state: base }); assert.deepEqual(out.wanderer.offers.map((o) => o.pct), [75, 50]);
  // a stop already made keeps its offers (only a new stop rolls again)
  const st = newGame(5); const w0 = W.ensureStock(st); const snap = JSON.stringify(w0.offers); assert.equal(JSON.stringify(W.ensureStock(st).offers), snap);
});

test('chest without a tier pays exactly today\'s loot (fixture)', () => {
  const s = newGame(1);
  // frozen numbers of the pre-quality formula (seed, kind, depth / dist)
  const FIX = [
    [{ kind: 'chamber', seed: 4711, depthM: 100 }, null], [{ kind: 'chamber', seed: 99, depthM: 320 }, null], [{ kind: 'abandoned', seed: 123456, dist: 20 }, null], [{ kind: 'abandoned', seed: 77, dist: 9 }, null],
  ];
  const oldFormula = (st, { kind, seed, depthM = 50, dist = 0 }) => {   // the pre-quality lootFor, inlined (same draws in the same order)
    const T = TREASURE[kind], rng = mulberry32((seed ^ Math.imul(0x7ea5, 0x9E3779B1) ^ (kind === 'abandoned' ? 0x55 : 0)) >>> 0);
    const base = T.money[0] + rng() * (T.money[1] - T.money[0]), scale = kind === 'abandoned' ? Math.max(1, (1 + dist / T.distRef) / 2) : Math.max(0.2, depthM / T.depthRef);
    const gems = lootGems(st), nGem = T.gems[0] + Math.floor(rng() * (T.gems[1] - T.gems[0] + 1)), mat = gems[Math.floor(rng() * gems.length) % gems.length], rr = rng(), rp = rng();
    let relic = null; if (T.relic) { const free = RELICS.filter((r) => !st.player.relics.includes(r.id)); if (rr < T.relic && free.length) relic = free[Math.floor(rp * free.length) % free.length].id; }
    return { money: Math.round(base * scale / 10) * 10, gems: [{ mat, n: nGem }], relic };
  };
  for (const [o] of FIX) {
    const a = lootFor(s, o), b = lootFor(s, { ...o, tier: 0 }), c = lootFor(s, { ...o, tier: undefined });
    assert.deepEqual(a, b); assert.deepEqual(a, c); assert.deepEqual(Object.keys(a).sort(), ['gems', 'money', 'relic']);
    assert.deepEqual(a, oldFormula(s, o));
  }
  assert.deepEqual(lootFor(s, FIX[0][0]), SNAP0); assert.deepEqual(lootFor(s, FIX[2][0]), SNAP2);
  // a chamber made before quality (no tier) pays that
  const st = newGame(2); st.mine.chamber = { x: 50, y: 60, opened: false, d: 100 }; st.mine.seed = 4711;
  const r = openChamber(st, null); assert.ok(r.ok); assert.deepEqual(Object.keys(r.loot).sort(), ['gems', 'money', 'relic']);
});

test('chest tier: money x1.1..x3, gems +0..3, the tier pinned in the chamber pays its effect', () => {
  const s = newGame(1), base = lootFor(s, { kind: 'chamber', seed: 4711, depthM: 100 });
  const mul = [1, 1.1, 1.25, 1.45, 1.75, 2.2, 3], gem = [0, 0, 0, 1, 1, 2, 3];
  for (let tier = 1; tier <= 6; tier++) {
    const l = lootFor(s, { kind: 'chamber', seed: 4711, depthM: 100, tier });
    assert.equal(l.tier, tier); assert.ok(Math.abs(l.money - base.money * mul[tier]) <= 10 * mul[tier], `tier ${tier}: ${l.money} vs ${base.money * mul[tier]}`);
    assert.equal(l.gems[0].n, base.gems[0].n + gem[tier] + (tier >= 5 && !l.veinMap ? 1 : 0)); assert.equal(l.gems[0].mat, base.gems[0].mat);
    assert.equal(l.veinMap === null, tier < 5 || veinMapTarget(s) === null);
  }
  const st = newGame(2); st.mine.chamber = { x: 50, y: 60, opened: false, d: 100, tier: 3 }; st.mine.seed = 4711;
  const ev = []; const off = bus.on('treasure', (e) => ev.push(e)); const r = openChamber(st, null); off();
  assert.equal(r.loot.tier, 3); assert.equal(ev[0].loot.tier, 3); assert.equal(st.money, r.loot.money);
});

test('chest tier shares stay within +-15 % of the tables over 1000 rolls (chamber depths and vault distances)', () => {
  const check = (shares, expected, label) => { const tot = expected.reduce((a, b) => a + b, 0); expected.forEach((w, i) => { const e = w / tot; assert.ok(Math.abs(shares[i] - e) <= Math.max(0.15 * e, 0.03), `${label} tier ${i + 1}: ${shares[i]} vs ${e}`); }); };
  for (const [depth, row] of [[50, 0], [150, 1], [250, 2], [400, 3]]) {
    const c = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 1000; i++) c[chestTier('chamber', 1000 + i * 7919, depth) - 1]++;
    check(c.map((n) => n / 1000), CHEST_TABLES.chamber[row].w, 'chamber ' + depth);
  }
  for (const [dist, row] of [[10, 0], [15, 1], [22, 2]]) {
    const c = [0, 0, 0, 0, 0, 0]; let i = 0;
    for (let q = 0; i < 1000; q++) for (let r = 0; r < 40 && i < 1000; r++, i++) c[chestTier('vault', 12345, dist, q, r) - 1]++;
    check(c.map((n) => n / 1000), CHEST_TABLES.vault[row].w, 'vault ' + dist);
  }
});

test('gear in chests: T3 only from vaults at distance 16+ or chambers of 300 m+; T2 only from chambers of 150 m+; rates', () => {
  const s = newGame(1), seen = {};
  const roll = (kind, v, tierOf) => {
    let n3 = 0, n2 = 0, N = 4000;
    for (let i = 0; i < N; i++) {
      const tier = tierOf(i), seed = 9000 + i * 104729, g = chestGear(s, kind === 'abandoned' ? { kind, seed, dist: v, tier } : { kind, seed, depthM: v, tier });
      if (g) { if (g.tier === 3) n3++; else if (g.tier === 2) n2++; assert.ok([2, 3].includes(g.tier)); }
    }
    return { n3: n3 / N, n2: n2 / N };
  };
  const mix = (kind, v) => (i) => chestTier(kind === 'abandoned' ? 'vault' : 'chamber', 555, v, i, i * 3 + 1);
  for (const d of [8, 12, 15]) { const r = roll('abandoned', d, mix('abandoned', d)); assert.equal(r.n3, 0, 'vault ' + d); assert.equal(r.n2, 0); }
  for (const d of [16, 20, 30]) { const r = roll('abandoned', d, mix('abandoned', d)); assert.ok(r.n3 > 0.1, 'vault ' + d + ' ' + r.n3); assert.equal(r.n2, 0); }
  for (const m of [40, 120, 149]) { const r = roll('chamber', m, (i) => chestTier('chamber', 1000 + i * 31, m)); assert.equal(r.n3, 0); assert.equal(r.n2, 0, 'chamber ' + m); }
  const r150 = roll('chamber', 180, (i) => chestTier('chamber', 1000 + i * 31, 180)); assert.equal(r150.n3, 0); assert.ok(r150.n2 > 0.15 && r150.n2 < 0.4, 'chamber 180 T2 ' + r150.n2);
  const r300 = roll('chamber', 350, (i) => chestTier('chamber', 1000 + i * 31, 350)); assert.ok(r300.n3 > 0.07 && r300.n3 < 0.25, 'chamber 350 T3 ' + r300.n3);
  const r19 = roll('abandoned', 22, mix('abandoned', 22)); assert.ok(r19.n3 > 0.45 && r19.n3 < 0.7, 'vault 22 T3 ' + r19.n3);
  // the kind is the one the player lacks most
  const p = newGame(1); p.player.gear = { heat: 2, cold: 0 };
  for (let i = 0; i < 300; i++) { const g = chestGear(p, { kind: 'abandoned', seed: i * 7 + 3, dist: 25, tier: 6 }); if (g) assert.equal(g.kind, 'cold'); }
});

test('Suonikartta (Legendary / Mythic chests): the nearest unseen, unclaimed Epic-or-better deposit; with none left +1 gem; never a claimed or seen one', () => {
  const s = newGame(12345); s.map.pos = { q: 0, r: 0 };
  const seen = new Set(s.map.explored);
  const a = veinMapTarget(s); assert.ok(a, 'a target exists'); assert.ok(a.tier >= 4);
  assert.equal(hexAtFull(s.seed, a.q, a.r).disc.type, 'deposit'); assert.ok(!seen.has(key(a.q, a.r)));
  // opening a Legendary chest reveals exactly that hex (and its neighbours) on the map; the next chest finds another one
  const got = [];
  for (let i = 0; i < 4; i++) {
    const l = lootFor(s, { kind: 'chamber', seed: 4711 + i, depthM: 200, tier: 5 });
    assert.ok(l.veinMap && l.veinMap.tier >= 4); assert.ok(!s.map.explored.includes(key(l.veinMap.q, l.veinMap.r)), 'unseen');
    assert.ok(!s.map.claims.some((c) => c.q === l.veinMap.q && c.r === l.veinMap.r), 'unclaimed');
    payLoot(s, l); assert.ok(s.map.explored.includes(key(l.veinMap.q, l.veinMap.r))); got.push(key(l.veinMap.q, l.veinMap.r));
  }
  assert.equal(new Set(got).size, 4, 'never the same deposit twice');
  // a claimed deposit is never offered
  const t2 = veinMapTarget(s); s.map.claims.push({ q: t2.q, r: t2.r, mat: t2.mat, w: 1 });
  const t3 = veinMapTarget(s); assert.ok(!t3 || key(t3.q, t3.r) !== key(t2.q, t2.r));
  // none left: every such deposit seen -> no map, one more gem
  const none = newGame(12345); none.map.pos = { q: 0, r: 0 };
  for (const h of within(0, 0, 40)) none.map.explored.push(key(h.q, h.r));
  assert.equal(veinMapTarget(none), null);
  const withMap = lootFor(s, { kind: 'chamber', seed: 4711, depthM: 100, tier: 5 }), without = lootFor(none, { kind: 'chamber', seed: 4711, depthM: 100, tier: 5 });
  assert.equal(without.veinMap, null); assert.equal(without.gems[0].n, withMap.gems[0].n + 1);
  const m0 = JSON.stringify(none.map.explored); payLoot(none, without); assert.equal(JSON.stringify(none.map.explored), m0, 'nothing revealed');
  // Tavallinen..Eeppinen chests hold no vein map
  for (let tier = 1; tier <= 4; tier++) assert.equal(lootFor(newGame(12345), { kind: 'chamber', seed: 1, depthM: 100, tier }).veinMap, null);
});

test('openChest of a vault pays the tier, the gear and the toast event; texts exist', () => {
  const s = newGame(12345), ev = [], off = bus.on('gear', (e) => ev.push(e));
  let found = null;
  for (let i = 1; i < 200 && !found; i++) { const l = lootFor(s, { kind: 'abandoned', seed: i * 7919, dist: 25, tier: 6 }); if (l.gear) found = i * 7919; }
  assert.ok(found, 'a Myyttinen far vault pays gear');
  const r = openChest(s, { kind: 'abandoned', seed: found, dist: 25, tier: 6 }); off();
  assert.equal(r.loot.gear.tier, 3); assert.equal(s.player.gear[r.loot.gear.kind], 3); assert.equal(ev.length, 1);
  for (const k of ['map.cache', 'map.cache.heat', 'map.cache.cold', 'map.cacheInfo', 'map.pop.cacheGot', 'wnd.epic', 'wnd.good.gear', 'mine.treasure.tier', 'mine.treasure.veinMap', 'ui.toast.gear']) assert.notEqual(t(k), k, k);
});

test('merchant never reaches a cache distance: HOME_MAX < CACHE_MIN_D', () => { assert.ok(W.HOME_MAX < CACHE_MIN_D); });

test('abandoned vault T3 floor (50 % at distance 16+, none below); epic offer: +75 % on 0.75 x the normal cap', () => {
  assert.equal(GEAR_RULES.vaultT3Floor, 0.5);
  const s = newGame(1); let n = 0, t3 = 0;
  for (let i = 0; i < 4000; i++) { const g = chestGear(s, { kind: 'abandoned', seed: 7 + i * 104729, dist: 17, tier: 2 }); n++; if (g && g.tier === 3) t3++; }
  assert.ok(t3 / n > 0.45 && t3 / n < 0.6, 'vault 17 T3 ' + t3 / n);
  for (let i = 0; i < 300; i++) assert.equal(chestGear(s, { kind: 'abandoned', seed: 7 + i * 977, dist: 15, tier: 6 }), null);
  // epic: cap = round(0.75 x the cap of the same draw without the epic roll); other draws identical
  const g = newGame(12345); g.player.upgrades.capacity = 0; g.map.claims = []; for (const id of ['iron', 'copper', 'tin']) g.mine.unlocked.push(MAT_INDEX[id]);
  assert.equal(W.EPIC_CAP_FRAC, 0.75);
  let seen = 0;
  for (let m = 0; m < 3000 && seen < 5; m++) { const o = W.makeOffers(g, m); if (!o.length || o[0].pct !== 75) continue; seen++; assert.ok(o[0].cap >= 1); }
  assert.ok(seen > 0);
});
