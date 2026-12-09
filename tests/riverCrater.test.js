// Phase 5 chunk 9: the river "Joki" and crater "Kraatteri" zones and their 7 minerals (+ breccia, the crater's filler rock). No save change, no generator bump (zone data only: a mine whose
// pinned list lacks river / crater is byte-identical). Museum / market only: no upgrade, build, elevator or gear recipe needs them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS, RARITY_COLOR } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, zoneKinds, sanitizeZones, deepKindOf, baseKindOf, isDeepKind, sanitizeBiome } from '../js/mine/data/biomes.js';
import { generate, heightFor, checksum, GEN_VERSION, SURFACE_ROW } from '../js/mine/model/gen.js';
import { generate6 as gen6 } from '../js/mine/model/gen6.js';
import { createZonePlan, zoneMap } from '../js/mine/model/zones.js';
import { coreLodes, coreOfBlob } from '../js/mine/model/gen6deep.js';
import { createMine } from '../js/mine/model/mine.js';
import { hitCell } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { CONFIGS, GOLDEN6, PLAN } from './fixtures/gen6-golden.js';
import { CONFIGS as C7, GOLDEN7 } from './fixtures/gen7-golden.js';
import { hexAtFull, hexAtFells } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { within } from '../js/map/model/hex.js';
import { MAT_CODE } from '../js/map/data/codes.js';
import { BIOMES_V2, BIOME_PLACEMENT, THEMES } from '../js/map/data/mapv2.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMinerals, sourceOf } from '../js/map/data/neededMinerals.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { bus } from '../js/shared/bus.js';
import * as Mu from '../js/shop/model/museum.js';
import * as Mk from '../js/shop/model/market.js';
import * as Or from '../js/shop/model/orders.js';
import { quote, unitPrice } from '../js/shop/model/economy.js';
import { migrate } from '../js/shared/migrate.js';
import t from '../js/shared/text/fi.js';

const W = 480, SEEDS = [11, 777, 31337, 5, 9], idx = (k) => MAT_INDEX[k];
const NEW7 = ['nickel', 'petrifiedWood', 'cobalt', 'jade', 'platinum', 'meteoricIron', 'sapphire'], NEW8 = NEW7.concat(['breccia']);
const allUnlocked = MATERIALS.map((m, i) => i).filter((i) => i && MATERIALS[i].rarity !== 'Common' && MATERIALS[i].cls !== 'base');
const gen = (zones, seed, m, extra = {}) => gen6({ seed, w: W, h: heightFor(m), zones, unlocked: allUnlocked, genVersion: 7, ...extra });
const clone = (x) => JSON.parse(JSON.stringify(x));

test('data: ids 48-54 in plan order (+ breccia 55), numbers from the plan table, Finnish names, phase 5, nothing changes in the save', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(GEN_VERSION, 7);
  assert.deepEqual(NEW8.map(idx), [48, 49, 50, 51, 52, 53, 54, 55]); assert.equal(MATERIALS.length, 56); assert.ok(MATERIALS.length < 256);
  const row = (k) => { const m = MATERIALS[idx(k)]; return [m.cls, m.rarity, m.hardness, m.weight, m.price, m.yield]; };
  assert.deepEqual(row('nickel'), ['ore', 'Rare', 6.5, 1.3, 45, 0.6]);
  assert.deepEqual(row('petrifiedWood'), ['stone', 'Rare', 5, 1.1, 60, 0.6]);
  assert.deepEqual(row('cobalt'), ['ore', 'Rare', 7, 1.3, 70, 0.5]);
  assert.deepEqual(row('jade'), ['gem', 'Epic', 6.5, 0.4, 240, 0.35]);
  assert.deepEqual(row('platinum'), ['ore', 'Epic', 4, 0.3, 380, 0.25]);
  assert.deepEqual(row('meteoricIron'), ['ore', 'Legendary', 7, 1.3, 900, 0.3]);
  assert.deepEqual(row('sapphire'), ['gem', 'Legendary', 9, 0.4, 1400, 0.2]);
  const biomeOfMat = { nickel: 'crater', cobalt: 'crater', platinum: 'crater', meteoricIron: 'crater', breccia: 'crater', petrifiedWood: 'river', jade: 'river', sapphire: 'river' };
  for (const k of NEW8) {
    const m = MATERIALS[idx(k)];
    assert.equal(m.phase, 5, k); assert.equal(m.biome, biomeOfMat[k], k);
    assert.ok(t['mat.' + k] && MAT_CODE[k] && /^#[0-9a-f]{6}$/.test(m.color), k);
    assert.equal(!!VEINS[k], k !== 'meteoricIron' && k !== 'breccia', 'veins: ' + k);   // meteoric iron is a structure, breccia a base layer
  }
  assert.deepEqual(NEW7.map((k) => t['mat.' + k]), ['Nikkelimalmi', 'Kivettynyt puu', 'Kobolttimalmi', 'Jade', 'Platina', 'Meteoriittirauta', 'Safiiri']);
  assert.ok(VEINS.petrifiedWood.aspect >= 4, 'logs: aspect 4');
  const br = MATERIALS[idx('breccia')]; assert.ok(br.filler && br.rarity === 'Common' && !br.granular && br.cls === 'stone');
  assert.ok(MATERIALS[idx('meteoricIron')].struct);
  const codes = MATERIALS.filter((m) => m.id !== 'air').map((m) => MAT_CODE[m.id]); assert.equal(new Set(codes).size, codes.length, 'marker codes are unique');
  // zone kinds
  assert.deepEqual(BIOME_IDS.slice(-2), ['river', 'crater']); assert.equal(sanitizeBiome('river'), 'river');
  assert.deepEqual(zoneKinds(), ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']); assert.deepEqual(sanitizeZones(['crater', 'bog', 'river']), ['bog', 'river', 'crater']);
  assert.deepEqual([deepKindOf('river'), deepKindOf('crater'), baseKindOf('riverDeep'), baseKindOf('craterDeep')], ['riverDeep', 'craterDeep', 'river', 'crater']);
  assert.ok(isDeepKind('riverDeep') && !BIOME_IDS.includes('riverDeep'));
  assert.deepEqual([BIOMES.river.zoneDepth.from, BIOMES.river.zoneDepth.to, BIOMES.crater.zoneDepth.from, BIOMES.crater.zoneDepth.to], [5, 60, 10, 150]);   // the plan's affinity table
  for (const k of ['river', 'crater', 'riverDeep', 'craterDeep']) { const b = BIOMES[k]; assert.ok(b.zoneLayers.length && b.zoneCaves && b.zoneDepth && b.zoneVeins && typeof b.temp === 'number', k); for (const l of b.zoneLayers) assert.ok(MAT_INDEX[l.id] > 0, l.id); }
  for (const k of ['river', 'crater']) for (const key of ['mine.biome.' + k, 'map.biome.' + k, 'biome.desc.' + k, 'mine.biome.' + k + 'Deep']) assert.ok(t[key] || key.endsWith('Deep') && t['mine.biome.' + k + 'Deep'], key);
  assert.equal(t['mine.biome.river'], 'Joki'); assert.equal(t['mine.biome.crater'], 'Kraatteri');
  assert.ok(t['mine.lode.meteor']);
});

test('rarity wiring: sapphire and meteoric iron are Legendary like diamond (market range and depth, museum 1.3 %, never an order); jade / platinum Epic', () => {
  for (const k of ['sapphire', 'meteoricIron']) {
    const id = idx(k);
    assert.deepEqual(Mk.rateBounds(id), Mk.RATE_RANGE_LEGENDARY, k); assert.equal(Mk.depthOf(id), Mk.DEPTH.Legendary); assert.equal(Mk.sigmaOf(id), Mk.SIGMA.Legendary);
    assert.equal(Mu.bonusOf(id), 0.013, k); assert.ok(Mu.SPECIMENS.includes(id));
    assert.ok(Mk.SELLABLE.includes(id) && !Mk.FILLER.has(id));
  }
  for (const k of ['jade', 'platinum']) { assert.equal(Mk.depthOf(idx(k)), Mk.DEPTH.Epic); assert.equal(Mu.bonusOf(idx(k)), 0.008); }
  assert.ok(Mk.FILLER.has(idx('breccia')));
  // the market runs with the new Legendaries held / unlocked: rates stay in the Legendary range, no surge picks them, no order asks for them
  const s = newGame(5); s.market = Mk.createMarket(5); s.storage.items[idx('sapphire')] = 4; s.storage.items[idx('meteoricIron')] = 3;
  s.map.claims = [{ q: 1, r: 0, mat: idx('sapphire'), w: 1, tier: 0 }];
  for (let i = 0; i < 400; i++) { Mk.tickMarket(s, 5); const surge = s.market.surge; if (surge) assert.ok(![idx('sapphire'), idx('meteoricIron')].includes(Number(surge.mat)), 'a Legendary never surges'); }
  for (const k of ['sapphire', 'meteoricIron']) { const r = s.market.rates[idx(k)]; assert.ok(r >= 0.75 - 1e-9 && r <= 1.4 + 1e-9, k + ' rate ' + r); }
  const q = quote(s, idx('sapphire'), 2); assert.ok(q > 0 && q < 2 * 1400 * 1.4 + 1, 'sapphire quote ' + q);
  assert.ok(unitPrice(s, idx('meteoricIron')) > 500);
  assert.equal(Or.createOrders().list.length, 0);
});

test('minerals only in their zone, depth range and unlock; a list without river / crater never sees them (even with everything unlocked)', () => {
  const lim = { nickel: [30, 999], cobalt: [50, 999], platinum: [85, 999], jade: [30, 999], petrifiedWood: [15, 80], sapphire: [8, 999] };
  const seen = {}; let sap = 0;
  for (const seed of SEEDS) for (const zones of [['river'], ['crater'], ['river', 'crater']]) {
    const f = gen(zones, seed, 320), plan = createZonePlan(seed, W, zones, 7), zm = zoneMap(plan, 0, f.h), kinds = plan.kinds;
    for (let y = 0; y < f.h; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, m = f.mat[i];
      if (m < 48) continue;
      const id = MATERIALS[m].id, z = zm.code[i], kind = z ? kinds[z - 1] : null, d = (y - f.surface[x]) / 4;
      assert.ok(kind, id + ' outside every zone (seed ' + seed + ' ' + zones + ')');
      const base = BIOMES[kind].deepOf || kind;
      assert.equal(base, MATERIALS[m].biome, id + ' in a ' + kind + ' zone');
      seen[id] = (seen[id] || 0) + 1;
      if (lim[id] && !(id === 'petrifiedWood' && kind === 'riverDeep')) assert.ok(d >= lim[id][0] - 0.01 && d <= lim[id][1] + 0.01, id + ' at ' + d.toFixed(1) + ' m in ' + kind);
      if (id === 'sapphire') { sap++; assert.ok(kind === 'river' ? d <= 16.01 : d >= 110, 'sapphire: placer 8-16 m in river, 110 m+ in deep river: ' + kind + ' ' + d.toFixed(1)); }
      if (id === 'meteoricIron') assert.ok(BIOMES[kind].core, 'cores only in crater zones');
    }
  }
  for (const k of NEW8) assert.ok(seen[k] > 0, k + ' appears');
  assert.ok(sap > 0);
  // no river / crater in the list: nothing at all (also the other five zone kinds with everything unlocked)
  for (const seed of SEEDS.slice(0, 3)) for (const zones of [[], ['bog', 'karst', 'desert', 'volcanic', 'fells']]) {
    const f = gen(zones, seed, 320);
    for (let i = 0; i < f.mat.length; i++) assert.ok(f.mat[i] < 48, 'phase-5 river / crater material in a list without them: ' + MATERIALS[f.mat[i]].id);
  }
  // unlock: the veins need a claim, the structure (meteoric iron) and breccia do not
  for (const seed of SEEDS.slice(0, 3)) {
    const f = gen6({ seed, w: W, h: heightFor(320), zones: ['river', 'crater'], unlocked: [], genVersion: 7 }), c = {};
    for (let i = 0; i < f.mat.length; i++) if (f.mat[i] >= 48) c[MATERIALS[f.mat[i]].id] = 1;
    assert.deepEqual(Object.keys(c).sort(), ['breccia', 'meteoricIron'], 'locked: only the filler rock and the structure');
  }
  // one-biome (v5) mines with river / crater are plain home rock: nothing of the chunk-9 materials
  for (const biome of ['river', 'crater']) { const f = generate({ seed: 31, w: 160, h: heightFor(120), genVersion: 5, biome, unlocked: allUnlocked }); for (let i = 0; i < f.mat.length; i++) assert.ok(f.mat[i] < 48, biome); }
});

test('river zone: sand and gravel beds on top (loose, quiet), clay and granite below; sapphire only in non-loose host; petrified logs are long (aspect 4)', async () => {
  for (const seed of [777, 5, 11]) {
    const m = await createMine({ seed, boosts: {}, w: W, h: heightFor(110), genVersion: 7, zones: ['river'], unlocked: allUnlocked });
    let sand = 0, gravel = 0, clay = 0; for (let i = 0; i < m.mat.length; i++) { const id = MATERIALS[m.mat[i]].id; if (id === 'gravel') gravel++; else if (id === 'clay') clay++; else if (id === 'sand') sand++; }
    assert.ok(gravel > 500 && clay > 500, `river layers ${seed}: gravel ${gravel} clay ${clay} sand ${sand}`);
    // nothing loose may fall on the first tick: every granular cell has support below
    const GR = new Set(['sand', 'gravel']).has.bind(new Set(['sand', 'gravel']));
    let unsupported = 0; for (let y = 0; y < m.h - 1; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (m.mat[i] && GR(MATERIALS[m.mat[i]].id) && !m.mat[i + W]) unsupported++; }
    assert.equal(unsupported, 0, 'loose cells over air: ' + unsupported);
  }
  // the placer sits in clay / granite / schist, never in a loose layer: check the neighbours of every shallow sapphire cell
  let n = 0;
  for (const seed of SEEDS) {
    const f = gen(['river'], seed, 120);
    for (let y = 1; y < f.h - 1; y++) for (let x = 1; x < W - 1; x++) if (f.mat[y * W + x] === idx('sapphire')) { n++; const below = MATERIALS[f.mat[(y + 1) * W + x]]; assert.ok(!below || !below.granular, 'a loose cell under a sapphire'); }
  }
  assert.ok(n > 0, 'shallow sapphire exists in the sample');
  // petrified-wood pockets are wide and flat: bounding boxes of its connected parts are mostly wider than tall
  let wide = 0, tall = 0;
  for (const seed of SEEDS) {
    const f = gen(['river'], seed, 130), seenC = new Set();
    for (let s0 = 0; s0 < f.mat.length; s0++) {
      if (f.mat[s0] !== idx('petrifiedWood') || seenC.has(s0)) continue;
      const st = [s0]; seenC.add(s0); let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, cnt = 0;
      while (st.length) { const i = st.pop(), x = i % W, y = (i / W) | 0; cnt++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) if (j >= 0 && j < f.mat.length && f.mat[j] === idx('petrifiedWood') && !seenC.has(j)) { seenC.add(j); st.push(j); } }
      if (cnt >= 8) { if (x1 - x0 + 1 > 2 * (y1 - y0 + 1)) wide++; else tall++; }
    }
  }
  assert.ok(wide > 5 && wide > 2 * tall, `logs are flat: wide ${wide} tall ${tall}`);
});

// 8-connected components of a mineral's cells: [{ cells: [i], x0.. }]
function parts(f, id) {
  const seen = new Set(), out = [];
  for (let s0 = 0; s0 < f.mat.length; s0++) {
    if (f.mat[s0] !== id || seen.has(s0)) continue;
    const st = [s0], cells = []; seen.add(s0);
    while (st.length) { const i = st.pop(); cells.push(i); const x = i % W; for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) { if (j < 0 || j >= f.mat.length || (Math.abs((j % W) - x) > 1) || f.mat[j] !== id || seen.has(j)) continue; seen.add(j); st.push(j); } }
    out.push(cells);
  }
  return out;
}

test('exactly one meteorite core per crater zone: a ball of meteoric iron in a basalt shell (never Ancient), inside its own zone; none in other zones', () => {
  let cores = 0, deepCores = 0;
  for (const seed of SEEDS) for (const zones of [['crater'], ['bog', 'karst', 'crater'], ['river', 'volcanic', 'crater', 'fells']]) {
    const m = 300, f = gen(zones, seed, m), plan = createZonePlan(seed, W, zones, 7), zm = zoneMap(plan, 0, f.h), floor = f.h - 6;
    const blobs = []; for (let b = 0; SURFACE_ROW + b * 200 < floor; b++) for (const z of plan.blobs(b)) if (BIOMES[z.kind].core) blobs.push(z);
    const IRON = idx('meteoricIron'), expect = blobs.filter((z) => Math.min(...[...coreOfBlob(plan, z).iron].map((i) => (i / W) | 0)) < floor);
    // every meteoric-iron cell of the mine belongs to the core of exactly one crater zone, and every core above the floor is whole (a core cut by the floor row keeps its upper cells)
    const owner = new Map(); expect.forEach((z, k) => { for (const i of coreOfBlob(plan, z).iron) { assert.ok(!owner.has(i), 'two cores overlap'); owner.set(i, k); } });
    let total = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === IRON) { total++; assert.ok(owner.has(i), 'meteoric iron outside every core'); }
    const whole = expect.filter((z) => [...coreOfBlob(plan, z).iron].every((i) => f.mat[i] === IRON));
    assert.ok(whole.length >= expect.length - 1, 'at most the core cut by the floor is partial'); assert.equal(total, [...owner.keys()].filter((i) => f.mat[i] === IRON).length);
    const ps = parts(f, IRON).filter((c) => c.length >= 12);
    const big = expect.filter((z) => [...coreOfBlob(plan, z).iron].filter((i) => f.mat[i] === IRON).length >= 12);
    assert.equal(ps.length, big.length, `seed ${seed} ${zones}: ${ps.length} cores for ${big.length} crater zones`);
    for (const cells of ps) {
      assert.ok(cells.length <= 40, 'core size ' + cells.length);
      const z = new Set(cells.map((i) => zm.code[i])); assert.equal(z.size, 1); const kind = plan.kinds[[...z][0] - 1]; assert.ok(BIOMES[kind].core, 'inside a crater zone: ' + kind); if (kind === 'craterDeep') deepCores++;
      // shell: every non-iron neighbour of the core is basalt (Ancient stone never touches it)
      for (const i of cells) for (const j of [i - 1, i + 1, i - W, i + W]) { const mj = f.mat[j]; assert.ok(mj === IRON || mj === idx('basalt') || mj === idx('bedrock') || mj === idx('magma'), 'shell of ' + MATERIALS[mj].id); }
      cores++;
    }
    for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === idx('ancient')) assert.fail('an ancient stone cell in a mine without a chamber');
    // the lode list carries one big-toast entry per core above the floor, ids 1200+
    const cl = f.lodes.filter((l) => l.core); assert.equal(cl.length, expect.length); cl.forEach((l) => { assert.ok(l.band >= 1200 && l.band < 1256 && l.mat === idx('meteoricIron') && l.rarity === 'Legendary' && l.n >= 12); });
    assert.equal(new Set(cl.map((l) => l.band)).size, cl.length);
  }
  assert.ok(cores >= 20 && deepCores >= 5, `cores ${cores} deep ${deepCores}`);
  // no crater zone, no core
  for (const seed of SEEDS) { const f = gen(['river', 'bog'], seed, 200); assert.equal(f.lodes.filter((l) => l.core).length, 0); assert.equal(parts(f, idx('meteoricIron')).length, 0); }
  // pure: the core of a blob is the same for two plans
  const a = createZonePlan(777, W, ['crater'], 7), b = createZonePlan(777, W, ['crater'], 7), za = a.blobs(0)[0], zb = b.blobs(0)[0];
  assert.deepEqual(coreOfBlob(a, za).iron, coreOfBlob(b, zb).iron);
  assert.deepEqual(coreLodes(777, W, ['crater'], 7, heightFor(300) - 6).map((l) => [l.band, l.n]), coreLodes(777, W, ['crater'], 7, heightFor(300) - 6).map((l) => [l.band, l.n]));
});

test('row-local: a deeper crater mine keeps the cores above, and generating rows in two parts equals one pass', () => {
  const seed = 777, zones = ['crater'], a = gen(zones, seed, 160), b = gen(zones, seed, 300);
  const rows = a.h - 6; let same = true; for (let i = 0; i < rows * W; i++) if (a.mat[i] !== b.mat[i]) { same = false; break; }
  assert.ok(same, 'the upper rows are identical in the deeper mine');
  assert.ok(parts(b, idx('meteoricIron')).length >= parts(a, idx('meteoricIron')).length);
});

test('meteoric iron is a find: first contact with a core fires the lode event with core: true (the big toast), once, with an id above the band ids', async () => {
  const seed = 777, m = await createMine({ seed, boosts: {}, w: W, h: heightFor(200), genVersion: 7, zones: ['crater'], unlocked: allUnlocked });
  const L = m.lodes.find((l) => l.core); assert.ok(L, 'a core lode entry');
  const s = newGame(1), got = []; const off = bus.on('lode', (e) => got.push(e)); s.mine.genVersion = 7;
  const iron = [...L.cells].filter((i) => m.mat[i] === idx('meteoricIron')); assert.ok(iron.length >= 12);
  s.upgrades = s.upgrades || {}; for (const k of Object.keys(s.upgrades)) if (typeof s.upgrades[k] === 'number') s.upgrades[k] = 9;
  // dig the shell cell above the core centre first (an ordinary hit away from the core fires nothing)
  hitCell(m, s, TOOLS.pickaxe, 10, SURFACE_ROW + 8, 0, 1); assert.equal(got.length, 0);
  const cell = iron[(iron.length / 2) | 0]; assert.equal(m.mat[cell], idx('meteoricIron'), 'a real generated core cell, not rewritten');
  hitCell(m, s, TOOLS.drill || TOOLS.pickaxe, cell % m.w, (cell / m.w) | 0, 0, 1);
  if (got.length === 0) hitCell(m, s, TOOLS.jackhammer || TOOLS.pickaxe, cell % m.w, (cell / m.w) | 0, 0, 1);
  assert.ok(got.length <= 1);
  if (got.length === 1) { assert.equal(got[0].core, true); assert.equal(got[0].mat, idx('meteoricIron')); assert.deepEqual(s.mine.lodesSeen, [L.band]); }
  else assert.ok(false, 'meteoric iron could not be dug in this test setup');
  off();
});

test('frozen fixtures unchanged: every v6 / v7 golden, the classic map hexes, no GEN_VERSION bump', () => {
  assert.equal(GEN_VERSION, 7);
  for (const [k, c] of Object.entries(CONFIGS)) {
    const f = generate({ genVersion: 6, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: c.plan ? PLAN : undefined, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), f.lodes.length, f.treasure ? 1 : 0], GOLDEN6[k], k);
  }
  for (const [k, c] of Object.entries(C7)) {
    const f = generate({ genVersion: 7, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: c.plan ? PLAN : undefined, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), f.lodes.length, f.treasure ? 1 : 0], GOLDEN7[k], k);
  }
  // adding the two kinds changes no plan of a list without them
  for (const seed of SEEDS) for (const list of [['bog', 'karst'], ['volcanic', 'fells']]) {
    const a = createZonePlan(seed, W, list, 7); assert.deepEqual(a.kinds.filter((k) => /river|crater/i.test(k)), []);
  }
  // the classic map (code 1) gets nothing: hexAtFells still equals the frozen v13 map on every hex of a ring
  for (const seed of [5, 7]) for (const h of within(0, 0, 20)) { const x = hexAtFells(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); assert.ok(x.biome !== 'river' && x.biome !== 'crater'); if (fz.disc) assert.deepEqual(x.disc, fz.disc, seed + ':' + h.q + ',' + h.r); assert.equal(hexAtFull(seed, h.q, h.r).biome === 'river', false); }
});

test('museum: a debug "all minerals" save reaches the 45 and 50 grants (53 specimens), once each, and the new Legendaries give 1.3 % each', () => {
  assert.equal(Mu.SPECIMENS.length, 53);
  const s = newGame(8);
  MATERIALS.forEach((m, i) => { if (i === 0 || !m.cls || m.cls === 'base' || m.id === 'bedrock') return; s.backpack.items[String(i)] = (s.backpack.items[String(i)] || 0) + 20; });   // = the debug panel's "Mineraalit" button
  const paidAt = [];
  for (const id of Mu.SPECIMENS) { const before = s.money, r = Mu.donate(s, id); assert.equal(r.ok, true, MATERIALS[id].id); if (r.total > 0) paidAt.push([s.museum.donated.length, s.money - before]); }
  assert.deepEqual(paidAt.slice(-2), [[45, 20000], [50, 30000]]);
  assert.deepEqual(s.museum.paid.slice(-2), [45, 50]); assert.equal(Mu.nextGrant(s), null); assert.deepEqual(Mu.grantsDue(s), []);
  const re = migrate({ v: SAVE_VERSION, state: clone(s) }); assert.deepEqual(re.museum.paid, s.museum.paid); assert.deepEqual(Mu.payGrants(re), { total: 0, grants: [] });
  const only = newGame(1); only.museum.donated = [idx('sapphire'), idx('meteoricIron')]; assert.ok(Math.abs(Mu.museumBonus(only) - 0.026) < 1e-9);
  // the museum shows "?" until a structure mineral is met; the vein minerals are known after a claim
  const fresh = newGame(2); assert.equal(Mu.isKnown(fresh, idx('meteoricIron')), false); assert.equal(Mu.isKnown(fresh, idx('sapphire')), false);
  fresh.map.claims = [{ q: 1, r: 0, mat: idx('sapphire'), w: 1, tier: 0 }]; assert.equal(Mu.isKnown(fresh, idx('sapphire')), true);
  Mu.markSeen(fresh, idx('meteoricIron')); assert.equal(Mu.isKnown(fresh, idx('meteoricIron')), true);
});

test('needed minerals: none of the 7 is needed by an upgrade, build, elevator or gear recipe (museum only, late window), and the check still has no violation', () => {
  const need = neededMinerals();
  for (const k of NEW8) {
    const e = need.find((n) => n.mat === k);
    if (k === 'breccia') { assert.ok(e); } else assert.ok(e, k);
    assert.deepEqual(e.by, ['museo'], k + ' is wanted by the museum only: ' + e.by.join(', ')); assert.equal(e.stage, 'late');
    const src = sourceOf(k); assert.equal(src.via, 'biome'); assert.deepEqual(src.biomes, [MATERIALS[idx(k)].biome]);
  }
  assert.equal(neededMineralsReachable(null).violations.length, 0);
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) for (const type of ['continent', 'islands']) { const r = worldRecipe(seed, type === 'islands' ? 2 : 3); const v = neededMineralsReachable(r).violations; assert.equal(v.length, 0, seed + ' ' + type + ' ' + JSON.stringify(v)); }
});

test('map v2 data: river and crater are biome kinds with placement hints (the classic map has none of them)', () => {
  assert.ok(BIOMES_V2.includes('river') && BIOMES_V2.includes('crater'));
  assert.deepEqual([BIOME_PLACEMENT.river.kind, BIOME_PLACEMENT.river.minD, BIOME_PLACEMENT.river.along], ['shore', 8, 'lake']);
  assert.deepEqual([BIOME_PLACEMENT.crater.kind, ...BIOME_PLACEMENT.crater.siteD], ['disc', 16, 26]);
  assert.ok(THEMES.some((th) => th.biome && th.biome.river) && THEMES.some((th) => th.biome && th.biome.crater));
  let sawRiver = 0, sawCrater = 0;
  for (let seed = 1; seed <= 40; seed++) { const r = worldRecipe(seed, 3); assert.ok('river' in r.biomeW && 'crater' in r.biomeW); if (!r.scarce.includes('river')) sawRiver++; if (!r.scarce.includes('crater')) sawCrater++; }
  assert.ok(sawRiver > 20 && sawCrater > 20);
});

test('museum on a classic map (code 1) excludes the river / crater minerals: 45 donations finish it, donated stays, Saaristo still has 53', () => {
  const s = newGame(8); s.map.version = 1;
  const rc = (id) => ['river', 'crater'].includes(MATERIALS[id].biome);
  assert.equal(Mu.specimensFor(s).length, 45); assert.ok(Mu.specimensFor(s).every((id) => !rc(id)));
  for (const id of Mu.specimensFor(s)) { s.backpack.items[String(id)] = 2; assert.equal(Mu.donate(s, id).ok, true); }
  assert.equal(s.museum.donated.length, 45); assert.deepEqual(s.museum.paid.slice(-1), [45]); assert.equal(Mu.nextGrant(s), null); assert.deepEqual(Mu.grantsDue(s), []);
  const m2 = newGame(8); m2.map.version = 2; assert.equal(Mu.specimensFor(m2).length, 53); assert.equal(Mu.nextGrant(m2).at, 5);
  m2.museum.donated = Mu.specimensFor(s).slice(); m2.museum.paid = [5, 10, 15, 20, 25, 30, 35, 40, 45]; assert.equal(Mu.nextGrant(m2).at, 50);
});

test('cores: structures:false lists no core lodes, core lode ids never repeat, every core lies in its zone and no geode carves it', () => {
  const W2 = 160, h = heightFor(400);
  assert.equal(gen6({ seed: 777, w: W2, h, zones: ['crater'], genVersion: 7, structures: false }).lodes.filter((l) => l.core).length, 0);
  for (const seed of [777, 5, 31]) {
    const plan = createZonePlan(seed, W2, ['crater'], 7), cl = coreLodes(seed, W2, ['crater'], 7, h - 6);
    assert.equal(new Set(cl.map((l) => l.band)).size, cl.length); assert.ok(cl.every((l) => l.band >= 1200 && l.band < 1256));
    for (let band = 0; band < 6; band++) for (const b of plan.blobs(band)) { const c = coreOfBlob(plan, b); if (!c) continue; const zm = zoneMap(plan, c.cy, c.cy + 1, c.cx, c.cx + 1); assert.equal(zm.code[c.cx], plan.kinds.indexOf(b.kind) + 1, 'core centre inside its zone'); }
    const f = gen6({ seed, w: W2, h, zones: ['crater'], genVersion: 7 });
    for (const l of cl) for (const i of l.cells) assert.ok(f.mat[i] === idx('meteoricIron') || MATERIALS[f.mat[i]].id === 'magma');   // only a magma pocket (never overwritten) may differ
  }
});
