// Kartta 2, K2: the world recipe (js/map/model/recipe.js) and the needed-minerals rule (data/neededMinerals.js, model/neededCheck.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { neededMinerals, sourceOf } from '../js/map/data/neededMinerals.js';
import { BIOMES_V2, DENSITY, DENSITY_CATS, THEMES, TERRAIN_V2, SCARCE, JITTER, QUALITY_SHIFT, STYLES, HOME_SHARE, HOME_SHARE_MIN } from '../js/map/data/mapv2.js';

const seeds = (n) => Array.from({ length: n }, (_, i) => ((i + 1) * 2654435761) >>> 0);
const S1000 = seeds(1000);

test('recipe is deterministic per seed and code, and differs between seeds and map types', () => {
  for (const s of seeds(50)) for (const code of [2, 3]) assert.deepEqual(worldRecipe(s, code), JSON.parse(JSON.stringify(worldRecipe(s, code))));
  // a fresh computation (cache cleared by flooding it) gives the same values
  const a = JSON.stringify(worldRecipe(12345, 3));
  for (const s of seeds(100)) worldRecipe(s, 3);
  assert.equal(JSON.stringify(worldRecipe(12345, 3)), a);
  assert.notEqual(JSON.stringify(worldRecipe(12345, 2)), a);
  assert.notEqual(JSON.stringify(worldRecipe(12346, 3)), a);
  assert.equal(worldRecipe(7, 2).type, 'islands'); assert.equal(worldRecipe(7, 3).type, 'continent');
});

test('every rolled number stays inside its clamp', () => {
  for (const code of [2, 3]) for (const s of S1000) {
    const r = worldRecipe(s, code);
    for (const c of DENSITY_CATS) assert.ok(r.density[c] >= DENSITY.final[0] && r.density[c] <= DENSITY.final[1], `${c} ${r.density[c]}`);
    if (!r.theme) for (const c of DENSITY_CATS) assert.ok(r.density[c] >= DENSITY.range[0] && r.density[c] <= DENSITY.range[1]);
    assert.ok(r.terrain.lake >= TERRAIN_V2.clamp.lake[0] && r.terrain.lake <= TERRAIN_V2.clamp.lake[1]);
    assert.ok(r.terrain.mountain >= TERRAIN_V2.clamp.mountain[0] && r.terrain.mountain <= TERRAIN_V2.clamp.mountain[1]);
    assert.ok(r.homeShare >= HOME_SHARE_MIN && r.homeShare <= 1);
    assert.ok(r.qualityShift >= QUALITY_SHIFT.clamp[0] && r.qualityShift <= QUALITY_SHIFT.clamp[1]);
    for (const k of JITTER.keys) assert.ok(Number.isInteger(r.jitter[k]) && Math.abs(r.jitter[k]) <= JITTER.range);
    for (const g of ['deposit', 'special']) assert.ok(STYLES.includes(r.style[g]));
    if (code === 2) { assert.ok(r.spacing >= 12 && r.spacing <= 16); assert.ok(r.radiusShift >= -1 && r.radiusShift <= 1); } else assert.ok(r.cell >= 5 && r.cell <= 11);
    for (const b of BIOMES_V2) assert.ok(Number.isFinite(r.biomeW[b]) && r.biomeW[b] >= 0);
  }
});

test('theme rate is 20 % +- 4 over 1 000 seeds, for both map types, and every theme occurs', () => {
  for (const code of [2, 3]) {
    const rs = S1000.map((s) => worldRecipe(s, code)), n = rs.filter((r) => r.theme).length;
    assert.ok(n >= 160 && n <= 240, `themes ${n}/1000 for code ${code}`);
    for (const t of THEMES) assert.ok(rs.some((r) => r.theme && r.theme.id === t.id), t.id);
    assert.ok(rs.filter((r) => r.theme).every((r) => typeof r.theme.name === 'string' && r.theme.name.length > 3));
  }
  assert.equal(worldRecipe(1, 2).theme === null || worldRecipe(1, 2).theme.name.length > 0, true);
});

test('at least 3 biomes are never scarce; scarce biomes carry no weight; a theme biome is never scarce', () => {
  let someScarce = 0;
  for (const code of [2, 3]) for (const s of S1000) {
    const r = worldRecipe(s, code);
    assert.ok(BIOMES_V2.length - r.scarce.length >= SCARCE.minPresent);
    for (const b of BIOMES_V2) assert.equal(r.biomeW[b] === 0, r.scarce.includes(b));
    if (r.scarce.length) someScarce++;
    if (r.theme) { const t = THEMES.find((x) => x.id === r.theme.id); for (const b of Object.keys(t.biome || {})) assert.ok(!r.scarce.includes(b), b); }
  }
  assert.ok(someScarce > 600, 'scarce biomes actually happen: ' + someScarce);   // ~1 - 0.85^7 = 68 % of the maps
});

test('needed minerals: the list covers the upgrade, elevator and planned sinks, each with a known source', () => {
  const need = new Map(neededMinerals().map((n) => [n.mat, n]));
  for (const m of ['coal', 'iron', 'copper', 'tin', 'quartz', 'slate', 'garnet', 'soapstone', 'gold', 'malachite', 'lead', 'zinc', 'diamond', 'topaz']) assert.ok(need.has(m), m);
  assert.equal(need.get('iron').stage, 'early'); assert.equal(need.get('slate').stage, 'mid'); assert.equal(need.get('diamond').stage, 'late');
  for (const n of need.values()) assert.ok(['rock', 'deposit', 'geode', 'special', 'biome'].includes(sourceOf(n.mat).via), n.mat);
});

test('needed minerals: no early or mid need is obtainable only in a biome (worst case: any biome scarce)', () => {
  const w = neededMineralsReachable(null);
  assert.deepEqual(w.violations, []);
  for (const r of w.rows) if (r.stage !== 'late') assert.equal(r.biomes, null, r.mat + ' is biome-bound but needed before late');
});

test('needed minerals: the check passes for every recipe of 1 000 seeds, both map types', () => {
  for (const code of [2, 3]) for (const s of S1000) {
    const v = neededMineralsReachable(worldRecipe(s, code));
    assert.deepEqual(v.violations, [], `seed ${s} code ${code}`);
  }
});

test('needed minerals: the check does detect a violation (a made-up early need of a desert mineral)', () => {
  const fake = [{ mat: 'opal', stage: 'mid', by: ['test'] }, { mat: 'iron', stage: 'early', by: ['test'] }];
  assert.equal(neededMineralsReachable(null, fake).ok, false);
  const scarceDesert = S1000.map((s) => worldRecipe(s, 3)).find((r) => r.scarce.includes('desert'));
  assert.ok(scarceDesert);
  assert.deepEqual(neededMineralsReachable(scarceDesert, fake).violations.map((v) => v.mat), ['opal']);
  const present = S1000.map((s) => worldRecipe(s, 3)).find((r) => !r.scarce.includes('desert'));
  assert.equal(neededMineralsReachable(present, fake).ok, true);   // not scarce here: only a risk, not a violation of this map
});
