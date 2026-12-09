// Phase 4.5 chunk 8: the cold zone "Tunturi" (fells). No save change: zone data and materials (snow, glacier ice, scheelite), the map layer on top of hexAtFull (regions, site, scheelite deposits,
// the cold cache guarantee), climate numbers and the acceptance check (scheelite at 50 m without cold gear: slow but possible).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, zoneKinds, sanitizeZones, sanitizeBiome } from '../js/mine/data/biomes.js';
import { CLIMATE } from '../js/mine/data/heat.js';
import { generate, heightFor, checksum, GEN_VERSION } from '../js/mine/model/gen.js';
import { generate6 as gen6 } from '../js/mine/model/gen6.js';
import { createZonePlan, zoneMap, zoneRelAt, planZones } from '../js/mine/model/zones.js';
import { createMine } from '../js/mine/model/mine.js';
import { sandStep, initChunks } from '../js/mine/model/sand.js';
import { exposureTick, tempAt, levelAt, localOffset, secondsToFull, climateHere, zoneInfo } from '../js/mine/model/climate.js';
import { hexAtFull, hexAtFells, fellsSite, cacheSites, biomeAt } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { hexAt as frozenV6 } from './fixtures/mapgen-v6.js';
import { CONFIGS, GOLDEN6, PLAN } from './fixtures/gen6-golden.js';
import { BIOME_SITE_RANGE, CACHE_COLD_NEAR, FELLS_MIN_D } from '../js/map/data/discoveries.js';
import { within, distance } from '../js/map/model/hex.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { claimBiome, zoneChoices, zonesFor, claim, isUnlocked } from '../js/map/model/claims.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { MAT_CODE } from '../js/map/data/codes.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import t from '../js/shared/text/fi.js';

const W = 480, SEEDS = [11, 777, 31337], HOME = { q: 0, r: 0 };
const idx = (k) => MAT_INDEX[k];
const allUnlocked = MATERIALS.map((m, i) => i).filter((i) => i && MATERIALS[i].rarity !== 'Common' && MATERIALS[i].cls !== 'base');

test('no save / generator version change; fells is a zone kind with its data; new materials are appended with phase 5', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(GEN_VERSION, 7);
  assert.deepEqual(BIOME_IDS.slice(0, 6), ['home', 'bog', 'karst', 'desert', 'volcanic', 'fells']); assert.equal(sanitizeBiome('fells'), 'fells');
  assert.deepEqual(zoneKinds().slice(0, 5), ['bog', 'karst', 'desert', 'volcanic', 'fells']); assert.deepEqual(sanitizeZones(['fells', 'bog']), ['bog', 'fells']);
  const f = BIOMES.fells; assert.ok(f.zoneLayers.length && f.zoneCaves && f.zoneDepth && f.zoneVeins && f.temp < 0);
  assert.deepEqual(f.zoneLayers.map((l) => l.id), ['snow', 'gravel', 'granite', 'schist']);
  assert.deepEqual([f.zoneDepth.from, f.zoneDepth.to], [3, 100]);
  assert.deepEqual(f.zoneVeins.garnet, { from: 6, to: 999, mult: 0.25, abs: true }); assert.equal(f.zoneVeins.scheelite.from, 40); assert.ok(f.zoneVeins.glacierIce);
  assert.deepEqual(['snow', 'glacierIce', 'scheelite'].map(idx), [45, 46, 47]); assert.equal(MATERIALS.length >= 48, true);   // (river / crater append more in chunk 9)
  for (const k of ['snow', 'glacierIce', 'scheelite']) { const m = MATERIALS[idx(k)]; assert.equal(m.phase, 5); assert.equal(m.biome, 'fells'); assert.ok(t['mat.' + k] && MAT_CODE[k]); assert.ok(/^#[0-9a-f]{6}$/.test(m.color)); }
  assert.ok(MATERIALS[idx('snow')].granular && MATERIALS[idx('snow')].filler && MATERIALS[idx('snow')].rarity === 'Common');
  assert.ok(!MATERIALS[idx('glacierIce')].granular && MATERIALS[idx('glacierIce')].cls === 'stone' && MATERIALS[idx('glacierIce')].filler);
  const sc = MATERIALS[idx('scheelite')]; assert.deepEqual([sc.rarity, sc.cls, sc.price, sc.hardness, sc.weight, sc.yield, sc.from], ['Epic', 'gem', 150, 6, 0.4, 0.4, 40]);
  assert.ok(VEINS.scheelite && VEINS.glacierIce.aspect > 1);
  const codes = MATERIALS.filter((m) => m.id !== 'air').map((m) => MAT_CODE[m.id]); assert.equal(new Set(codes).size, codes.length, 'marker codes are unique');
  for (const k of ['mine.biome.fells', 'map.biome.fells', 'biome.desc.fells']) assert.ok(t[k], k);
});

test('v6 goldens are unchanged: every golden config (lists without fells) still matches, and a list without fells never sees the kind', () => {
  for (const [k, c] of Object.entries(CONFIGS)) {
    assert.ok(!(c.zones || []).includes('fells'), k);
    const f = generate({ genVersion: 6, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: c.plan ? PLAN : undefined, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), f.lodes.length, f.treasure ? 1 : 0], GOLDEN6[k], k);
  }
  const a = createZonePlan(777, W, ['bog', 'karst']), b = createZonePlan(777, W, ['bog', 'karst', 'fells']);
  assert.notDeepEqual(JSON.stringify(planZones(777, W, ['bog', 'karst'], 0)), JSON.stringify(planZones(777, W, ['bog', 'karst', 'fells'], 0)), 'a list that has fells plans differently');
  assert.equal(JSON.stringify(planZones(777, W, ['bog', 'karst'], 1)), JSON.stringify(a.blobs(1)));
  assert.ok(b.blobs(0).some((z) => z.kind === 'fells'), 'every listed kind gets a zone in its first band');
});

test('fells zone: snow cap over permafrost (gravel), granite / schist, glacier-ice lenses; the three new materials only exist inside fells zones; sparse garnet (x0.25) from 6 m', () => {
  for (const seed of SEEDS) {
    const f = gen6({ seed, w: W, h: heightFor(130), zones: ['fells'], unlocked: allUnlocked }), plan = createZonePlan(seed, W, ['fells']), zm = zoneMap(plan, 0, f.h);
    const inZone = {}, out = {}; let zc = 0;
    for (let i = 0; i < f.mat.length; i++) { const id = MATERIALS[f.mat[i]].id; if (zm.code[i]) zc++; if (['snow', 'glacierIce', 'scheelite', 'garnet'].includes(id)) { const o = zm.code[i] ? inZone : out; o[id] = (o[id] || 0) + 1; } }
    assert.ok(zc > 20000, 'zone area ' + zc);
    assert.ok(inZone.snow > 300 && inZone.glacierIce > 300 && inZone.scheelite > 20 && inZone.garnet > 15 && inZone.garnet < 250, JSON.stringify(inZone));
    assert.ok(!out.snow && !out.glacierIce && !out.scheelite, 'outside the zone: ' + JSON.stringify(out));
    // scheelite from 40 m, garnet from 6 m (in the zone)
    let minS = 1e9, minG = 1e9;
    for (let y = 0; y < f.h; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!zm.code[i]) continue; const d = (y - f.surface[x]) / 4; if (f.mat[i] === idx('scheelite')) minS = Math.min(minS, d); if (f.mat[i] === idx('garnet')) minG = Math.min(minG, d); }
    assert.ok(minS >= 39.9, 'scheelite top ' + minS); assert.ok(minG >= 5.9, 'garnet top ' + minG);
    // a mine whose list lacks fells has none of the three, even with everything unlocked
    for (const z of [[], ['bog', 'karst', 'desert', 'volcanic']]) {
      const g = gen6({ seed, w: W, h: heightFor(130), zones: z, unlocked: allUnlocked });
      for (let i = 0; i < g.mat.length; i++) assert.ok(g.mat[i] < 45, 'new material outside a fells zone (list ' + z + ')');
    }
  }
});

test('scheelite needs its unlock: without it (a locked mine) a fells zone has none, with it the pockets exist', () => {
  const seed = 777, locked = allUnlocked.filter((i) => i !== idx('scheelite')), cnt = (u) => { const f = gen6({ seed, w: W, h: heightFor(130), zones: ['fells'], unlocked: u }); let n = 0; for (const m of f.mat) if (m === idx('scheelite')) n++; return n; };
  assert.equal(cnt(locked), 0); assert.ok(cnt(allUnlocked) > 0);
});

test('v5 and older one-biome mines never grow the phase-5 materials (the ordinary pass skips them in every generator version)', () => {
  for (const [genVersion, biome] of [[5, 'home'], [5, 'fells'], [4, 'home'], [3, 'home']]) {
    const f = generate({ seed: 31337, w: 160, h: heightFor(120), genVersion, biome });
    for (let i = 0; i < f.mat.length; i++) assert.ok(f.mat[i] < 45, 'v' + genVersion + ' ' + biome);
  }
  const g = gen6({ seed: 5, w: W, h: heightFor(100), unlocked: allUnlocked });
  for (let i = 0; i < g.mat.length; i++) assert.ok(g.mat[i] < 45, 'v6 mine without zones');
});

test('snow does not move on the first sand tick (and neither does the frozen gravel under it), also with the other zones in the same mine', async () => {
  for (const zones of [['fells'], ['bog', 'karst', 'desert', 'volcanic', 'fells']]) for (const seed of [777, 31337, 11]) {
    const m = await createMine({ seed, boosts: {}, w: W, h: heightFor(160), genVersion: 6, dev6: true, zones });
    let snow = 0; for (let i = 0; i < m.mat.length; i++) if (m.mat[i] === idx('snow')) snow++;
    assert.ok(snow > 100, 'snow exists: ' + snow);
    m.active.fill(1); m.activeList = []; for (let k = 0; k < m.active.length; k++) m.activeList.push(k);
    m.player.x = 3; m.player.y = 3;
    assert.equal(sandStep(m), 0, 'sand moved on the first tick (seed ' + seed + ' ' + zones + ')');
  }
});

// a mine-like object around a generated rock: the player stands at cell (x, y); levels come from climate.js
function rockMine(seed, zones) {
  const f = gen6({ seed, w: W, h: heightFor(130), zones, unlocked: allUnlocked }), mine = { ...f, seed, zones, kind: 'normal', player: { x: 10, y: 30, vx: 0, vy: 0 }, climN: 0 };
  initChunks(mine); return mine;
}
const stand = (mine, x, y) => { mine.player.x = x; mine.player.y = y; mine.climSample = undefined; mine.climN = 0; };

test('glacier ice is a cold source (-10 C within 4 cells when it borders open air); so is snow; heat wins; buried ice does nothing', () => {
  const w = 160, h = 80, mine = { w, h, mat: new Uint8Array(w * h), surface: new Int16Array(w).fill(24), player: { x: 80, y: 60 } };
  assert.equal(localOffset(mine), 0);
  const put = (x, y, id) => { mine.mat[y * w + x] = idx(id); };
  for (let x = 70; x < 90; x++) for (let y = 40; y < 70; y++) put(x, y, 'glacierIce');       // a solid block with the player inside a hollow
  for (let x = 78; x < 83; x++) for (let y = 52; y < 61; y++) mine.mat[y * w + x] = 0;
  assert.equal(localOffset(mine), CLIMATE.nearCold, 'ice around a cave');
  for (let x = 70; x < 90; x++) for (let y = 40; y < 70; y++) if (mine.mat[y * w + x]) put(x, y, 'granite');
  assert.equal(localOffset(mine), 0, 'rock only');
  put(79, 55, 'snow'); assert.equal(localOffset(mine), CLIMATE.nearCold, 'snow too');
  put(81, 55, 'ember'); assert.equal(localOffset(mine), CLIMATE.nearHot, 'heat wins');
  // buried: the player far from open air next to the ice
  const m2 = { w, h, mat: new Uint8Array(w * h).fill(idx('granite')), surface: new Int16Array(w).fill(24), player: { x: 80, y: 60 } }; m2.mat[56 * w + 80] = idx('glacierIce');
  assert.equal(localOffset(m2), 0, 'a buried cell does not radiate');
});

test('climate in a real fells zone: -8 C at the zone top, -0.6 per m below it, the zone info comes from the plan; a list without fells stays home rock', () => {
  const mine = rockMine(777, ['bog', 'fells']), plan = createZonePlan(777, W, ['bog', 'fells']);
  let found = null;
  for (let y = 40; y < mine.h - 10 && !found; y += 2) for (let x = 5; x < W - 5; x += 3) { const z = zoneRelAt(plan, x, y); if (z && z.kind === 'fells' && z.rel === 0) { found = { x, y }; break; } }
  assert.ok(found, 'a fells zone top cell');
  assert.deepEqual(zoneInfo(mine, found.x, found.y), { kind: 'fells', rel: 0 });
  assert.equal(tempAt(mine, 5, zoneInfo(mine, found.x, found.y)), -8); assert.equal(levelAt(-8).cold, 1);
  assert.ok(Math.abs(tempAt(mine, 30, { kind: 'fells', rel: 4 * 20 }) - -20) < 1e-9, '20 m below the top: -20');
  assert.equal(levelAt(-15).cold, 2); assert.equal(levelAt(-25).cold, 3); assert.equal(tempAt(mine, 500, { kind: 'fells', rel: 4 * 500 }), CLIMATE.coldFloor);
  const home = rockMine(777, ['bog', 'karst']); home.player.y = 24 + 4 * 60; assert.ok(climateHere(home, newGame(1)).cold === 0, 'no fells zone: no cold');
});

test('acceptance: digging scheelite at 50 m in a fells zone without cold gear is slow but possible (numbers)', () => {
  const state = newGame(1); assert.equal(state.player.gear.cold, 0);
  const rows = [];
  for (const seed of [...SEEDS, 5, 6, 7]) {
    const mine = rockMine(seed, ['fells']), plan = createZonePlan(seed, W, ['fells']);
    let n = 0;
    for (let y = 0; y < mine.h && n < 4; y++) for (let x = 0; x < W && n < 4; x++) {
      if (mine.mat[y * W + x] !== idx('scheelite')) continue;
      const d = (y - mine.surface[x]) / 4; if (d < 45 || d > 60) continue;
      const z = zoneRelAt(plan, x, y); assert.equal(z && z.kind, 'fells', 'scheelite sits in a fells zone');
      // stand in the pocket's cell: the climate there (buried rock, no ice next to the player). With a cave next to glacier ice the offset is -10 C more (computed below).
      stand(mine, x, y); mine.player.heatE = 0; mine.player.coldE = 0; mine.player.clk = 0;
      let k = 0; for (; k < 400 * 60 && (mine.player.coldE || 0) < 1; k++) exposureTick(mine, state, 1 / 60);
      const p = mine.player, lvl = p.coldLvl, T = p.temp, tFull = k / 60, iceLvl = levelAt(T + CLIMATE.nearCold).cold;
      assert.ok(lvl >= 1 && lvl <= 2, 'cold level at a scheelite pocket: ' + lvl + ' at ' + T + ' C');
      assert.ok(iceLvl >= lvl && iceLvl <= 3, 'next to exposed ice at most level 3 (jam only possible there)');
      assert.ok(p.expJam === null || p.expJam === undefined, 'no tool jam in the rock itself (jam needs effective level 3)');
      assert.ok(p.toolMul >= CLIMATE.tool[1] - 1e-9, 'tool multiplier at a full meter ' + p.toolMul);
      rows.push({ seed, d: Math.round(d), rel: z.rel, T: Math.round(T * 10) / 10, level: lvl, secondsToFull: Math.round(tFull), toolMulFull: p.toolMul, moveMulFull: p.moveMul, withIce: { level: iceLvl, secondsToFull: secondsToFull(iceLvl), toolMulFull: CLIMATE.tool[iceLvl - 1] } });
      n++;
    }
  }
  assert.ok(rows.length >= 6, 'enough scheelite cells at 45-60 m: ' + rows.length);
  console.log('# acceptance (no cold gear, scheelite 45-60 m, fells zone): ' + JSON.stringify(rows.slice(0, 6)));
  // structural bound: the zone is at most ~32 m tall below the top, so the rock is never colder than -27 C (L3) and next to ice at most L4 (cold gear tier 3 covers L3)
  assert.equal(levelAt(tempAt({}, 60, { kind: 'fells', rel: 4 * 32 })).cold, 3); assert.equal(levelAt(tempAt({}, 60, { kind: 'fells', rel: 4 * 32 }) + CLIMATE.nearCold).cold, 4);
  assert.equal(secondsToFull(1), 90); assert.equal(secondsToFull(2), 45); assert.equal(CLIMATE.tool[0], 0.62); assert.equal(CLIMATE.tool[1], 0.40);
});

// ---------------------------------------------------------------- map
test('map: hexAtFull and the frozen fixtures are untouched; the fells layer only changes home hexes without a find', () => {
  let n = 0, fells = 0, dep = 0, site = 0;
  for (const seed of [5, 7, 12345]) for (const h of within(0, 0, 40)) {
    const x = hexAtFells(seed, h.q, h.r), f = hexAtFull(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); n++;
    assert.equal(x.terrain, f.terrain); assert.equal(x.passable, f.passable);
    if (x.biome !== f.biome || JSON.stringify(x.disc) !== JSON.stringify(f.disc)) {
      assert.equal(f.biome, 'home', 'only home hexes become fells'); assert.equal(f.disc, null, 'only hexes without a find'); assert.equal(x.biome, 'fells'); fells++;
      if (x.disc) { if (x.disc.type === 'deposit') { dep++; assert.equal(x.disc.mat, idx('scheelite')); assert.ok(distance(h, HOME) >= 13); } else { site++; assert.deepEqual(x.disc, { type: 'biome', biome: 'fells' }); } }
    }
    // hexAtFull still equals the frozen phase-2 map where it ever did (terrain, passable, every earlier find, every older tint)
    assert.equal(f.terrain, fz.terrain); assert.equal(f.passable, fz.passable);
    if (fz.disc) assert.deepEqual(f.disc, fz.disc);
    if (f.biome !== 'volcanic') assert.equal(f.biome, fz.biome);
  }
  for (const seed of [5, 7]) for (const h of within(0, 0, 30)) { const o = frozenV6(seed, h.q, h.r), f = hexAtFull(seed, h.q, h.r); assert.equal(o.terrain, f.terrain); if (o.disc) assert.deepEqual(f.disc, o.disc); }
  assert.ok(fells > 100 && dep > 10 && site >= 2, `fells hexes ${fells}, deposits ${dep}, sites ${site}`);
});

test('fells site: distance 12-18, reachable over passable hexes, a free home hex, no find of the older layers; regions from distance 10 near mountains', () => {
  let near = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const s = fellsSite(seed); assert.ok(s, 'site for ' + seed);
    const d = distance(s, HOME); assert.ok(d >= BIOME_SITE_RANGE.fells[0] && d <= BIOME_SITE_RANGE.fells[1], 'distance ' + d);
    assert.deepEqual(fellsSite(seed), s, 'deterministic');
    assert.equal(biomeAt(seed, s.q, s.r), 'home'); assert.equal(hexAtFull(seed, s.q, s.r).disc, null, 'no find under it in hexAtFull');
    const x = hexAtFells(seed, s.q, s.r); assert.deepEqual(x.disc, { type: 'biome', biome: 'fells' }); assert.equal(x.biome, 'fells'); assert.ok(x.passable);
    const p = path(seed, HOME, s); assert.ok(p.length >= d && p.length < d * 2.4, 'path ' + p.length); assert.deepEqual(p[p.length - 1], s);
    for (const h of within(s.q, s.r, 2)) if (distance(h, HOME) >= FELLS_MIN_D) { const y = hexAtFells(seed, h.q, h.r); assert.ok(y.biome === 'fells' || y.disc || y.biome !== 'home', 'site region'); }
    for (const h of within(0, 0, 40)) if (hexAtFells(seed, h.q, h.r).biome === 'fells') assert.ok(distance(h, HOME) >= FELLS_MIN_D);
    if (hexAtFull(seed, s.q, s.r).terrain !== 'mountain') near++;
  }
  assert.equal(near, 40);
});

test('cold cache guarantee: one new cold cache within 4 hexes of the fells site, reachable, never on the site; the heat cache of every seed is unchanged', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = fellsSite(seed), c = cacheSites(seed);
    assert.ok(c.heat, 'heat cache stays'); assert.ok(c.cold, 'cold cache for ' + seed);
    assert.ok(distance(c.cold, s) <= CACHE_COLD_NEAR && !(c.cold.q === s.q && c.cold.r === s.r), 'within 4 of the site, not on it');
    assert.ok(distance(c.cold, HOME) >= 10);
    assert.deepEqual(hexAtFull(seed, c.cold.q, c.cold.r).disc, { type: 'cache', kind: 'cold' }); assert.deepEqual(hexAtFells(seed, c.cold.q, c.cold.r).disc, { type: 'cache', kind: 'cold' });
    assert.notEqual(hexAtFull(seed, c.cold.q, c.cold.r).biome, 'volcanic');
    const p = path(seed, HOME, c.cold); assert.ok(p.length >= 1 && p.length < distance(c.cold, HOME) * 2.4 + 1, 'reachable: path ' + p.length); assert.deepEqual(p[p.length - 1], c.cold);
    assert.deepEqual(hexAtFull(seed, c.heat.q, c.heat.r).disc, { type: 'cache', kind: 'heat' });
    assert.ok(!(c.heat.q === c.cold.q && c.heat.r === c.cold.r));
  }
});

test('claiming the fells site adds fells to the claimed biomes, the zone toggles and new mines; scheelite is a deposit the player can claim (unlocks it only for mines with a fells zone)', () => {
  const seed = 12345, st = newGame(seed), s = fellsSite(seed);
  assert.deepEqual(zoneChoices(st), []);
  assert.equal(claimBiome(st, s.q, s.r).reason, 'notHere');
  st.map.pos = { q: s.q, r: s.r };
  const r = claimBiome(st, s.q, s.r); assert.deepEqual([r.ok, r.biome], [true, 'fells']);
  assert.deepEqual(st.map.biomes, ['fells']); assert.deepEqual(zoneChoices(st), ['fells']); assert.deepEqual(zonesFor(st), ['fells']);
  assert.equal(claimBiome(st, s.q, s.r).reason, 'claimed');
  pinNewMine(st, 4242, {}); assert.deepEqual(st.mine.zones, ['fells']);
  // the chip shows up in the "Uusi kaivos" toggles
  assert.ok(BIOME_IDS.includes('fells') && BIOME_SITE_RANGE.fells && t['mine.biome.fells'] === 'Tunturi', 'the nextMine chips loop over BIOME_IDS with the site range as the hint');
  // stepping onto the site gives the biome event
  const st2 = newGame(seed), nb = within(s.q, s.r, 1).find((h) => (h.q !== s.q || h.r !== s.r) && hexAtFells(seed, h.q, h.r).passable); st2.player.steps = 5; st2.map.pos = { q: nb.q, r: nb.r };
  const ev = stepTo(st2, s); assert.ok(ev.some((e) => e.type === 'biome' && e.biome === 'fells'));
  // a scheelite deposit
  const dh = within(0, 0, 40).find((h) => { const x = hexAtFells(seed, h.q, h.r); return x.disc && x.disc.type === 'deposit' && x.disc.mat === idx('scheelite'); }); assert.ok(dh);
  const st3 = newGame(seed); st3.map.pos = dh; const c = claim(st3, dh.q, dh.r); assert.ok(c.ok && c.claim.mat === idx('scheelite'));
  assert.ok(isUnlocked(st3, idx('scheelite')));
  st3.map.biomes = ['fells']; pinNewMine(st3, 99, {}); assert.ok(st3.mine.unlocked.includes(idx('scheelite')));
  const st4 = newGame(seed); st4.map.pos = dh; claim(st4, dh.q, dh.r); pinNewMine(st4, 99, {}); assert.ok(!st4.mine.unlocked.includes(idx('scheelite')), 'no fells zone, no scheelite unlock');
});

test('scheelite only in fells zones when unlocked: a mine pinned from the claims has it in the fells zone and nowhere else', async () => {
  const seed = 12345, st = newGame(seed), dh = within(0, 0, 40).find((h) => { const x = hexAtFells(seed, h.q, h.r); return x.disc && x.disc.type === 'deposit' && x.disc.mat === idx('scheelite'); });
  st.map.pos = dh; claim(st, dh.q, dh.r); st.map.biomes = ['bog', 'fells'];
  pinNewMine(st, 777, {});
  assert.deepEqual(st.mine.zones, ['bog', 'fells']);
  const m = await createMine({ seed: 777, boosts: st.mine.boosts, unlocked: st.mine.unlocked, w: W, h: heightFor(130), genVersion: 6, zones: st.mine.zones, deposits: st.mine.deposits, features: st.mine.features });
  const plan = createZonePlan(777, W, st.mine.zones); let inF = 0, bad = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < W; x++) if (m.mat[y * W + x] === idx('scheelite')) { const z = zoneRelAt(plan, x, y); if (z && z.kind === 'fells') inF++; else bad++; }
  assert.ok(inF > 0 && bad === 0, `scheelite in fells ${inF}, elsewhere ${bad}`);
});
