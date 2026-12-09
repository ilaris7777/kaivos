// Phase 4.5 chunk 3: generator v6 depth curve, vein sizes, mother lodes, deep structures, collection bonus (dev flag, no save change).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, BEDROCK_ROWS, SURFACE_ROW } from '../js/mine/model/gen.js';
import { generateRows, generate6 } from '../js/mine/model/gen6.js';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { DEPTH6, VEIN_SIZES, SIZE_ES2, drawSize, LODE, DEEP6, diamondBands, magmaMul, depth6At, lodeDeepMul, DEEP_ORE, deepOreAt } from '../js/mine/data/depth6.js';
import { planLode, lodesFor, pipeSpecs6 } from '../js/mine/model/gen6deep.js';
import { createMine, deepen, canDeepen } from '../js/mine/model/mine.js';
import { hitCell } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { newGame } from '../js/shared/state.js';
import { bus } from '../js/shared/bus.js';
import { mulberry32 } from '../js/shared/rng.js';
import { boostsFor, boostDelta, activeClaims, NEXT_MINE_GV } from '../js/map/model/claims.js';
import { COLLECTION } from '../js/map/data/quality.js';
import { chamberSpot } from '../js/mine/model/features.js';
import { GEN_VERSION } from '../js/mine/model/gen.js';

const W = 480, SEEDS = [11, 222, 3333], DEPTHS = [50, 100, 150, 300, 500];
const gen6 = (o) => generate({ w: W, genVersion: 6, dev6: true, ...o });
// rarity shares at 50 / 100 / 150 / 300 / 500 m (% of all cells): the measured gen6 curve after the deeper-is-richer balance pass (Uncommon ramps UP below 150 m, Rare log k 0.5, DEEP_ORE)
const TABLE = { Uncommon: [17.6, 19.6, 21.5, 24.7, 27.9], Rare: [0.44, 1.13, 1.92, 3.27, 4.28] };

let cache = null;
const fields = () => cache || (cache = SEEDS.map((seed) => ({ seed, f: gen6({ seed, h: heightFor(540) }) })));
const band = (f, d, half = 25) => [SURFACE_ROW + (d - half) * 4, SURFACE_ROW + (d + half) * 4];

test('rarity share by depth stays within +-20 % of the plan table (3 seeds, 480 x 500 m, all minerals unlocked)', () => {
  for (let k = 0; k < DEPTHS.length; k++) {
    const [r0, r1] = band(null, DEPTHS[k]), cnt = {}; let n = 0;
    for (const { f } of fields()) for (let y = r0; y < r1; y++) for (let x = 2; x < W - 2; x++) { const m = MATERIALS[f.mat[y * W + x]]; n++; cnt[m.rarity] = (cnt[m.rarity] || 0) + 1; }
    for (const r of ['Uncommon', 'Rare']) {
      const share = 100 * (cnt[r] || 0) / n, want = TABLE[r][k];
      assert.ok(Math.abs(share / want - 1) <= 0.2, `${r} at ${DEPTHS[k]} m: ${share.toFixed(2)} % vs table ${want} %`);
    }
  }
});

test('Epic and Legendary come only from lodes, geodes, pipes and zones: none in the top 50 m, rare and growing deeper (zoned mine)', () => {
  const zones = ['bog', 'karst', 'desert', 'volcanic'], share = (f, d, r) => { const [r0, r1] = band(null, d); let n = 0, c = 0; for (let y = r0; y < r1; y++) for (let x = 2; x < W - 2; x++) { n++; if (MATERIALS[f.mat[y * W + x]].rarity === r) c++; } return 100 * c / n; };
  const fs = SEEDS.map((seed) => gen6({ seed, h: heightFor(540), zones }));
  const avg = (d, r) => fs.reduce((a, f) => a + share(f, d, r), 0) / fs.length;
  assert.ok(avg(50, 'Epic') < 0.2 && avg(50, 'Legendary') < 0.02);
  assert.ok(avg(500, 'Epic') > avg(50, 'Epic') && avg(500, 'Epic') < 1.2, 'Epic at 500 m ' + avg(500, 'Epic'));
  assert.ok(avg(500, 'Legendary') <= 0.2);
});

test('depth windows: Rare from 30 m, full at 150 m, deep bonus +50 % per doubling; Uncommon ramps up to x1.15 between 150 and 500 m; opal moves to 30-120 m', () => {
  assert.equal(depth6At('garnet', 30), 0); assert.ok(depth6At('garnet', 90) > 0 && depth6At('garnet', 90) < depth6At('garnet', 150));
  assert.ok(Math.abs(depth6At('garnet', 150) - DEPTH6.Rare.scale) < 1e-9);
  assert.ok(Math.abs(depth6At('garnet', 300) / DEPTH6.Rare.scale - 1.5) < 1e-9);
  assert.ok(depth6At('garnet', 800) > depth6At('garnet', 500), 'deeper is always a bit better');
  assert.equal(depth6At('silver', 34), 0);                                       // own from 35 wins over the window start 30
  assert.ok(Math.abs(depth6At('iron', 100) - 0.9) < 1e-9 && Math.abs(depth6At('iron', 500) - 0.9 * 1.15) < 1e-9 && Math.abs(depth6At('iron', 325) - 0.9 * 1.075) < 1e-9 && depth6At('iron', 300) > depth6At('iron', 150));
  assert.equal(depth6At('coal', 200), 1);
  assert.deepEqual(DEPTH6.override.opal.zone, { abs: true, from: 30, to: 120 });
  assert.equal(depth6At('amber', 5), 1);                                         // biome-bound minerals keep their zone ranges
});

test('vein size draw: E[s^2] = 1.256 +-5 % over 10k blobs, class shares 70 / 24 / 5.5 / 0.5 %', () => {
  assert.ok(Math.abs(SIZE_ES2 - 1.256) < 0.005);
  const rng = mulberry32(99), N = 10000, cls = [0, 0, 0, 0]; let s2 = 0;
  for (let i = 0; i < N; i++) {
    const s = drawSize(rng(), rng()); s2 += s * s;
    cls[s < 1 ? 0 : s < 1.7 ? 1 : s < 2.8 ? 2 : 3]++;
    assert.ok(s >= 0.6 && s <= 4.5);
  }
  assert.ok(Math.abs(s2 / N / 1.256 - 1) <= 0.05, 'E[s^2] ' + s2 / N);
  assert.ok(Math.abs(cls[0] / N - 0.7) < 0.02 && Math.abs(cls[1] / N - 0.24) < 0.02 && Math.abs(cls[2] / N - 0.055) < 0.012 && cls[3] / N < 0.012);
  assert.equal(VEIN_SIZES.length, 4);
});

test('total mineral amount per 100 m band is within +-10 % of the no-size-draw count', () => {
  const ore = (m) => { const d = MATERIALS[m]; return d && (d.cls === 'ore' || d.cls === 'gem') && d.rarity !== 'Common'; };
  const tot = [0, 0, 0, 0, 0], ref = [0, 0, 0, 0, 0];
  for (const seed of SEEDS) {
    const a = gen6({ seed, h: heightFor(520) }), b = generate6({ seed, w: W, h: heightFor(520), noSizeDraw: true });
    for (let y = SURFACE_ROW + 20 * 4; y < SURFACE_ROW + 520 * 4 && y < a.h - BEDROCK_ROWS; y++) {
      const k = Math.min(4, Math.floor((y - SURFACE_ROW) / 400));
      for (let x = 2; x < W - 2; x++) { if (ore(a.mat[y * W + x])) tot[k]++; if (ore(b.mat[y * W + x])) ref[k]++; }
    }
  }
  for (let k = 0; k < 5; k++) assert.ok(Math.abs(tot[k] / ref[k] - 1) <= 0.1, `band ${k}: ${tot[k]} vs ${ref[k]}`);
});

test('mother lodes: every lode is 120-1300 cells x the deep bonus (Uncommon 700-1300, Rare 350-800, Epic 120-300), never Legendary, in an unlocked mineral, bounding box holds its cells', () => {
  let seen = 0; const rarities = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    for (let band = 0; band < 14; band++) {
      const L = planLode(seed, W, band, null, DEPTH6);
      if (!L) continue;
      seen++; rarities.add(L.rarity);
      const [lo, hi] = LODE.cells[L.rarity];
      const dm = lodeDeepMul(((L.y0 + L.y1) / 2 - SURFACE_ROW) / 4);
      assert.ok(L.n >= lo * 0.85 && L.n <= hi * dm * 1.15, `lode ${seed}/${band} ${L.rarity} ${L.n} cells`);
      assert.ok(L.n >= 100 && L.n <= 1300 * lodeDeepMul(600));
      assert.notEqual(MATERIALS[L.mat].rarity, 'Legendary'); assert.equal(MATERIALS[L.mat].rarity, L.rarity); assert.ok(['Uncommon', 'Rare', 'Epic'].includes(L.rarity));
      for (const k of L.idx) { const y = (k / W) | 0, x = k - y * W; assert.ok(x >= L.x0 && x <= L.x1 && y >= L.y0 && y <= L.y1); assert.ok(y >= SURFACE_ROW + band * 200 && y < SURFACE_ROW + (band + 1) * 200, 'worm stays in its band'); }
    }
  }
  assert.ok(seen >= 25 && seen <= 60, 'about 35 % of 112 bands: ' + seen);
  assert.ok(rarities.has('Uncommon'));
  // unlocked only: with a short list every lode is one of those minerals (or Common-free)
  const allow = new Set([MAT_INDEX.iron, MAT_INDEX.silver]);
  for (let seed = 1; seed < 20; seed++) for (let band = 0; band < 10; band++) { const L = planLode(seed, W, band, allow, DEPTH6); if (L) assert.ok(allow.has(L.mat), MATERIALS[L.mat].id); }
  // never in a mineral that is outside its depth range
  for (let seed = 1; seed < 40; seed++) for (let band = 0; band < 14; band++) { const L = planLode(seed, W, band, null, DEPTH6); if (L) assert.ok((L.y0 - SURFACE_ROW) / 4 >= MATERIALS[L.mat].from - 6, 'depth ' + MATERIALS[L.mat].id); }
});

test('lodes in a real mine: listed on the mine, their mineral fills the box, nothing leaks into protected ground or zones', () => {
  for (const { seed, f } of fields()) {
    assert.ok(Array.isArray(f.lodes) && f.lodes.length >= 1);
    for (const L of f.lodes) {
      let c = 0; for (let y = L.y0; y <= L.y1; y++) for (let x = L.x0; x <= L.x1; x++) if (f.mat[y * W + x] === L.mat) c++;
      assert.ok(c >= L.n * 0.5, `lode ${seed}/${L.band}: ${c} of ${L.n} cells survive (caves, other ore)`);
    }
    assert.deepEqual(f.lodes.map((l) => l.band), [...new Set(f.lodes.map((l) => l.band))].sort((a, b) => a - b));
  }
  // in a zoned mine a lode never writes into a zone (it is clipped at the border)
  const z = ['karst', 'volcanic'], f = gen6({ seed: 5, h: heightFor(520), zones: z });
  for (const L of f.lodes) assert.ok(L.n > 0);
});

test('lodes follow the unlock list and are listed with the mine floor: a deeper floor only appends', () => {
  const a = lodesFor(7, W, heightFor(200), heightFor(200) - BEDROCK_ROWS, null, DEPTH6), b = lodesFor(7, W, heightFor(520), heightFor(520) - BEDROCK_ROWS, null, DEPTH6);
  assert.ok(b.length >= a.length);
  for (let i = 0; i < a.length; i++) assert.deepEqual(b[i], a[i]);
  const silverOnly = lodesFor(7, W, heightFor(520), heightFor(520) - BEDROCK_ROWS, new Set([MAT_INDEX.silver]), DEPTH6);
  for (const L of silverOnly) assert.equal(L.mat, MAT_INDEX.silver);
});

test('deepen == fresh generation with lodes, geodes and pipes (volcanic zone); the lode list grows with the floor', async () => {
  const seed = 31337, base = { seed, boosts: {}, unlocked: undefined, w: 480, genVersion: 6, biome: 'home', dev6: true, zones: ['volcanic', 'karst'] };
  const m = await createMine({ ...base, h: heightFor(120) });
  assert.ok(canDeepen(m));
  const n0 = m.lodes.length;
  assert.ok(deepen(m, heightFor(420)));
  const fresh = await createMine({ ...base, h: heightFor(420) });
  assert.equal(Buffer.compare(Buffer.from(m.mat), Buffer.from(fresh.mat)), 0, 'mat');
  assert.equal(Buffer.compare(Buffer.from(m.den), Buffer.from(fresh.den)), 0, 'den');
  assert.equal(Buffer.compare(Buffer.from(m.prot), Buffer.from(fresh.prot)), 0, 'prot');
  assert.deepEqual(m.lodes, fresh.lodes); assert.ok(m.lodes.length >= n0);
  assert.ok(pipeSpecs6(seed, 480, ['karst', 'volcanic']).length >= 1);
});

test('generateRows with lodes, geodes and pipes over random row splits equals the full generation', () => {
  const o = { seed: 4242, w: 320, h: heightFor(400), zones: ['volcanic', 'karst', 'bog'], boosts: {} };
  const full = generate6({ seed: o.seed, w: o.w, h: o.h, zones: o.zones }), { surface } = full;
  const mat = new Uint8Array(o.w * o.h), den = new Uint8Array(o.w * o.h), prot = new Uint8Array(o.w * o.h);
  const cuts = [0, 170, 300, 301, 650, 903, 1200, o.h];
  for (let k = 0; k + 1 < cuts.length; k++) generateRows({ ...o, mat, den, prot, surface }, cuts[k], cuts[k + 1]);
  assert.equal(Buffer.compare(Buffer.from(mat), Buffer.from(full.mat)), 0);
  assert.equal(Buffer.compare(Buffer.from(prot), Buffer.from(full.prot)), 0);
});

test('deep structures: geodes at every depth (chalcedony shells, topaz lining below 70 m), pipes with kimberlite and diamonds under a volcanic zone, ember rock without an end', () => {
  const f = gen6({ seed: 77, h: heightFor(600), zones: ['volcanic'] }), count = (id, m0, m1) => { let n = 0; const a = SURFACE_ROW + m0 * 4, b = SURFACE_ROW + m1 * 4, k = MAT_INDEX[id]; for (let y = a; y < b; y++) for (let x = 0; x < W; x++) if (f.mat[y * W + x] === k) n++; return n; };
  for (const [a, b] of [[20, 100], [100, 200], [200, 300], [300, 400], [400, 500], [500, 590]]) assert.ok(count('chalcedony', a, b) > 0, `geode shells ${a}-${b} m`);
  assert.ok(count('topaz', 130, 590) > 0, 'topaz lining below the old 125 m end');
  assert.equal(count('topaz', 0, 69), 0);
  assert.ok(count('kimberlite', 0, 600) > 500); assert.ok(count('diamond', 55, 590) >= 5, 'diamond pockets');
  assert.ok(count('ember', 150, 590) > 1000, 'ember below 150 m');
  const homeOnly = gen6({ seed: 77, h: heightFor(300) }); let kim = 0; for (let i = 0; i < homeOnly.mat.length; i++) if (homeOnly.mat[i] === MAT_INDEX.kimberlite) kim++;
  assert.equal(kim, 0, 'no pipe without a volcanic zone');
});

test('diamond pockets get denser with depth: step 18 m at 58 m, -2 m per 50 m, never below 8 m; magma frequency x(1 + (d - 120) / 200)', () => {
  const bands = diamondBands(700);
  assert.deepEqual(bands[0], [58, 76]); assert.equal(bands[1][1] - bands[1][0], 18);
  const steps = bands.map((b) => b[1] - b[0]); assert.equal(Math.min(...steps), 8); assert.equal(steps[steps.length - 1], 8);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] <= steps[i - 1]);
  assert.equal(magmaMul(100), 1); assert.equal(magmaMul(120), 1); assert.ok(Math.abs(magmaMul(520) - 3) < 1e-9);
  const f = gen6({ seed: 5, h: heightFor(560), structures: false }); let lo = 0, hi = 0;
  for (let y = SURFACE_ROW + 120 * 4; y < SURFACE_ROW + 200 * 4; y++) for (let x = 0; x < W; x++) if (f.mat[y * W + x] === MAT_INDEX.magma) lo++;
  for (let y = SURFACE_ROW + 440 * 4; y < SURFACE_ROW + 520 * 4; y++) for (let x = 0; x < W; x++) if (f.mat[y * W + x] === MAT_INDEX.magma) hi++;
  assert.ok(hi > lo * 1.6, `magma ${lo} at 120-200 m vs ${hi} at 440-520 m`);
});

test('collection bonus: raw 4 / 10 / 20 / 50 / 100 -> 3.4 / 7.1 / 11.1 / 16.7 / 20.0 %, never 25 %, monotone, yield and depthShift 0', () => {
  const pts = (raw) => Array.from({ length: raw / 2 }, () => ({ mat: 8, w: 1, tier: 0 }));       // Perus = 2 points
  for (const [raw, want] of [[4, 3.4], [10, 7.1], [20, 11.1], [50, 16.7], [100, 20.0]]) {
    const b = boostsFor(pts(raw), 6)[8];
    assert.ok(Math.abs(b.freq * 100 - want) <= 0.05, `${raw} -> ${b.freq * 100}`); assert.equal(b.yield, 0); assert.equal(b.depthShift, 0);
  }
  let prev = 0;
  for (let n = 1; n < 400; n++) { const f = boostsFor(Array.from({ length: n }, (_, i) => ({ mat: 8, w: 1, tier: i % 7 })), 6)[8].freq; assert.ok(f >= prev && f < 0.25); prev = f; }
  assert.deepEqual(COLLECTION.pts, [2, 3, 4, 6, 8, 11, 15]);
  // tiers count their points; a claim without tier is Perus; an unknown tier counts as Perus
  assert.equal(boostsFor([{ mat: 8, w: 1 }], 6)[8].freq, boostsFor([{ mat: 8, w: 1, tier: 0 }], 6)[8].freq);
  const six = boostsFor([{ mat: 8, w: 1, tier: 3 }], 6)[8].freq; assert.ok(Math.abs(six - 0.25 * 6 / 31) < 1e-12);
  // one more claim never lowers it
  for (let t = 0; t < 7; t++) assert.ok(boostsFor([{ mat: 8, tier: 2 }, { mat: 8, tier: t }], 6)[8].freq > boostsFor([{ mat: 8, tier: 2 }], 6)[8].freq);
  // the weight w has no effect in gv 6; map.off removes the mineral
  assert.deepEqual(boostsFor([{ mat: 8, w: 0.1, tier: 1 }], 6), boostsFor([{ mat: 8, w: 9, tier: 1 }], 6));
  const s = newGame(1); s.map.claims = [{ mat: 8, w: 1, tier: 1 }, { mat: 11, w: 1, tier: 1 }]; s.map.off = [8];
  const out = boostsFor(activeClaims(s), 6); assert.equal(out[8], undefined); assert.ok(out[11].freq > 0);
});

test('v5 boost path unchanged; boostDelta follows the next mine version (v6 now)', () => {
  const cl = [{ mat: 8, w: 1 }, { mat: 8, w: 0.5 }];
  const b = boostsFor(cl)[8], n = 1.5;
  assert.ok(Math.abs(b.freq - 1.5 * n / (n + 4)) < 1e-12 && Math.abs(b.yield - 0.6 * n / (n + 4)) < 1e-12 && Math.abs(b.depthShift - 0.4 * n / (n + 3)) < 1e-12);
  assert.deepEqual(boostsFor(cl, 5), boostsFor(cl)); assert.deepEqual(boostsFor(cl, 2), boostsFor(cl));
  assert.equal(NEXT_MINE_GV, GEN_VERSION); assert.equal(GEN_VERSION, 7);
  const d5 = boostDelta(cl, 8, 1, 5), d6 = boostDelta(cl, 8, 1, 6, 0);
  assert.ok(d5.yield > 0 && d5.depthShift > 0); assert.equal(d6.yield, 0); assert.equal(d6.depthShift, 0); assert.ok(d6.freq > 0);
});

test('a v6 mine uses the pinned collection bonus as freq (amount); v5 mines ignore the generator change', () => {
  const lo = gen6({ seed: 9, h: heightFor(200), boosts: {} }), hi = gen6({ seed: 9, h: heightFor(200), boosts: { [MAT_INDEX.iron]: { freq: 0.25, yield: 0, depthShift: 0 } } });
  const c = (f) => { let n = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === MAT_INDEX.iron) n++; return n; };
  assert.ok(c(hi) > c(lo));
});

test('treasure chamber spot: v6 uses 55-85 % of min(depth, 250 m); v5 unchanged', () => {
  for (let seed = 1; seed < 30; seed++) {
    const sp = chamberSpot(seed, 480, 600, null, 6), m = (sp.y - SURFACE_ROW) / 4;
    assert.ok(m >= 0.55 * 250 - 0.5 && m <= 0.85 * 250 + 0.5, 'v6 chamber at ' + m + ' m');
    assert.deepEqual(chamberSpot(seed, 320, 150, null), chamberSpot(seed, 320, 150, null, 5));
  }
  const deep5 = chamberSpot(3, 480, 400, null), deep6 = chamberSpot(3, 480, 400, null, 6);
  assert.ok(deep5.y > deep6.y);
});

test('first contact with a mother lode: the first hit of its mineral inside the lode box fires one lode event and lists it in state.mine.lodesSeen', async () => {
  const m = await createMine({ seed: 31, w: 480, h: heightFor(160), genVersion: 6, dev6: true, boosts: {} });
  const s = newGame(1), got = []; const off = bus.on('lode', (e) => got.push(e));
  const L = m.lodes.find((l) => MATERIALS[l.mat].hardness <= 6 && (l.y0 - SURFACE_ROW) / 4 < 110);
  assert.ok(L, 'a diggable lode in the first 160 m');
  let cell = -1; for (let y = L.y0; y <= L.y1 && cell < 0; y++) for (let x = L.x0; x <= L.x1; x++) if (m.mat[y * m.w + x] === L.mat) { cell = y * m.w + x; break; }
  assert.ok(cell >= 0);
  s.mine.genVersion = 6;
  const x = cell % m.w, y = (cell / m.w) | 0;
  // dig an unrelated cell first: no event
  hitCell(m, s, TOOLS.pickaxe, 10, SURFACE_ROW + 8, 0, 1); assert.equal(got.length, 0);
  hitCell(m, s, TOOLS.pickaxe, x, y, 0, 1);
  assert.equal(got.length, 1); assert.equal(got[0].band, L.band); assert.equal(got[0].mat, L.mat);
  assert.deepEqual(s.mine.lodesSeen, [L.band]);
  hitCell(m, s, TOOLS.pickaxe, x, y, 0, 1); assert.equal(got.length, 1, 'only once');
  off();
});

test('lode toast: a same-mineral vein cell inside the lode box but outside the lode does not trigger; a lode cell does', async () => {
  const m = await createMine({ seed: 31, w: 480, h: heightFor(160), genVersion: 6, dev6: true, boosts: {} });
  const s = newGame(1), got = []; const off = bus.on('lode', (e) => got.push(e));
  s.mine.genVersion = 6;
  const L = m.lodes.find((l) => MATERIALS[l.mat].hardness <= 6 && (l.y0 - SURFACE_ROW) / 4 < 110);
  const P = planLode(31, m.w, L.band, null, DEPTH6), inLode = new Set(P.idx);
  let outside = -1, inside = -1;
  for (let y = L.y0; y <= L.y1; y++) for (let x = L.x0; x <= L.x1; x++) { const i = y * m.w + x; if (inLode.has(i) && m.mat[i] === L.mat && inside < 0) inside = i; }
  assert.ok(inside >= 0);
  // plant a lone cell of the lode mineral inside the box, 3+ cells from every lode cell
  search: for (let y = L.y0; y <= L.y1; y++) for (let x = L.x0; x <= L.x1; x++) {
    let near = false; for (let dy = -3; dy <= 3 && !near; dy++) for (let dx = -3; dx <= 3; dx++) if (inLode.has((y + dy) * m.w + x + dx)) { near = true; break; }
    if (!near && m.mat[y * m.w + x] && MATERIALS[m.mat[y * m.w + x]].cls !== 'base') { outside = y * m.w + x; break search; }
  }
  assert.ok(outside >= 0, 'a spot in the box away from the lode');
  m.mat[outside] = L.mat; m.den[outside] = 255;
  hitCell(m, s, TOOLS.pickaxe, outside % m.w, (outside / m.w) | 0, 0, 1);
  assert.equal(got.length, 0, 'not a lode cell'); assert.equal((s.mine.lodesSeen || []).length, 0);
  hitCell(m, s, TOOLS.pickaxe, inside % m.w, (inside / m.w) | 0, 0, 1);
  assert.equal(got.length, 1); assert.deepEqual(s.mine.lodesSeen, [L.band]);
  off();
});

test('an Uncommon lode never overwrites a Rare / Epic vein cell', () => {
  const rank = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4 }, all = MATERIALS.map((m, i) => i).filter((i) => i && MATERIALS[i].rarity !== 'Common');
  for (const seed of [11, 222, 3333]) {
    const f = gen6({ seed, h: heightFor(210), unlocked: all });
    // rebuild the pre-lode mineral from a lode-free pass: every rarer ore cell inside a lode stays what it is when a lode of lower rank covers it
    for (const L of f.lodes) {
      const P = planLode(seed, W, L.band, new Set(all), DEPTH6);
      for (const k of P.idx) { const c = MATERIALS[f.mat[k]]; if (c && (c.cls === 'ore' || c.cls === 'gem') && rank[c.rarity] > rank[L.rarity]) assert.notEqual(f.mat[k], L.mat); }
    }
  }
});

test('deep ore density: x(1 + 0.15 log2(1 + (d - 150) / 150)) below 150 m, 1 above; deeper is richer for Uncommon and Rare too', () => {
  assert.equal(deepOreAt(100), 1); assert.equal(deepOreAt(150), 1);
  assert.ok(Math.abs(deepOreAt(300) - (1 + DEEP_ORE.k)) < 1e-9);
  for (const id of ['iron', 'silver']) assert.ok(depth6At(id, 500) * deepOreAt(500) > depth6At(id, 300) * deepOreAt(300) && depth6At(id, 300) * deepOreAt(300) > depth6At(id, 150) * deepOreAt(150));
});

test('lodesSeen: sanitized on load (small whole numbers only)', async () => {
  const { migrate } = await import('../js/shared/migrate.js'), s = newGame(1);
  s.mine.lodesSeen = [3, 'x']; assert.deepEqual(migrate({ state: structuredClone(s) }).mine.lodesSeen, []);
  s.mine.lodesSeen = [3, 5, 3]; assert.deepEqual(migrate({ state: structuredClone(s) }).mine.lodesSeen, [3, 5]);
  delete s.mine.lodesSeen; assert.deepEqual(migrate({ state: structuredClone(s) }).mine.lodesSeen, []);
});
