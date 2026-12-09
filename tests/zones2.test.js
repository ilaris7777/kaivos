// Phase 4.5 chunk 2: generator v6 wide mine and zones (dev flag). Zone planner (model/zones.js), zoned gen6, quiet granular zone layers, the pipe hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, zoneKinds, sanitizeZones } from '../js/mine/data/biomes.js';
import { generate, heightFor, BEDROCK_ROWS, checksum } from '../js/mine/model/gen.js';
import { generate6, generateRows, layout6 } from '../js/mine/model/gen6.js';
import { planZones, createZonePlan, zoneAt, zoneMap, coverageFor, volcanicAnchor, ZONE_TOP_ROW, BAND_ROWS } from '../js/mine/model/zones.js';
import { createMine, deepen } from '../js/mine/model/mine.js';
import { sandStep } from '../js/mine/model/sand.js';
import { SAVE_VERSION } from '../js/shared/state.js';
import { GEN_VERSION } from '../js/mine/model/gen.js';

const W = 480, SEEDS = [11, 777, 31337];
const LISTS = [['karst'], ['bog', 'karst'], ['karst', 'desert', 'volcanic'], ['bog', 'karst', 'desert', 'volcanic']];
const gen = (o) => generate6({ seed: 777, w: W, h: heightFor(120), ...o });
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const codesOf = (f, zones) => zoneMap(createZonePlan(f.seed ?? 777, f.w, zones), 0, f.h);

test('no save / generator version change; every zone kind has the zone data', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(GEN_VERSION, 7);
  assert.deepEqual(zoneKinds(), ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']);
  for (const k of zoneKinds()) { const b = BIOMES[k]; assert.ok(b.zoneLayers.length && b.zoneCaves && b.zoneDepth && typeof b.temp === 'number' && b.zoneVeins, k); }
  assert.deepEqual(sanitizeZones(['volcanic', 'bog', 'bog', 'nope', 'home']), ['bog', 'volcanic']);   // canonical order, real kinds only
});

test('deterministic per (seed, w, zones): plan, zone map and mine', () => {
  for (const seed of SEEDS) for (const z of LISTS) {
    const a = gen({ seed, zones: z }), b = gen({ seed, zones: z });
    assert.ok(same(a.mat, b.mat) && same(a.den, b.den) && same(a.surface, b.surface), 'mine ' + seed + ' ' + z);
    for (let band = 0; band < 4; band++) assert.deepEqual(planZones(seed, W, z, band), planZones(seed, W, z, band));
  }
  const a = gen({ zones: ['bog', 'karst'] }), b = gen({ zones: ['bog', 'volcanic'] }), c = gen({ seed: 778, zones: ['bog', 'karst'] });
  assert.ok(!same(a.mat, b.mat) && !same(a.mat, c.mat));
  assert.notDeepEqual(planZones(777, W, ['bog', 'karst'], 1), planZones(777, 320, ['bog', 'karst'], 1));   // the width is part of the key
});

test('zone share is 20-37 % over 3 seeds x 4 lists (22 % + 4 points per extra biome, cap 35 %)', () => {
  assert.equal(coverageFor(0), 0); assert.equal(coverageFor(1), 0.22); assert.ok(Math.abs(coverageFor(3) - 0.30) < 1e-9); assert.equal(coverageFor(9), 0.35);
  for (const seed of SEEDS) for (const z of LISTS) {
    const h = heightFor(150), zm = zoneMap(createZonePlan(seed, W, z), 0, h - BEDROCK_ROWS);
    let n = 0, t = 0;
    for (let y = ZONE_TOP_ROW; y < h - BEDROCK_ROWS; y++) for (let x = 2; x < W - 2; x++) { t++; if (zm.code[y * W + x]) n++; }
    const share = n / t; assert.ok(share >= 0.20 && share <= 0.37, `seed ${seed} ${z}: ${(share * 100).toFixed(1)} %`);
  }
});

test('zone shapes: 80-200 cells wide, 10-30 m tall blobs; each kind only inside its depth affinity', () => {
  for (const seed of SEEDS) for (let band = 0; band < 8; band++) for (const b of planZones(seed, W, ['bog', 'karst', 'desert', 'volcanic'], band)) {
    assert.ok(b.rx * 2 >= 79.9 && b.rx * 2 <= 200.1, 'width ' + b.rx * 2); assert.ok(b.ry / 2 >= 9.99 && b.ry / 2 <= 30.01, 'height m ' + b.ry / 2);
    assert.ok(b.blend >= 2 && b.blend <= 4);
    const m = (b.cy - 24) / 4, zd = BIOMES[b.kind].zoneDepth; assert.ok(m >= zd.from && m <= zd.to, b.kind + ' at ' + m + ' m');
    assert.ok(b.cy >= band * BAND_ROWS + 24 && b.cy < (band + 1) * BAND_ROWS + 24);
  }
  const vol = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((band) => planZones(5, W, ['bog', 'volcanic'], band).filter((b) => b.kind === 'volcanic'));
  assert.ok(vol.length > 0 && vol.every((b) => (b.cy - 24) / 4 >= 40), 'volcanic from 40 m');
  const bogsDeep = [2, 3, 4, 5].flatMap((band) => planZones(5, W, ['bog', 'volcanic'], band).filter((b) => b.kind === 'bog')); assert.equal(bogsDeep.length, 0);
});

test('no zone above 3 m (not in the zone map, not in the mine)', () => {
  for (const seed of SEEDS) {
    const z = LISTS[3], f = gen({ seed, zones: z }), plan = createZonePlan(seed, W, z), zm = zoneMap(plan, 0, f.h);
    for (let y = 0; y < ZONE_TOP_ROW; y++) for (let x = 0; x < W; x++) { assert.equal(zm.code[y * W + x], 0); assert.equal(zoneAt(plan, x, y), null); }
    for (let x = 2; x < W - 2; x++) for (let y = f.surface[x]; y < f.surface[x] + 12; y++) assert.equal(zm.code[y * W + x], 0, 'zone cell within 3 m of the surface at ' + x + ',' + y);
    // zoneAt agrees with zoneMap
    for (let k = 0; k < 4000; k++) { const x = (k * 37) % W, y = 40 + ((k * 101) % (f.h - 60)), c = zm.code[y * W + x]; assert.equal(zoneAt(plan, x, y), c ? z[c - 1] : null); }
  }
});

test('surface, shop and chest are always home: layout and top rows do not depend on the zones', () => {
  const a = gen({ zones: [] }), b = gen({ zones: LISTS[3] });
  assert.equal(a.surface.join(), b.surface.join()); assert.equal(JSON.stringify(a.trees), JSON.stringify(b.trees)); assert.deepEqual(a.shop, b.shop);
  assert.ok(same(a.prot, b.prot));
  const zm = zoneMap(createZonePlan(777, W, LISTS[3]), 0, b.h);
  for (let i = 0; i < ZONE_TOP_ROW * W; i++) assert.equal(zm.code[i], 0);       // (home columns above a cave may differ: the zoned mine never carves under loose ground)
});

test('biome minerals only inside their zone, and only when unlocked', () => {
  let opalSeen = 0;
  const ids = { bog: ['bogiron', 'amber', 'bogoak', 'mud', 'peat'], karst: ['marble', 'fossil', 'fluorite'], desert: ['opal', 'redsand', 'sandstone'], volcanic: ['chalcedony', 'obsidian', 'ash'] };
  for (const seed of SEEDS) {
    const z = LISTS[3], f = generate6({ seed, w: W, h: heightFor(220), zones: z, structures: false }), zm = zoneMap(createZonePlan(seed, W, z), 0, f.h), seen = {};
    for (let i = 0; i < f.mat.length; i++) {
      const id = MATERIALS[f.mat[i]].id;
      for (const k of z) if (ids[k].includes(id)) { seen[id] = (seen[id] || 0) + 1; assert.equal(zm.code[i], z.indexOf(k) + 1, `${id} outside its ${k} zone at ${i % W},${(i / W) | 0}`); }
    }
    for (const id of ['bogiron', 'amber', 'peat', 'marble', 'fossil', 'redsand', 'ash', 'chalcedony']) assert.ok(seen[id] > 0, id + ' appears in seed ' + seed);
    opalSeen += seen.opal || 0;     // opal moved to 30-120 m (chunk 3): only a desert zone that reaches that deep carries it
    // a mine whose list lacks the kind has none of its minerals
    const nb = generate6({ seed, w: W, h: heightFor(220), zones: ['karst', 'desert'] });
    for (let i = 0; i < nb.mat.length; i++) assert.ok(!ids.bog.includes(MATERIALS[nb.mat[i]].id), 'bog mineral without a bog zone: ' + MATERIALS[nb.mat[i]].id);
    // unlocked: amber (Rare) needs the unlock, bog iron (Common) does not
    const lock = [...MATERIALS.keys()].filter((i) => i && !['amber', 'marble'].includes(MATERIALS[i].id));
    const u = generate6({ seed, w: W, h: heightFor(220), zones: z, unlocked: lock }), cnt = (m, id) => { let n = 0; for (let i = 0; i < m.mat.length; i++) if (m.mat[i] === MAT_INDEX[id]) n++; return n; };
    assert.equal(cnt(u, 'amber'), 0); assert.equal(cnt(u, 'marble'), 0); assert.ok(cnt(u, 'bogiron') > 0 && cnt(u, 'fossil') > 0);
  }
  assert.ok(opalSeen > 0, 'opal appears in some seed');
});

test('zones change the ground: peat pocket, karst caverns, volcanic lava tubes', () => {
  const f = generate6({ seed: 777, w: W, h: heightFor(200), zones: ['bog', 'karst', 'volcanic'] }), zm = zoneMap(createZonePlan(777, W, ['bog', 'karst', 'volcanic']), 0, f.h);
  const air = [0, 0, 0, 0], tot = [0, 0, 0, 0];
  for (let y = 40; y < f.h - 6; y++) for (let x = 2; x < W - 2; x++) { const c = zm.code[y * W + x]; tot[c]++; if (!f.mat[y * W + x]) air[c]++; }
  const r = (c) => air[c] / tot[c];
  assert.ok(r(2) > r(0) * 1.5, `karst air ${r(2).toFixed(3)} vs home ${r(0).toFixed(3)}`);          // karst caverns are denser than home caves
  assert.ok(r(3) > r(0), 'volcanic tubes');
  let peat = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === MAT_INDEX.peat) peat++; assert.ok(peat > 200);
});

test('upper zones are unchanged when deepening (plan, zone map and rows)', async () => {
  for (const z of [LISTS[2], LISTS[3]]) {
    const pa = createZonePlan(31337, W, z), pb = createZonePlan(31337, W, z);
    const a = zoneMap(pa, 0, heightFor(200)), b = zoneMap(pb, 0, heightFor(500));
    assert.ok(same(a.code, b.code.subarray(0, a.code.length)) && same(a.rel, b.rel.subarray(0, a.rel.length)), 'zone map rows');
    const x = generate6({ seed: 31337, w: W, h: heightFor(200), zones: z }), y = generate6({ seed: 31337, w: W, h: heightFor(500), zones: z }), n = (x.h - BEDROCK_ROWS) * W;
    assert.ok(same(x.mat.subarray(0, n), y.mat.subarray(0, n)) && same(x.den.subarray(0, n), y.den.subarray(0, n)), 'rows differ');
  }
  // in-place deepening of a zoned mine == fresh generation
  const base = { seed: 31337, boosts: {}, unlocked: undefined, w: W, genVersion: 6, dev6: true, zones: LISTS[3] };
  const m = await createMine({ ...base, h: heightFor(90) }); assert.deepEqual(m.zones, LISTS[3]); assert.deepEqual(m.genOpts.zones, LISTS[3]);
  assert.ok(deepen(m, heightFor(260)));
  const fresh = await createMine({ ...base, h: heightFor(260) });
  assert.ok(same(m.mat, fresh.mat) && same(m.den, fresh.den) && same(m.prot, fresh.prot), 'deepened zoned mine == fresh');
});

test('an empty zone list is an all-home mine (equals gen6 without zones)', () => {
  for (const seed of SEEDS) {
    const a = gen({ seed, zones: [] }), b = gen({ seed }), c = gen({ seed, zones: ['nope', 'home'] });
    assert.ok(same(a.mat, b.mat) && same(a.den, b.den) && same(a.prot, b.prot), 'zones [] == undefined');
    assert.ok(same(a.mat, c.mat));
    assert.deepEqual(a.zones, []); assert.equal(b.zones, null);
  }
  assert.deepEqual(planZones(1, W, [], 0), []);
});

test('adding a zone kind to the data changes nothing for a mine whose list lacks it', () => {
  const lists = [['bog', 'karst'], ['volcanic'], LISTS[3]], before = lists.map((z) => { const f = gen({ zones: z, h: heightFor(160) }); return [checksum(f.mat), checksum(f.den), checksum(f.prot)]; });
  const planBefore = JSON.stringify(planZones(777, W, ['bog', 'karst'], 1));
  BIOME_IDS.push('xtest');
  BIOMES.xtest = { id: 'xtest', layers: null, veins: {}, hosts: {}, caves: { from: 9, thr: 0.72 }, trees: [3, 3], stable: false, temp: -9,
    zoneLayers: [{ id: 'granite', from: 0, to: 999 }], zoneVeins: {}, zoneCaves: { from: 2, thr: 0.7 }, zoneDepth: { from: 3, to: 100, w0: 1, rise: 0 }, look: BIOMES.home.look };
  try {
    assert.deepEqual(zoneKinds(), ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater', 'xtest']);
    const after = lists.map((z) => { const f = gen({ zones: z, h: heightFor(160) }); return [checksum(f.mat), checksum(f.den), checksum(f.prot)]; });
    assert.deepEqual(after, before); assert.equal(JSON.stringify(planZones(777, W, ['bog', 'karst'], 1)), planBefore);
    const withIt = gen({ zones: ['bog', 'karst', 'xtest'], h: heightFor(160) }), plain = gen({ zones: ['bog', 'karst'], h: heightFor(160) });
    assert.ok(!same(withIt.mat, plain.mat), 'a list that has the kind does use it');
  } finally { BIOME_IDS.pop(); delete BIOMES.xtest; }
  assert.deepEqual(zoneKinds(), ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']);
});

test('granular zone layers stay quiet: nothing moves on the first sand tick (red sand, ash, wet gravel over caves)', async () => {
  for (const seed of [777, 31337]) {
    const m = await createMine({ seed, boosts: {}, w: W, h: heightFor(160), genVersion: 6, dev6: true, zones: LISTS[3] });
    let gran = 0; for (let i = 0; i < m.mat.length; i++) { const t = m.mat[i]; if (t === MAT_INDEX.redsand || t === MAT_INDEX.ash || t === MAT_INDEX.sand) gran++; }
    assert.ok(gran > 500, 'granular zone layers exist: ' + gran);
    m.active.fill(1); m.activeList = []; for (let k = 0; k < m.active.length; k++) m.activeList.push(k);
    m.player.x = 3; m.player.y = 3;
    assert.equal(sandStep(m), 0, 'sand moved on the first tick (seed ' + seed + ')');
  }
});

test('pipe hook: volcanicAnchor finds a volcanic zone to place a pipe under', () => {
  const a = volcanicAnchor(777, W, ['bog', 'volcanic'], 0, 12); assert.ok(a && a.cx > 0 && a.cx < W && a.bottomRow > a.topRow && a.topRow >= ZONE_TOP_ROW);
  assert.deepEqual(volcanicAnchor(777, W, ['bog', 'volcanic'], 0, 12), a);
  assert.equal(volcanicAnchor(777, W, ['bog', 'karst'], 0, 12), null);
});

test('benchmark: gen6 480 x 600 m with 3 zones in node', () => {
  const o = { seed: 777, w: W, genVersion: 6, dev6: true, zones: ['bog', 'karst', 'volcanic'], h: heightFor(600) }; generate({ ...o, h: heightFor(60) });
  const ts = []; for (let i = 0; i < 3; i++) { const t0 = performance.now(); const f = generate(o); ts.push(performance.now() - t0); assert.equal(f.mat.length, W * o.h); }
  const best = Math.min(...ts), med = ts.sort((a, b) => a - b)[1];
  console.log(`# gen6 zoned 480x${o.h} (600 m, 3 zones): best ${best.toFixed(0)} ms, median ${med.toFixed(0)} ms`);
  assert.ok(best < 600, 'zoned gen6 600 m took ' + best + ' ms (target < 600 ms in node)');
});

test('deepen is row-local: a mutated row keep-1 (ash fill / dug to air) does not change the new rows', async () => {
  for (const d0 of [60, 90]) {
    const base = { seed: 777, boosts: {}, w: W, genVersion: 6, dev6: true, zones: LISTS[3] };
    const fresh = await createMine({ ...base, h: heightFor(d0 + 100) });
    for (const mode of ['ash', 'air']) {
      const m = await createMine({ ...base, h: heightFor(d0) }), keep = m.h - BEDROCK_ROWS;
      for (let x = 2; x < W - 2; x++) m.mat[(keep - 1) * W + x] = mode === 'ash' ? MAT_INDEX.ash : 0;
      deepen(m, heightFor(d0 + 100));
      let d = 0; for (let i = keep * W; i < m.mat.length; i++) if (m.mat[i] !== fresh.mat[i]) d++;
      assert.equal(d, 0, `deepen ${d0} ${mode}`);
    }
  }
});

test('generateRows over random splits (and 600/900 alone on a fresh array) equals full generation', () => {
  let s = 12345; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (const seed of [777, 11]) {
    const h = heightFor(300), full = generate6({ seed, w: W, h, zones: LISTS[3] }), { surface } = layout6(seed, W);
    const cuts = [0]; while (cuts[cuts.length - 1] < h) cuts.push(Math.min(h, cuts[cuts.length - 1] + 1 + Math.floor(rnd() * 400)));
    const mat = new Uint8Array(W * h), den = new Uint8Array(W * h), prot = new Uint8Array(W * h);
    for (let k = 0; k + 1 < cuts.length; k++) generateRows({ seed, w: W, h, zones: LISTS[3], mat, den, prot, surface }, cuts[k], cuts[k + 1]);
    assert.ok(same(mat, full.mat), 'random splits ' + seed);
    const m2 = new Uint8Array(W * h);
    generateRows({ seed, w: W, h, zones: LISTS[3], mat: m2, den: new Uint8Array(W * h), prot: new Uint8Array(W * h), surface }, 600, 900);
    assert.ok(same(m2.subarray(600 * W, 900 * W), full.mat.subarray(600 * W, 900 * W)), 'isolated 600/900 ' + seed);
  }
});

test('zoneMap x-range matches the full map inside the range; zone minerals unlock for a zoned mine', async () => {
  const plan = createZonePlan(777, W, LISTS[3]), a = zoneMap(plan, 300, 500), b = zoneMap(plan, 300, 500, 100, 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < W; x++) { const i = y * W + x; assert.equal(b.code[i], x >= 100 && x < 200 ? a.code[i] : 0); }
  const { unlockedForMine } = await import('../js/map/model/claims.js');
  const bogMat = MAT_INDEX.amber, claims = [{ mat: bogMat, w: 1 }];
  assert.ok(!unlockedForMine(claims, 'home').includes(bogMat));
  assert.ok(unlockedForMine(claims, 'home', ['bog']).includes(bogMat));
});
