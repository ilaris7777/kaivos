// Kartta 2 (K2): the needed-minerals check. neededMineralsReachable(recipe) -> { ok, violations, warnings, rows }.
//   violation: a needed mineral that only a biome can give, where the biome is scarce in THIS recipe (or, with recipe = null, may be made scarce at all) and the guaranteed reach of the biome
//              (guarantee 6: every biome by d 45 / ring 7, plus the mineral's own extra) lies after the stage the mineral is needed by.
//   warning:  a mineral that comes from random finds only and is expected fewer than MIN_EXPECTED times within its window at this recipe's density (K3 / K4 sample the real hexes).
import { neededMinerals, neededSlots, sourceOf, depositRate, STAGE_D, RING_D, PASSABLE_SHARE, MIN_EXPECTED, SITE_EXTRA_D } from '../data/neededMinerals.js';
import { BASE_CHANCE, DENSITY, THEMES } from '../data/mapv2.js';

const GUARANTEE_D = { continent: 45, islands: 7 * RING_D };
/** The lowest density a recipe can roll for a category: the rolled floor times the smallest theme multiplier, clamped (Köyhä: deposit 0.4 x 0.55 = 0.22). */
const minDensity = (cat) => Math.min(DENSITY.final[1], Math.max(DENSITY.final[0], DENSITY.range[0] * Math.min(1, ...THEMES.map((t) => (t.density && t.density[cat]) || 1))));
const sum = (D, f) => { let s = 0; for (let d = 1; d <= D; d++) s += 6 * d * f(d); return s; };

/** The verdict rows of every needed mineral for a recipe (or, recipe = null, for the worst case: any biome may be scarce, density at its minimum, themes included).
 *  Key slots of the 50-level ladder (opts.slots, default neededSlots()) are satisfied when ONE of their options passes: a slot that has none is a violation { slot: true }.
 *  opts.strict: the strict reading of the user rule - a geode / ancient / biome mineral does not count before the late stage (the slot then needs a deposit or rock option or the safety net). */
export function neededMineralsReachable(recipe = null, needs = neededMinerals(), opts = {}) {
  const type = recipe ? recipe.type : 'continent', rows = [], violations = [], warnings = [];
  const rowOf = (mat, stage, by) => {
    const src = sourceOf(mat), window = STAGE_D[stage];
    const row = { mat, stage, by, via: src.via, biomes: src.biomes, window, reach: 0, expected: null, verdict: 'ok' };
    if (src.biomes) {
      row.reach = GUARANTEE_D[type] + (SITE_EXTRA_D[mat] || 0);
      const atRisk = recipe ? src.biomes.every((b) => recipe.scarce.includes(b)) : true;
      if (atRisk && row.reach > window) row.verdict = 'VIOLATION';
      else if (row.reach > window) row.verdict = 'luck';                       // only violated when the biome happens to be scarce (never reached here)
      else row.verdict = 'ok (guarantee)';
    } else if (src.via === 'deposit' && !src.guaranteed) {
      const dens = recipe ? recipe.density.deposit : minDensity('deposit');
      row.expected = sum(window, (d) => depositRate(mat, d)) * PASSABLE_SHARE * dens;
      if (row.expected < MIN_EXPECTED) row.verdict = 'WARN (few finds)';
    } else if (src.via === 'geode') {
      const dens = recipe ? recipe.density.geode : minDensity('geode');
      row.expected = sum(window, () => BASE_CHANCE.geode) * PASSABLE_SHARE * dens;
      if (row.expected < MIN_EXPECTED) row.verdict = 'WARN (few finds)';
    }
    return row;
  };
  for (const n of needs) {
    const row = rowOf(n.mat, n.stage, n.by.join(', '));
    if (row.verdict === 'VIOLATION') violations.push({ mat: n.mat, stage: n.stage, by: row.by, biomes: row.biomes, reach: row.reach, window: row.window });
    else if (row.verdict.startsWith('WARN')) warnings.push({ mat: n.mat, stage: n.stage, expected: row.expected, window: row.window });
    rows.push(row);
  }
  const slots = [];
  for (const sl of opts.slots === undefined ? neededSlots() : opts.slots) {
    const bad = (row) => row.verdict === 'VIOLATION' || (!!opts.strict && sl.stage !== 'late' && (row.via === 'geode' || row.via === 'special' || !!row.biomes));
    const pass = sl.options.findIndex((o) => o.some((m) => !bad(rowOf(m, sl.stage, sl.by))));
    slots.push({ by: sl.by, stage: sl.stage, pass, ok: pass >= 0 });
    if (pass < 0) violations.push({ slot: true, by: sl.by, stage: sl.stage, options: sl.options.map((o) => o.join('+')) });
  }
  return { ok: violations.length === 0, violations, warnings, rows, slots };
}
