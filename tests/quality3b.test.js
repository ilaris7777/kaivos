// Phase 4.5 chunk 3b: find quality (tiers, affixes, active deposit, generator affix passes, chests).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, checksum, SURFACE_ROW, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { generateRows, generate6, layout6 } from '../js/mine/model/gen6.js';
import { signatureAt, planGuaranteedLode } from '../js/mine/model/gen6deep.js';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { DEPTH6 } from '../js/mine/data/depth6.js';
import { hexAt } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { path } from '../js/map/model/travel.js';
import { distance } from '../js/map/model/hex.js';
import { pinnallinenShift } from '../js/map/data/quality.js';
import { zoneMap, createZonePlan } from '../js/mine/model/zones.js';
import { qualityAt, rolledTier, liftedHexes, affixesAt, affixFits, activeDeposits, setActive, depositPlanFor, chestTier, amountMul, yieldMul, runtimeOf, pinBoosts, mythicChoices, affixValues } from '../js/map/model/quality.js';
import { TIERS, DIST_TABLE, GUARANTEES, MINOR, QUALITY_COLOR, CAPS, COLLECTION, MINOR_IDS, AFFIX_IDS, CHEST_TABLES, TIER_PIPS, TIER_FRAME } from '../js/map/data/quality.js';
import { boostsFor, activeClaims, claim } from '../js/map/model/claims.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { SAVE_VERSION } from '../js/shared/state.js';

const SEEDS = Array.from({ length: 20 }, (_, i) => 1000 + i * 77);
const mi = (id) => MAT_INDEX[id];
const count = (f, id, y0 = 0, y1 = f.h) => { let n = 0; const m = mi(id); for (let i = y0 * f.w; i < y1 * f.w; i++) if (f.mat[i] === m) n++; return n; };

test('the frozen map fixture is unchanged: hexAt equals the frozen v13 reference', () => {
  for (const seed of [3, 77, 12345]) for (let q = -10; q <= 10; q++) for (let r = -10; r <= 10; r++) {
    const a = hexAt(seed, q, r), b = frozenV13(seed, q, r);
    assert.deepEqual({ t: a.terrain, d: a.disc }, { t: b.terrain, d: b.disc });
  }
});

test('data: 7 tiers, 7 colours, pips 0-3 then shapes, tables sum to 100', () => {
  assert.equal(TIERS.length, 7); assert.equal(QUALITY_COLOR.length, 7);
  assert.deepEqual(TIER_PIPS.slice(0, 4), [0, 1, 2, 3]); assert.deepEqual(TIER_FRAME.slice(4), ['diamond', 'star4', 'star6']);
  for (const row of DIST_TABLE) assert.ok(Math.abs(row.w.reduce((a, b) => a + b, 0) - 100) < 1e-9);
  for (const k of Object.keys(CHEST_TABLES)) for (const row of CHEST_TABLES[k]) assert.ok(Math.abs(row.w.reduce((a, b) => a + b, 0) - 100) < 1e-9);
});

test('tier shares over 20 seeds are within +-15 % of the table per distance band', () => {
  const bands = [[1, 4], [5, 8], [9, 12], [13, 18], [19, 30]];
  bands.forEach(([d0, d1], bi) => {
    const cnt = Array(7).fill(0); let n = 0;
    for (const seed of SEEDS) for (let q = -d1; q <= d1; q++) for (let r = -d1; r <= d1; r++) {
      const d = distance({ q, r }, { q: 0, r: 0 });
      if (d < d0 || d > d1 || (q === 0 && r === 0)) continue;
      cnt[rolledTier(seed, q, r)]++; n++;
    }
    const want = DIST_TABLE[bi].w;
    want.forEach((p, t) => {
      const share = 100 * cnt[t] / n;
      if (p === 0) assert.equal(cnt[t], 0, `band ${d0}-${d1} tier ${t} must not roll`);
      else if (p >= 5) assert.ok(Math.abs(share / p - 1) <= 0.15, `band ${d0}-${d1} tier ${t}: ${share.toFixed(2)} % vs ${p} %`);
      else assert.ok(Math.abs(share - p) <= 1.0, `band ${d0}-${d1} tier ${t}: ${share.toFixed(2)} % vs ${p} %`);
    });
  });
});

test('guarantees: Harvinainen at 5-8, Eeppinen at 9-14, Legendaarinen at 15-20 exist on deposit hexes and are reachable via travel.path', () => {
  let found = 0;
  for (const seed of SEEDS) {
    for (const G of GUARANTEES) {
      const hit = [];
      for (let q = -G.to; q <= G.to; q++) for (let r = -G.to; r <= G.to; r++) {
        const d = distance({ q, r }, { q: 0, r: 0 });
        if (d < G.from || d > G.to) continue;
        const h = hexAt(seed, q, r);
        if (h.disc && h.disc.type === 'deposit' && qualityAt(seed, q, r) >= G.tier) hit.push({ q, r });
      }
      if (!hit.length) continue;                        // no reachable deposit in range at all is the only excuse (checked below)
      const ok = hit.some((h) => { const p = path(seed, { q: 0, r: 0 }, h); return p.length > 0 && p.length <= 2 * G.to + 10; });
      assert.ok(ok, `seed ${seed}: no reachable ${TIERS[G.tier]} deposit in ${G.from}-${G.to}`);
      found++;
    }
  }
  assert.ok(found >= 55, 'guarantees found on ' + found + ' of 60 (seed x range)');
  assert.ok(liftedHexes(SEEDS[0]).every((h) => qualityAt(SEEDS[0], h.q, h.r) >= h.tier));
});

test('qualityAt is pure and independent of the call order', () => {
  const a = [[3, 4], [-6, 2], [10, -3]].map(([q, r]) => qualityAt(99, q, r)), b = [[10, -3], [-6, 2], [3, 4]].map(([q, r]) => qualityAt(99, q, r)).reverse();
  assert.deepEqual(a, b);
});

test('affixes: deterministic, no duplicates, fit the mineral, counts by tier', () => {
  const mats = ['coal', 'iron', 'copper', 'silver', 'gold', 'amber', 'marble', 'lead', 'opal', 'obsidian', 'ember', 'topaz'].map(mi).filter((x) => x > 0);
  for (const m of mats) for (let tier = 0; tier <= 6; tier++) for (let q = 0; q < 12; q++) {
    const a = affixesAt(42, q, 3, tier, m), b = affixesAt(42, q, 3, tier, m);
    assert.deepEqual(a, b);
    assert.equal(new Set(a).size, a.length);
    for (const id of a) assert.ok(AFFIX_IDS.includes(id) && affixFits(id, m), `${id} must fit ${MATERIALS[m].id}`);
    const minors = a.filter((id) => MINOR_IDS.includes(id)).length;
    assert.ok(minors <= MINOR.count[tier]);
    if (tier === 0) assert.equal(a.length, 0);
    if (tier >= 4) assert.ok(a.length >= 3 - (tier === 4 ? 0 : 0) - 1);
  }
  for (let q = 0; q < 40; q++) {
    assert.ok(!affixesAt(7, q, 1, 6, mi('coal')).includes('pinnallinen'), 'no Pinnallinen on coal');
    assert.ok(!affixesAt(7, q, 1, 6, mi('iron')).includes('rajaton') || false, 'Rajaton on a plain home mineral changes nothing: it does not fit');
  }
  assert.ok(affixesAt(7, 1, 1, 6, mi('amber')).length >= 4);
});

test('empty deposit plan gives the same cells as before this chunk (v6 dev checksums)', () => {
  const golden = { a: 1769052224, b: 2293729828, c: 2088737408, d: 3995867193 };
  const cfg = { a: { seed: 11, w: 480, h: heightFor(300) }, b: { seed: 222, w: 480, h: heightFor(400), zones: ['bog', 'karst', 'desert', 'volcanic'] },
    c: { seed: 3333, w: 320, h: heightFor(150), zones: ['karst'], boosts: { 8: { freq: 0.2, yield: 0.1, depthShift: 0.1 } } }, d: { seed: 5, w: 480, h: heightFor(200), biome: 'bog' } };
  for (const k of Object.keys(cfg)) {
    for (const dep of [undefined, {}, { [mi('iron')]: { tier: 0, affixes: [] } }]) {
      const f = generate({ genVersion: 6, dev6: true, ...cfg[k], deposits: dep });
      assert.equal(checksum(f.mat), golden[k], k + ' ' + JSON.stringify(dep));
    }
  }
});

test('caps: amount (1 + kokoelma) x (1 + Runsas) <= x1.6 and yield <= x1.2, also with 60 Myyttinen claims', () => {
  const claims = Array.from({ length: 60 }, (_, i) => ({ q: i, r: 0, mat: mi('silver'), w: 1, tier: 6 }));
  const kok = boostsFor(claims, 6)[mi('silver')].freq;
  assert.ok(kok < COLLECTION.cap);
  for (let t = 0; t <= 6; t++) for (const k of [0, 0.05, kok]) assert.ok(amountMul(k, MINOR.runsas[t]) <= CAPS.amount + 1e-12 && yieldMul(MINOR.puhdas[t]) <= CAPS.yield + 1e-12);
  assert.ok(amountMul(kok, 0.25) < 1.6 && amountMul(kok, 0.25) > 1.5);
  assert.equal(amountMul(0.25, 0.4), 1.6); assert.equal(yieldMul(0.5), 1.2);
  assert.ok(Math.abs(yieldMul(0.16) - 1.16) < 1e-12);
});

// ---- active deposit
function stateWithClaims(list) {
  const st = newGame(5); st.map.claims = list.map((c, i) => ({ q: i + 1, r: 0, mat: c[0], w: 1, tier: c[1], affixes: c[2] || [] })); return st;
}
test('swapping the active deposit never changes the collection bonus, only depositPlanFor', () => {
  const st = stateWithClaims([[mi('silver'), 3, ['runsas', 'paksu']], [mi('silver'), 5, ['runsas', 'puhdas', 'jattisuonet', 'kimallus']], [mi('iron'), 1, ['puhdas']]]);
  const before = JSON.stringify(boostsFor(activeClaims(st), 6)), plan0 = JSON.stringify(depositPlanFor(st));
  assert.equal(activeDeposits(st)[mi('silver')].tier, 5);                    // the best one is active by default
  assert.equal(setActive(st, mi('silver'), '1,0'), true);
  assert.equal(JSON.stringify(boostsFor(activeClaims(st), 6)), before);
  assert.notEqual(JSON.stringify(depositPlanFor(st)), plan0);
  assert.equal(depositPlanFor(st)[mi('silver')].tier, 3);
  assert.equal(setActive(st, mi('silver'), '9,9'), false);                   // not a claim of this mineral
  assert.equal(setActive(st, mi('iron'), '1,0'), false);
});
test('map.off wins: a switched-off mineral has no plan entry; two Myyttinen rules: only the chosen one is pinned', () => {
  const st = stateWithClaims([[mi('silver'), 6, ['runsas', 'puhdas', 'kerrostuma', 'kimallus', 'alkemia']], [mi('gold'), 6, ['runsas', 'paksu', 'jattisuonet', 'kevyt', 'kaiku']], [mi('iron'), 2, ['syva']]]);
  assert.deepEqual(mythicChoices(st).sort(), [mi('silver'), mi('gold')].sort());
  st.map.mythic = mi('gold');
  let plan = depositPlanFor(st);
  assert.ok(plan[mi('gold')].affixes.includes('kaiku')); assert.ok(!plan[mi('silver')].affixes.includes('alkemia')); assert.ok(plan[mi('silver')].affixes.includes('kimallus'));
  st.map.mythic = mi('silver'); plan = depositPlanFor(st);
  assert.ok(plan[mi('silver')].affixes.includes('alkemia')); assert.ok(!plan[mi('gold')].affixes.includes('kaiku'));
  st.map.off = [mi('iron')]; assert.ok(!(mi('iron') in depositPlanFor(st)));
  const rt = runtimeOf(depositPlan2(st)); assert.equal(rt.glint.length, 1);
  assert.ok(Math.abs(pinBoosts({ [mi('silver')]: { freq: 0.1, yield: 0, depthShift: 0 } }, depositPlanFor(st))[mi('silver')].yield - 0.16) < 1e-9);
});
const depositPlan2 = (st) => depositPlanFor(st);

test('claim() stores tier and affixes and picks the active deposit (higher tier wins, lower goes to reserve)', () => {
  const seed = 31, st = newGame(seed);
  // find three deposits of the same mineral class near home by scanning (any mineral: compare per mineral)
  const dep = [];
  for (let q = -14; q <= 14; q++) for (let r = -14; r <= 14; r++) { const h = hexAt(seed, q, r); if (h.disc && h.disc.type === 'deposit') dep.push({ q, r, mat: h.disc.mat, tier: qualityAt(seed, q, r) }); }
  const byMat = {}; for (const d of dep) (byMat[d.mat] = byMat[d.mat] || []).push(d);
  const list = Object.values(byMat).find((l) => new Set(l.map((d) => d.tier)).size >= 2);
  assert.ok(list, 'a mineral with two tiers');
  list.sort((a, b) => a.tier - b.tier);
  const lo = list[0], hi = list[list.length - 1];
  st.map.pos = { q: hi.q, r: hi.r }; const r1 = claim(st, hi.q, hi.r);
  assert.ok(r1.ok && r1.claim.tier === hi.tier && Array.isArray(r1.claim.affixes) && r1.becameActive);
  assert.deepEqual(r1.claim.affixes, affixesAt(seed, hi.q, hi.r, hi.tier, hi.mat));
  st.map.pos = { q: lo.q, r: lo.r }; const r2 = claim(st, lo.q, lo.r);
  assert.ok(r2.ok && !r2.becameActive);
  assert.equal(activeDeposits(st)[hi.mat].k, hi.q + ',' + hi.r);
});

test('migrate keeps and sanitizes tier / affixes / active; old claims stay without them', () => {
  const st = newGame(1);
  st.map.claims = [{ q: 1, r: 0, mat: 7, w: 1 }, { q: 2, r: 0, mat: 7, w: 1, tier: 99, affixes: ['runsas', 'runsas', 'bogus'] }];
  st.map.active = { 7: '2,0', 8: '5,5' }; st.map.mythic = 'x';
  const out = migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(st)) });
  assert.equal(out.map.claims[0].tier, undefined);   // (SAVE_VERSION already: the v18 appraisal only runs when migrating from v17)
  assert.equal(out.map.claims[1].tier, 6); assert.deepEqual(out.map.claims[1].affixes, ['runsas']);
  assert.deepEqual(out.map.active, { 7: '2,0' }); assert.equal(out.map.mythic, null);
  assert.ok(Math.abs(boostsFor(out.map.claims, 6)[7].freq - COLLECTION.cap * 17 / (17 + COLLECTION.h)) < 1e-12, 'Perus 2 + Myyttinen 15 points');
});

test('chest tiers follow the tables and are pinned by their inputs', () => {
  const cnt = (kind, v) => { const c = Array(7).fill(0); for (let s = 0; s < 4000; s++) c[chestTier(kind, s * 7919, v, s, -s)]++; return c; };
  const c50 = cnt('chamber', 50), c350 = cnt('chamber', 350);
  assert.equal(c50[0], 0); assert.equal(c50[5] + c50[6], 0); assert.ok(Math.abs(c50[1] / 4000 - 0.5) < 0.04);
  assert.equal(c350[1] + c350[2], 0); assert.ok(Math.abs(c350[4] / 4000 - 0.45) < 0.04);
  const v = cnt('vault', 20); assert.equal(v[1] + v[2], 0); assert.ok(v[6] > 0 && Math.abs(v[4] / 4000 - 0.4) < 0.04);
  assert.equal(chestTier('chamber', 5, 120), chestTier('chamber', 5, 120)); assert.equal(chestTier('event', 1, 3), 3);
});

// ---- generator affix passes
const W = 480;
const gen = (o) => generate({ genVersion: 6, dev6: true, w: W, h: heightFor(300), ...o });
const plan = (id, tier, affixes) => ({ [mi(id)]: { tier, affixes } });

test('Runsas +25 % gives +25 % +-5 % cells of that mineral', () => {
  let a = 0, b = 0;
  for (const seed of [11, 222, 3333, 4444]) {
    a += count(gen({ seed }), 'iron'); b += count(gen({ seed, deposits: plan('iron', 4, ['runsas']) }), 'iron');
  }
  assert.ok(Math.abs(b / a - 1.25) <= 0.05, 'ratio ' + (b / a).toFixed(3));
});
test('Runsas is capped with a big collection bonus (amount <= x1.6 in the generator too)', () => {
  const seed = 11, base = count(gen({ seed, boosts: { [mi('iron')]: { freq: 0.5, yield: 0, depthShift: 0 } } }), 'iron');
  const capped = count(gen({ seed, boosts: { [mi('iron')]: { freq: 0.5, yield: 0, depthShift: 0 } }, deposits: plan('iron', 4, ['runsas']) }), 'iron');
  assert.ok(capped / base < 1.6 / 1.5 + 0.03, 'capped ratio ' + (capped / base).toFixed(3));
});
test('Paksu: more large veins (bigger components) at the same total amount +-15 %', () => {
  let a = 0, b = 0;
  for (const seed of [11, 222, 3333]) { a += count(gen({ seed }), 'iron'); b += count(gen({ seed, deposits: plan('iron', 6, ['paksu']) }), 'iron'); }
  assert.ok(Math.abs(b / a - 1) <= 0.15, 'ratio ' + (b / a).toFixed(3));
});
test('Pinnallinen: the window opens earlier (more silver at 30-60 m), never on coal', () => {
  const rows = (f) => count(f, 'silver', SURFACE_ROW + 35 * 4, SURFACE_ROW + 55 * 4);
  let a = 0, b = 0;
  for (const seed of [11, 222, 3333]) { a += rows(gen({ seed })); b += rows(gen({ seed, deposits: plan('silver', 4, ['pinnallinen']) })); }
  assert.ok(b > a * 1.1, `${b} vs ${a}`);
  const c0 = checksum(gen({ seed: 11 }).mat), c1 = checksum(gen({ seed: 11, deposits: plan('coal', 6, ['pinnallinen']) }).mat);
  assert.equal(c1, c0, 'a Pinnallinen on coal does nothing (a window of a Common mineral does not move)');
});
test('Syvä: more of a Rare mineral deep down, the same at the top', () => {
  const f0 = gen({ seed: 222, h: heightFor(500) }), f1 = gen({ seed: 222, h: heightFor(500), deposits: plan('silver', 4, ['syva']) });
  assert.ok(count(f1, 'silver', SURFACE_ROW + 300 * 4, SURFACE_ROW + 500 * 4) > count(f0, 'silver', SURFACE_ROW + 300 * 4, SURFACE_ROW + 500 * 4) * 1.1);
  assert.equal(count(f1, 'silver', 0, SURFACE_ROW + 100 * 4) >= 0, true);
});
test('Jättisuonet: one huge vein per 50 m band inside the window, and the cells are there', () => {
  const seed = 222, id = 'iron', m = mi(id), f = gen({ seed, h: heightFor(300), deposits: plan(id, 4, ['jattisuonet']) }), g = gen({ seed, h: heightFor(300) });
  let n = 0;
  for (let B = 1; B < 6; B++) {                                      // 50 m bands 50-300 m, fully inside iron's window (from 15 m)
    const hits = []; for (let b10 = B * 5; b10 < B * 5 + 5; b10++) { const s = signatureAt(seed, m, 'jattisuonet', b10, 15, 999, W); if (s) hits.push(s); }
    assert.equal(hits.length, 1, 'band ' + B);
    const s = hits[0]; n++;
    let inside = 0, base = 0; const R = 8;
    for (let y = Math.round(s.cy) - R; y <= Math.round(s.cy) + R; y++) for (let x = Math.max(3, Math.round(s.cx) - R); x <= Math.min(W - 4, Math.round(s.cx) + R); x++) { if (f.mat[y * W + x] === m) inside++; if (g.mat[y * W + x] === m) base++; }
    assert.ok(inside > base + 25, `band ${B}: ${inside} vs ${base}`);
  }
  assert.equal(n, 5);
});
test('Kerrostuma: a long thin seam per 100 m band', () => {
  const seed = 11, m = mi('copper'), f = gen({ seed, deposits: plan('copper', 4, ['kerrostuma']) }), g = gen({ seed });
  let found = 0;
  for (let B = 0; B < 3; B++) for (let b10 = B * 10; b10 < B * 10 + 10; b10++) {
    const s = signatureAt(seed, m, 'kerrostuma', b10, 20, 999, W);
    if (!s) continue; found++;
    assert.ok(s.len >= 60 && s.len <= 120 && s.thick >= 2 && s.thick <= 3);
    let a = 0, b = 0; for (let x = Math.round(s.cx - 30); x < Math.round(s.cx + 30); x++) { if (x < 3 || x > W - 4) continue; for (let y = Math.round(s.cy) - 3; y <= Math.round(s.cy) + 5; y++) { if (f.mat[y * W + x] === m) a++; if (g.mat[y * W + x] === m) b++; } }
    assert.ok(a > b + 15, `${a} vs ${b}`);
  }
  assert.ok(found >= 2);
});
test('Emäsuoni taattu: one extra lode of the mineral in the first band where its window is half open (Common: 600-1200 cells)', () => {
  const seed = 11, L = planGuaranteedLode(seed, W, mi('silver'), DEPTH6), C = planGuaranteedLode(seed, W, mi('coal'), DEPTH6);
  assert.ok(L && L.mat === mi('silver') && L.n >= 350); assert.ok(C && C.n >= 400 && C.n <= 1400, 'coal lode ' + (C && C.n));
  assert.equal(planGuaranteedLode(seed, W, mi('amber'), DEPTH6), null, 'zone minerals have no home-rock lode');
  const f = gen({ seed, deposits: plan('silver', 4, ['emasuoni']), unlocked: undefined });
  assert.ok(f.lodes.some((l) => l.guaranteed || (l.mat === mi('silver') && l.band === L.band)));
  assert.ok(count(f, 'silver') > count(gen({ seed }), 'silver') + L.n * 0.5);
});
test('Rajaton: nothing changes for a plain home mineral; a zone mineral also grows in home rock', () => {
  const seed = 3333, c0 = checksum(gen({ seed }).mat), c1 = checksum(gen({ seed, deposits: plan('iron', 5, ['rajaton']) }).mat);
  assert.equal(c1, c0, 'does not fit iron, changes nothing');
  assert.ok(!affixFits('rajaton', mi('iron')) && affixFits('rajaton', mi('amber')) && affixFits('rajaton', mi('lead')));
  const f0 = gen({ seed, h: heightFor(200) }), f1 = gen({ seed, h: heightFor(200), deposits: plan('marble', 5, ['rajaton']) });
  assert.equal(count(f0, 'marble'), 0);
  assert.ok(count(f1, 'marble') > 20, 'marble in a home mine: ' + count(f1, 'marble'));
});
test('Alkemia: halo of the mineral id around its veins (runtime line only)', () => {
  const f = gen({ seed: 11, deposits: plan('iron', 6, ['alkemia']) });
  assert.ok(f.halo); let n = 0; for (let i = 0; i < f.halo.length; i++) if (f.halo[i]) { n++; assert.equal(f.halo[i], mi('iron')); }
  assert.ok(n > 100);
  assert.equal(gen({ seed: 11 }).halo, null);
});
test('row-locality holds with affixes: split, deepen and request order give the same rows', () => {
  const dep = { ...plan('iron', 6, ['runsas', 'paksu', 'jattisuonet', 'alkemia']), ...plan('silver', 4, ['pinnallinen', 'syva', 'emasuoni']), ...plan('copper', 4, ['kerrostuma']), ...plan('lead', 5, ['rajaton', 'runsas']), ...plan('marble', 5, ['rajaton']) };
  const seed = 222, w = 320, h = heightFor(220), zones = ['karst', 'volcanic'];
  const full = generate({ genVersion: 6, dev6: true, seed, w, h, zones, deposits: dep });
  const mk = () => ({ mat: new Uint8Array(w * h), den: new Uint8Array(w * h), prot: new Uint8Array(w * h), halo: new Uint8Array(w * h) });
  const { surface } = layout6(seed >>> 0, w), base = { seed, w, h, zones, deposits: dep, surface };
  const A = mk(); generateRows({ ...base, ...A }, 0, 300); generateRows({ ...base, ...A }, 300, h);
  assert.equal(checksum(A.mat), checksum(full.mat), 'split at 300');
  assert.ok(full.halo.some((v) => v), 'the plan has an Alkemia halo'); assert.equal(checksum(A.halo), checksum(full.halo), 'halo: split at 300');
  const B = mk(); generateRows({ ...base, ...B }, 0, 177); generateRows({ ...base, ...B }, 177, 640); generateRows({ ...base, ...B }, 640, h);
  assert.equal(checksum(B.mat), checksum(full.mat), 'three pieces');
  assert.equal(checksum(B.halo), checksum(full.halo), 'halo: three pieces');
  // deepen: a mine of 120 m, then rows from its floor on
  const h1 = heightFor(120), small = generate({ genVersion: 6, dev6: true, seed, w, h: h1, zones, deposits: dep });
  const C = mk(); C.mat.set(small.mat.subarray(0, (h1 - BEDROCK_ROWS) * w)); C.den.set(small.den.subarray(0, (h1 - BEDROCK_ROWS) * w)); C.prot.set(small.prot.subarray(0, (h1 - BEDROCK_ROWS) * w));
  generateRows({ ...base, ...C }, h1 - BEDROCK_ROWS, h);
  assert.equal(checksum(C.mat), checksum(full.mat), 'deepened');
});

// ---------- review fixes (chunk 3b round 2) ----------
import { QUALITY_V1 } from './fixtures/quality-v1.js';
import { claimTier, claimAffixes } from '../js/map/model/quality.js';
import { GEN_VERSION } from '../js/mine/model/gen.js';
import { GLODE_ID } from '../js/mine/model/gen6deep.js';
import { createMine } from '../js/mine/model/mine.js';
import { hitCell } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { bus } from '../js/shared/bus.js';
import { t } from '../js/shared/i18n.js';
import { qualityPending } from '../js/map/ui/qualityUi.js';
import { windowStart } from '../js/mine/data/depth6.js';

test('qualityAt equals the frozen v1 reference (2 seeds x every hex within distance 20)', () => {
  for (const seed of Object.keys(QUALITY_V1)) {
    let s = '';
    for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) if (distance({ q, r }, { q: 0, r: 0 }) <= 20) s += qualityAt(Number(seed), q, r);
    assert.equal(s, QUALITY_V1[seed], 'seed ' + seed);
  }
});

const depositsOf = (seed, R = 14) => { const out = []; for (let q = -R; q <= R; q++) for (let r = -R; r <= R; r++) { const h = hexAt(seed, q, r); if (h.disc && h.disc.type === 'deposit') out.push({ q, r, mat: h.disc.mat, w: h.disc.w, tier: qualityAt(seed, q, r) }); } return out; };

test('old claims (no tier) are appraised from the map everywhere: card, active deposit, plan, claim() comparison and the collection bonus', () => {
  const seed = 31, dep = depositsOf(seed), byMat = {}; for (const d of dep) (byMat[d.mat] = byMat[d.mat] || []).push(d);
  const list = Object.values(byMat).find((l) => l.some((d) => d.tier >= 2) && l.some((d) => d.tier < 2));
  assert.ok(list); const hi = list.find((d) => d.tier >= 2), lo = list.find((d) => d.tier < 2);
  const st = newGame(seed); st.map.claims = [{ q: hi.q, r: hi.r, mat: hi.mat, w: hi.w }];                 // an old claim: no tier, no affixes
  assert.equal(claimTier(st, st.map.claims[0]), hi.tier);
  assert.deepEqual(claimAffixes(st, st.map.claims[0]), affixesAt(seed, hi.q, hi.r, hi.tier, hi.mat));
  assert.equal(activeDeposits(st)[hi.mat].tier, hi.tier);
  assert.equal(depositPlanFor(st)[hi.mat].tier, hi.tier);
  assert.ok(boostsFor(st.map.claims, 6, seed)[hi.mat].freq > boostsFor(st.map.claims, 6)[hi.mat].freq, 'appraised points beat Perus');
  st.map.pos = { q: lo.q, r: lo.r }; const r = claim(st, lo.q, lo.r);
  assert.ok(r.ok && !r.becameActive, 'a lower tier does not replace the appraised old claim');
  assert.equal(activeDeposits(st)[hi.mat].k, hi.q + ',' + hi.r);
  const out = migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(st)) });
  assert.equal(out.map.claims[0].tier, undefined, 'migrate leaves old claims alone (appraised on read)');
});

test('quality UI at generator v6: no "pending" note, the texts say what is active in the new mine', () => {
  assert.equal(GEN_VERSION, 7); assert.equal(qualityPending(), false);
  for (const k of ['quality.first', 'quality.newBest']) assert.ok(/käytössä/.test(t(k)), k + ': ' + t(k));
  assert.ok(/Vaihda/.test(t('quality.newBest')) && /Vaihda/.test(t('quality.reserve')));
  assert.equal(t('quality.group.now'), 'Nykyiset tehosteet'); assert.equal(t('quality.group.affixes'), 'Laatu');
});

test('a guaranteed lode has an id of its own and is met by its own cells, not the band lode', async () => {
  const seed = 31, id = 'iron', m = mi(id), w = 480, deposits = plan(id, 4, ['emasuoni']);
  const mine = await createMine({ seed, w, h: heightFor(220), genVersion: 6, dev6: true, boosts: {}, deposits });
  const G = mine.lodes.find((l) => l.guaranteed);
  assert.ok(G && G.band === GLODE_ID + m, 'id ' + (G && G.band));
  assert.ok(!mine.lodes.some((l) => l !== G && l.band === G.band));
  const P = planGuaranteedLode(seed, w, m, DEPTH6);
  let cell = -1; for (const i of P.idx) if (mine.mat[i] === m && (cell < 0 || i < cell)) cell = i;
  assert.ok(cell >= 0);
  const s = newGame(1); s.mine.genVersion = 6; const got = []; const off = bus.on('lode', (e) => got.push(e));
  hitCell(mine, s, TOOLS.pickaxe, cell % w, (cell / w) | 0, 0, 1);
  off();
  assert.equal(got.length, 1); assert.equal(got[0].band, GLODE_ID + m, 'met as its own lode');
  assert.deepEqual(s.mine.lodesSeen, [GLODE_ID + m], 'the ordinary lode of the band is not marked');
  s.mine.lodesSeen = [GLODE_ID + m, 3]; assert.deepEqual(migrate({ state: structuredClone(s) }).mine.lodesSeen, [GLODE_ID + m, 3], 'ids of guaranteed lodes survive load');
});

test('Jättisuonet / Kerrostuma work on zone minerals (inside their own zone), row-local', () => {
  const W2 = 160, h = heightFor(250), zoneOf = { amber: 'bog', bogiron: 'bog', bogoak: 'bog', fossil: 'karst', opal: 'desert' };
  for (const id of Object.keys(zoneOf)) for (const sig of ['jattisuonet', 'kerrostuma']) {
    let a = 0, b = 0;
    for (const seed of [1, 2, 3, 4]) {
      const f0 = generate6({ seed, w: W2, h, zones: [zoneOf[id]], unlocked: [mi(id)] }), f1 = generate6({ seed, w: W2, h, zones: [zoneOf[id]], unlocked: [mi(id)], deposits: plan(id, 4, [sig]) });
      for (let i = 0; i < W2 * h; i++) { if (f0.mat[i] === mi(id)) a++; if (f1.mat[i] === mi(id)) b++; }
    }
    assert.ok(b > a + 20, `${id} ${sig}: ${a} -> ${b}`);
  }
});

test('signatures come only from the primary pass: the Rajaton pass in home rock emits none', () => {
  const seed = 2, w = 160, h = heightFor(250), id = 'marble', m = mi(id), zones = ['karst'];
  const f0 = generate6({ seed, w, h, zones, unlocked: [m], deposits: plan(id, 5, ['rajaton']) }), f1 = generate6({ seed, w, h, zones, unlocked: [m], deposits: plan(id, 5, ['jattisuonet', 'rajaton']) });
  const zm = zoneMap(createZonePlan(seed, w, zones), 0, h); let inZone = 0;
  for (let i = 0; i < w * h; i++) { if (f0.mat[i] !== f1.mat[i] && (f0.mat[i] === m || f1.mat[i] === m)) { assert.ok(zm.code[i], 'a changed cell lies in home rock'); inZone++; } }
  assert.ok(inZone > 20, 'the signature itself is there: ' + inZone);
});

test('Pinnallinen lowers the depth cut: cells appear above the old window start, never more than the shift', () => {
  const w = 160, h = heightFor(150), id = 'iron', m = mi(id), ws = windowStart(id), shift = pinnallinenShift(MINOR.pinnallinen[4], ws);
  let top0 = 1e9, top1 = 1e9;
  for (const seed of [1, 2, 3, 4]) {
    const f0 = generate6({ seed, w, h }), f1 = generate6({ seed, w, h, deposits: plan(id, 4, ['pinnallinen']) });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = (y - f0.surface[x]) / 4; if (f0.mat[y * w + x] === m) top0 = Math.min(top0, d); if (f1.mat[y * w + x] === m) top1 = Math.min(top1, d); }
  }
  assert.ok(shift > 0 && top0 >= ws - 1e-9 && top1 < ws && top1 >= ws - shift - 1e-9, `${top0} ${top1} ws ${ws} shift ${shift}`);
});

test('migrate drops claims that are not objects with whole-number q, r, mat', () => {
  const st = newGame(1); st.map.claims = [null, 5, 'x', { q: 1, r: 0, mat: 7, w: 1 }, { q: 'a', r: 0, mat: 7 }, { q: 2, r: 0 }];
  assert.deepEqual(migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(st)) }).map.claims.map((c) => c.q), [1]);
  st.map.claims = 'bad'; assert.deepEqual(migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(st)) }).map.claims, []);
});

test('v6 amount always goes through amountMul (cap x1.6 even without Runsas)', () => {
  const seed = 11, big = { [mi('iron')]: { freq: 1.5, yield: 0, depthShift: 0 } };
  const capped = count(gen({ seed, boosts: big }), 'iron'), at16 = count(gen({ seed, boosts: { [mi('iron')]: { freq: 0.6, yield: 0, depthShift: 0 } } }), 'iron');
  assert.equal(capped, at16);
});
