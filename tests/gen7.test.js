// Generator v7: sparse zones, per-mine richness, deep variants, 640 wide new mines, GEN 7 goldens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, checksum, GEN_VERSION, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { createMine, canDeepen, deepen } from '../js/mine/model/mine.js';
import { createZonePlan, zoneMap, ZONE_TOP_ROW, SURFACE_ROW, richnessOf, coverageFor7, zoneVer } from '../js/mine/model/zones.js';
import { BIOMES, BIOME_IDS, zoneKinds, deepKindOf, baseKindOf, sanitizeZones } from '../js/mine/data/biomes.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { tempAt, zoneInfo, levelAt, climateHere } from '../js/mine/model/climate.js';
import { newGame } from '../js/shared/state.js';
import { sanitizeWidth } from '../js/shared/migrate.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { CONFIGS as C7, GOLDEN7 } from './fixtures/gen7-golden.js';
import { PLAN } from './fixtures/gen6-golden.js';
import { t } from '../js/shared/i18n.js';

const W = 640, SEEDS = Array.from({ length: 10 }, (_, i) => (i + 1) * 7919);
const ALL = ['bog', 'karst', 'desert', 'volcanic', 'fells'];
const coverage = (seed, list, depth) => {
  const plan = createZonePlan(seed, W, list, 7), zm = zoneMap(plan, ZONE_TOP_ROW, heightFor(depth) - BEDROCK_ROWS);
  let n = 0; for (const v of zm.code) if (v) n++;
  return n / zm.code.length;
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('GEN_VERSION 7; new desktop mines are 640 wide (320 on touch); 640 is a valid saved width', () => {
  assert.equal(GEN_VERSION, 7); assert.equal(zoneVer(7), 7); assert.equal(zoneVer(6), 6);
  const s = newGame(5); s.map.biomes = ['bog']; pinNewMine(s, 99, {});
  assert.equal(s.mine.genVersion, 7); assert.equal(s.mine.width, 640);
  assert.equal(sanitizeWidth(640), 640); assert.equal(sanitizeWidth(480), 480); assert.equal(sanitizeWidth(500), 160);
});

test('zones are sparse: ~8 % with one kind, at most ~18 % on average with five; every mine differs a lot', () => {
  for (const [list, lo, hi] of [[['karst'], 5.5, 11], [['karst', 'fells'], 7, 14], [ALL, 11, 18]]) {
    for (const depth of [300, 600]) {
      const cov = SEEDS.map((s) => coverage(s, list, depth)), m = mean(cov) * 100;
      assert.ok(m >= lo && m <= hi, list.join() + ' ' + depth + ' m: mean ' + m.toFixed(1) + ' %');
    }
  }
  for (const list of [['karst'], ['karst', 'desert', 'fells']]) {
    const cov = SEEDS.map((s) => coverage(s, list, 300));
    assert.ok(Math.max(...cov) >= 2 * Math.min(...cov), list.join() + ': max / min ' + (Math.max(...cov) / Math.min(...cov)).toFixed(2));
    assert.ok(Math.max(...cov) <= 0.25, 'even the richest mine stays sparse');
  }
  for (const s of SEEDS) { const r = richnessOf(s); assert.ok(r >= 0.5 && r <= 1.6); }
  assert.ok(new Set(SEEDS.map((s) => richnessOf(s).toFixed(2))).size > 6);
  assert.equal(coverageFor7(0), 0); assert.ok(coverageFor7(1) === 0.08 && Math.abs(coverageFor7(2) - 0.10) < 1e-9 && coverageFor7(5, 1.6) === 0.18 && coverageFor7(9) === 0.18);
});

test('every enabled kind has a zone in its depth range, and its deep variant below 150 m', () => {
  for (const s of SEEDS.slice(0, 5)) {
    const plan = createZonePlan(s, W, ALL, 7), seen = new Set();
    for (let b = 0; b < 8; b++) for (const z of plan.blobs(b)) seen.add(z.kind);
    for (const k of ALL) assert.ok(seen.has(k), 'seed ' + s + ' lacks ' + k);
    for (const k of ALL) if (deepKindOf(k)) assert.ok(seen.has(deepKindOf(k)), 'seed ' + s + ' lacks ' + deepKindOf(k));
  }
});

test('deep variants only below ~130 m; base kinds keep their ranges; volcanic is unchanged; v6 plans have no deep kinds', () => {
  for (const s of SEEDS) {
    const plan = createZonePlan(s, W, ALL, 7);
    assert.deepEqual(plan.zones, ALL); assert.deepEqual(plan.kinds, ALL.concat(['bogDeep', 'karstDeep', 'desertDeep', 'fellsDeep']));
    let deep = 0;
    for (let b = 0; b < 14; b++) for (const z of plan.blobs(b)) {
      const mc = (z.cy - SURFACE_ROW) / 4, top = (z.cy - z.ry - SURFACE_ROW) / 4;
      if (BIOMES[z.kind].deepOf) { deep++; assert.ok(top >= 129.9, z.kind + ' top ' + top.toFixed(1) + ' m'); }
      else { const zd = BIOMES[z.kind].zoneDepth; assert.ok(mc >= zd.from - 0.01 && mc <= zd.to + 0.01, z.kind + ' centre ' + mc.toFixed(1) + ' m'); }
    }
    assert.ok(deep >= 4);
    const p6 = createZonePlan(s, 480, ALL, 6); for (let b = 0; b < 8; b++) for (const z of p6.blobs(b)) assert.ok(!BIOMES[z.kind].deepOf);
    // cells: no deep zone cell above 120 m
    const zm = zoneMap(plan, 0, heightFor(300) - 6);
    for (let i = 0; i < zm.code.length; i += 3) if (zm.code[i] > ALL.length) assert.ok(Math.floor(i / W) >= SURFACE_ROW + 120 * 4, 'deep zone cell above 120 m');
  }
  assert.equal(deepKindOf('volcanic'), null); assert.equal(deepKindOf('fells'), 'fellsDeep'); assert.equal(baseKindOf('karstDeep'), 'karst'); assert.equal(baseKindOf('bog'), 'bog');
  // deep kinds are tied to their claim: no ids, no toggles, no mines of their own
  assert.deepEqual(zoneKinds(), ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']); assert.ok(!BIOME_IDS.includes('bogDeep'));
  assert.deepEqual(sanitizeZones(['karstDeep', 'bog', 'fellsDeep']), ['bog']);
});

test('deep variant data uses existing materials only, no granular layers, and has Finnish names', () => {
  for (const k of zoneKinds()) {
    const d = deepKindOf(k); if (!d) continue;
    const b = BIOMES[d]; assert.ok(b.zoneLayers.length && b.zoneCaves && b.zoneDepth && typeof b.temp === 'number' && b.zoneVeins, d);
    assert.equal(b.zoneDepth.from, 150);
    for (const l of b.zoneLayers) assert.ok(MAT_INDEX[l.id] > 0 && !MATERIALS[MAT_INDEX[l.id]].granular, d + ' layer ' + l.id);
    for (const id of Object.keys(b.zoneVeins)) assert.ok(MAT_INDEX[id] > 0, d + ' vein ' + id);
    assert.ok(/^Syvä /.test(t('mine.biome.' + d)), d);
  }
  assert.equal(t('nmx.zones.deep', { name: t('mine.biome.bogDeep') }), 'Syvä suo 150 m+');
});

const zoneCells = (f, plan, kind) => { const zm = zoneMap(plan, 0, f.h), c = plan.kinds.indexOf(kind) + 1, out = []; for (let i = 0; i < zm.code.length; i++) if (zm.code[i] === c) out.push(i); return out; };

test('deep karst: big voids and crystal-lined caves; deep fells: an ice core without magma; minerals follow the unlocked list', () => {
  const seed = 4242, f = generate({ genVersion: 7, seed, w: W, h: heightFor(400), zones: ALL }), plan = createZonePlan(seed, W, ALL, 7);
  const share = (cells, ids) => { let n = 0; for (const i of cells) if (ids.includes(f.mat[i])) n++; return n / cells.length; };
  const kd = zoneCells(f, plan, 'karstDeep'), kb = zoneCells(f, plan, 'karst'), fd = zoneCells(f, plan, 'fellsDeep');
  assert.ok(kd.length > 2000 && fd.length > 2000 && kb.length > 2000);
  assert.ok(share(kd, [0]) > share(kb, [0]) + 0.08, 'deep karst has denser caves than karst');
  const crystal = [MAT_INDEX.quartz, MAT_INDEX.amethyst, MAT_INDEX.fluorite];
  assert.ok(share(kd, crystal) > 0.015, 'crystal lining');
  let rim = 0, lined = 0;   // crystal cells sit at cave walls: most have air within 3 cells
  for (const i of kd) if (crystal.includes(f.mat[i])) { rim++; const y = (i / W) | 0, x = i - y * W; let air = false; for (let dy = -3; dy <= 3 && !air; dy++) for (let dx = -3; dx <= 3; dx++) if (!f.mat[(y + dy) * W + x + dx]) { air = true; break; } if (air) lined++; }
  assert.ok(lined > rim * 0.6, 'crystals line the caves ' + lined + '/' + rim);
  assert.ok(share(fd, [MAT_INDEX.glacierIce]) > 0.1, 'ice core');
  assert.equal(share(fd, [MAT_INDEX.magma, MAT_INDEX.ember]), 0, 'no magma or ember inside the permafrost core');
  assert.ok(share(zoneCells(f, plan, 'bogDeep'), [MAT_INDEX.coal]) > 0.02, 'coal seams in deep bog');
  // nothing unlocked: no zone mineral that needs an unlock appears in the deep zones
  const g = generate({ genVersion: 7, seed, w: W, h: heightFor(400), zones: ALL, unlocked: [] });
  const gated = ['quartz', 'amethyst', 'fluorite', 'opal', 'marble', 'amber', 'bogoak', 'scheelite', 'garnet', 'malachite', 'gold', 'silver'].map((id) => MAT_INDEX[id]);
  for (const k of ['karstDeep', 'bogDeep', 'desertDeep', 'fellsDeep']) assert.ok(zoneCells(g, plan, k).every((i) => !gated.includes(g.mat[i])), k + ': no unlocked-only mineral without the unlock');
});

test('deep fells is a cool resting place: -3 C whatever the depth, no cold and no heat level inside, hot elsewhere at that depth', () => {
  const seed = 4242, zones = ['bog', 'fells'], plan = createZonePlan(seed, W, zones, 7);
  const mine = { seed, w: W, zones, genVersion: 7, biome: 'home', kind: 'home' };
  let found = null;
  for (let b = 3; b < 8 && !found; b++) for (const z of plan.blobs(b)) if (z.kind === 'fellsDeep') { found = { x: Math.round(z.cx), y: Math.round(z.cy) }; break; }
  assert.ok(found, 'a deep fells zone exists');
  const zi = zoneInfo(mine, found.x, found.y);
  assert.equal(zi && zi.kind, 'fellsDeep');
  const d = (found.y - SURFACE_ROW) / 4, T = tempAt(mine, d, zi);
  assert.equal(T, -3); assert.equal(levelAt(T).hot, 0); assert.equal(levelAt(T).cold, 0); assert.equal(levelAt(-10).cold, 1);
  assert.ok(levelAt(tempAt(mine, d, null)).hot >= 2, 'home rock at that depth is hot');
  assert.ok(tempAt(mine, 600, { kind: 'fellsDeep', rel: 400 }) === -3 && tempAt(mine, 160, { kind: 'fellsDeep', rel: 0 }) === -3);
  const mine6 = { ...mine, genVersion: 6 };   // a v6 mine never has deep zones: its fells behave as before
  assert.ok(tempAt(mine6, 100, { kind: 'fells', rel: 40 }) < 0);
  // the warm deep variants add a few degrees
  assert.ok(tempAt(mine, 200, { kind: 'bogDeep', rel: 10 }) > tempAt(mine, 200, null));
});

test('deepen equals fresh generation (v7), also in a zoned mine that gets deep zones', async () => {
  const seed = 31337, zones = ['karst', 'fells', 'bog'], features = { geodes: 2, pipes: 0 };
  const m = await createMine({ seed, w: W, h: heightFor(120), genVersion: 7, boosts: {}, features, zones });
  assert.ok(canDeepen(m)); assert.equal(m.genOpts.genVersion, 7);
  const oldH = m.h, old = m.mat.slice(0, (oldH - BEDROCK_ROWS) * W);
  assert.equal(deepen(m, heightFor(260)), true);
  assert.deepEqual(Array.from(m.mat.slice(0, (oldH - BEDROCK_ROWS) * W)), Array.from(old));
  const full = generate({ genVersion: 7, seed, w: W, h: heightFor(260), boosts: {}, features, zones });
  assert.equal(checksum(m.mat), checksum(full.mat), 'deepening equals a full generation'); assert.equal(checksum(m.den), checksum(full.den));
  assert.ok(zoneCells(full, createZonePlan(seed, W, zones, 7), 'karstDeep').length + zoneCells(full, createZonePlan(seed, W, zones, 7), 'fellsDeep').length > 0, 'the deepened part holds a deep zone');
  assert.equal(deepen(m, heightFor(330)), true);
  assert.equal(checksum(m.mat), checksum(generate({ genVersion: 7, seed, w: W, h: heightFor(330), boosts: {}, features, zones }).mat));
});

test('a v6 mine still deepens with the gen6 rules (no deep variants, old planner, genOpts keep the version)', async () => {
  const seed = 5150, zones = ['karst', 'desert'];
  const m = await createMine({ seed, w: 480, h: heightFor(100), genVersion: 6, boosts: {}, zones });
  assert.equal(m.genOpts.genVersion, 6);
  deepen(m, heightFor(300));
  const full6 = generate({ genVersion: 6, seed, w: 480, h: heightFor(300), boosts: {}, zones }), full7 = generate({ genVersion: 7, seed, w: 480, h: heightFor(300), boosts: {}, zones });
  assert.equal(checksum(m.mat), checksum(full6.mat)); assert.notEqual(checksum(full6.mat), checksum(full7.mat));
  const plan = createZonePlan(seed, 480, zones, zoneVer(6)); assert.deepEqual(plan.kinds, zones);
});

test('v7 is not v6: the planner differs, the same list gives fewer zone cells', () => {
  let c6 = 0, c7 = 0;
  for (const s of SEEDS.slice(0, 4)) {
    for (const [ver, add] of [[6, (n) => (c6 += n)], [7, (n) => (c7 += n)]]) {
      const plan = createZonePlan(s, 480, ['karst', 'desert'], ver), zm = zoneMap(plan, ZONE_TOP_ROW, heightFor(150) - 6);
      let n = 0; for (const v of zm.code) if (v) n++; add(n);
    }
  }
  assert.ok(c7 < c6 * 0.6, c7 + ' vs ' + c6);
});

test('GEN 7 goldens (home, 2 zone lists, 640 and 320 width, 150 / 400 m, deposits, pipe + chamber) never change', () => {
  assert.equal(Object.keys(GOLDEN7).length, Object.keys(C7).length);
  for (const [k, c] of Object.entries(C7)) {
    const f = generate({ genVersion: 7, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: c.plan ? PLAN : undefined, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), f.lodes.length, f.treasure ? 1 : 0], GOLDEN7[k], k);
  }
});

test('benchmark: gen7 640 x 600 m with five zones in node', () => {
  const t0 = Date.now(); const f = generate({ genVersion: 7, seed: 4242, w: 640, h: heightFor(600), zones: ALL, features: { geodes: 2, pipes: 1 } });
  const ms = Date.now() - t0; console.log('# gen7 640x' + f.h + ' (600 m) five zones: ' + ms + ' ms');
  assert.ok(ms < 8000);
});

test('guarantee: every enabled base kind has a zone within 0-150 m, 200 seeds x every list (fells included)', () => {
  const KINDS = ['bog', 'karst', 'desert', 'volcanic', 'fells']; let n = 0;
  for (let m = 1; m < 32; m++) {
    const list = KINDS.filter((_, i) => (m >> i) & 1);
    for (let s = 1; s <= 200; s++) {
      const plan = createZonePlan(s * 7919 + 13, W, list, 7), seen = new Set();
      for (let b = 0; b < 3; b++) for (const z of plan.blobs(b)) seen.add(z.kind);
      for (const k of list) { n++; assert.ok(seen.has(k), list.join() + ' seed ' + (s * 7919 + 13) + ' lacks ' + k); }
    }
  }
  assert.ok(n > 10000);
});

test('deep desert keeps its opal: the base-kind depth override (30-120 m) does not apply to deep variants', () => {
  let opal = 0;
  for (const seed of [4242, 99, 31337]) {
    const f = generate({ genVersion: 7, seed, w: W, h: heightFor(400), zones: ALL }), plan = createZonePlan(seed, W, ALL, 7);
    for (const i of zoneCells(f, plan, 'desertDeep')) if (f.mat[i] === MAT_INDEX.opal) opal++;
  }
  assert.ok(opal > 0, 'opal in desertDeep: ' + opal);
});

test('texts: the zones note names the deep switch (volcanic excepted), the debug label says the new mine, deep fells has its own colour', async () => {
  assert.ok(/Yli 150 metrin syvyydessä vyöhykkeet vaihtuvat syviksi versioiksi \(paitsi tulivuori\)/.test(t('nmx.zones.note')));
  assert.ok(!/v6/.test(t('ui.dbg.zones')) && /uuteen kaivokseen/.test(t('ui.dbg.zones')));
  assert.ok(/viileä lepopaikka/.test(t('biome.desc.fells')));
});

test('two pinned pipes with one volcanic anchor: v7 puts the second pipe 24+ cells to the side; v6 keeps a single pipe', async () => {
  const { pipeSpecs6 } = await import('../js/mine/model/gen6deep.js');
  const { volcanicAnchor } = await import('../js/mine/model/zones.js');
  let two = 0, one = 0;
  for (const zl of [['karst', 'volcanic', 'fells'], ['bog', 'volcanic'], ['karst', 'desert', 'volcanic', 'fells']]) for (let s = 1; s <= 400; s++) {
    const seed = s * 7919, v7 = pipeSpecs6(seed, W, zl, 7), v6 = pipeSpecs6(seed, W, zl, 6);
    if (!volcanicAnchor(seed, W, zl, 0, 12, 7)) continue;
    if (!volcanicAnchor(seed, W, zl, 1, 12, 7)) {
      assert.ok(v7.length >= 1 && v7.length <= 2);
      if (v7.length === 2) { two++; assert.ok(Math.abs(v7[0].cx - v7[1].cx) >= 24, 'sideways offset'); assert.notEqual(v7[0].seedN, v7[1].seedN); } else one++;
    }
    assert.ok(v6.length >= 1);
  }
  assert.ok(two > 0, 'some single-anchor mines get a second pipe (' + two + ' / ' + one + ' without)');
});
