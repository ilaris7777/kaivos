// Kartta 2 (K2), the needed-minerals rule (user's condition, plan Q4): every mineral that something important consumes, where it can be obtained, and by when it must be reachable.
// Derived from the live data (upgrade lines, elevator kit, gadget minerals, the material list) so a new upgrade is picked up without editing this file; the planned late sinks
// (phase 5) are listed in PLANNED below. Pure: no state.
import { LINES, TOOL_LINES, WORKSHOP_LINES, maxLevelOf } from '../../shop/data/upgrades.js';
import { ELEV } from '../../mine/model/elevator.js';
import { GADGET_MATS, upgradeTable } from '../../shop/model/economy.js';
import { MATERIALS, MAT_INDEX, matBiome } from '../../mine/data/materials.js';
import { DEPOSIT_MATS, DEPOSIT_MATS_NEW, DEPOSIT_MATS_ANY, DEPOSIT_MATS_BIOME, RINGS, P_NEW, CHANCE, CHANCE2 } from './discoveries.js';
import { FEATURES } from '../../mine/data/features.js';

/** By-when windows, in continent hexes from home (islands: ring = ceil(d / RING_D)). early = upgrade tiers 1-2 and the elevator, mid = tier 3 and the tool lines, late = Timanttikärki and the museum. */
export const STAGE_D = { early: 15, mid: 30, late: 50 };
export const RING_D = 6.4;                       // d 45 = ring 7 (the plan's two guarantee numbers)
export const PASSABLE_SHARE = 0.75;              // rough share of passable hexes (the harness measures it per generator)
export const MIN_EXPECTED = 1.5;                 // fewer expected random finds within the window = a warning (the rule itself is about biomes)
/** Extra hexes after the first site of a biome before the mineral itself is there (diamond: the guaranteed pipe lies within 3 of the first volcanic site). */
export const SITE_EXTRA_D = { diamond: 3, kimberlite: 3 };

/** Planned sinks that are not in the code yet. (Chunk 10's Timanttikärki diamonds + topaz are live now: they come from WORKSHOP_LINES below.) */
export const PLANNED = [];
/** The Mestaripaja lines (chunk 10) are late sinks: a workshop lies at distance 12 or more and the lines open one per claimed workshop. */
export const WORKSHOP_STAGE = 'late';

const STAGE_ORDER = ['early', 'mid', 'late'];
const earlier = (a, b) => (STAGE_ORDER.indexOf(a) <= STAGE_ORDER.indexOf(b) ? a : b);

const bandLabel = (line, c) => `${line} ${c.band}-${Math.min(maxLevelOf(line), c.band + 4)}`;
/** The key slots of the 50-level ladder: [{ by, stage, options: [[mineral id]] }], one per line and 5-level band (the level-50 diamond slot apart). A slot is paid with ONE of its options,
 *  so it is satisfied when ONE option is reachable at its stage (neededCheck.js); the options are in the shop's list order (primary, substitutes, safety net). */
export function neededSlots() {
  const out = new Map();
  for (const [line, rows] of Object.entries(upgradeTable())) for (const c of rows) c.slots.forEach((sl, j) => {
    const by = bandLabel(line, c) + (j ? ' L50 legendary' : '');
    if (!out.has(by)) out.set(by, { by, stage: sl.stage, options: sl.options.map((o) => [MATERIALS[o.id].id]) });
  });
  return [...out.values()];
}

/** Every needed mineral: [{ mat, stage (the earliest), by: [labels] }], sorted by stage then name. */
export function neededMinerals() {
  const out = new Map();
  const add = (mat, by, stage) => {
    if (!mat || !MAT_INDEX.hasOwnProperty(mat)) return;
    const e = out.get(mat) || { mat, stage, by: [] };
    e.stage = earlier(e.stage, stage);
    if (!e.by.includes(by)) e.by.push(by);
    out.set(mat, e);
  };
  for (const [line, d] of Object.entries(LINES)) d.tiers.forEach((t, i) => { const st = i < 2 ? 'early' : 'mid'; add(t.main, `${line} T${i + 1}`, st); add(t.second, `${line} T${i + 1}`, st); });
  for (const [line, d] of Object.entries(TOOL_LINES)) add(d.main, line, 'mid');
  for (const [line, rows] of Object.entries(upgradeTable())) for (const c of rows) {   // the 50-level ladder: its fixed (bulk) minerals, at the stage of their band
    if (!c.slots.length) continue;
    for (const id of Object.keys(c.mats)) add(MATERIALS[id].id, bandLabel(line, c), c.stage);
  }
  for (const m of Object.keys(ELEV.price)) if (m !== 'money') add(m, 'hissi', 'early');
  for (const m of Object.keys(GADGET_MATS)) add(m, 'varuste', 'mid');
  for (const [line, d] of Object.entries(WORKSHOP_LINES)) for (const m of d.mats) add(m.id, line + ' (Mestaripaja)', WORKSHOP_STAGE);
  for (const p of PLANNED) add(p.mat, p.by, p.stage);
  for (const m of MATERIALS) if (m.price > 0) add(m.id, 'museo', 'late');   // the museum takes every sellable mineral, filler included (= museum.js SPECIMENS)
  return [...out.values()].sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage) || a.mat.localeCompare(b.mat));
}

/** Where a mineral can be obtained: { via: 'rock' | 'deposit' | 'geode' | 'special' | 'biome', biomes: null | [ids] (the only biomes that can give it), guaranteed?: true }.
 *  rock = a Common mineral of every mine (no unlock); deposit = map deposits of any biome (claim = unlock); biome = only inside the named biomes (deposit or vein). */
export function sourceOf(mat) {
  const i = MAT_INDEX[mat], m = MATERIALS[i];
  // Common minerals without a biome or structure tie need no unlock (gen.js needsUnlock): they are in every mine (coal, schist, chalk, ...). Guarantee 1 places only ONE of
  // iron / copper, so neither of them is marked guaranteed: both get the expected-finds check like tin and quartz.
  if (m.rarity === 'Common' && !matBiome(m) && !m.struct) return { via: 'rock', biomes: null };
  const anyList = [DEPOSIT_MATS, DEPOSIT_MATS_NEW].some((L) => Object.values(L).some((a) => a.includes(mat))) || DEPOSIT_MATS_ANY.includes(mat);
  if (anyList) return { via: 'deposit', biomes: null };
  const inB = Object.keys(DEPOSIT_MATS_BIOME).filter((b) => DEPOSIT_MATS_BIOME[b].some((e) => e.mat === mat));
  if (inB.length) return { via: 'biome', biomes: inB };
  if (FEATURES.LINING.some((l) => l.id === mat)) return { via: 'geode', biomes: null };
  if (mat === 'diamond' || mat === 'kimberlite') return { via: 'biome', biomes: ['volcanic'] };   // kimberlite pipes lie on volcanic hexes (guarantee 5)
  if (mat === 'ancient') return { via: 'special', biomes: null };                  // ancient maps and treasure chambers
  const b = matBiome(m);
  if (b) return { via: 'biome', biomes: [b] };
  return { via: 'rock', biomes: null };                                            // Common (and free) minerals
}

/** Expected deposits of a mineral per hex at distance d, before the density multiplier (the v1 deposit roll: rarity weight per ring x list share, lead / zinc their own roll). */
export function depositRate(mat, d) {
  if (DEPOSIT_MATS_ANY.includes(mat)) return d >= 3 ? (CHANCE2.leadZinc / DEPOSIT_MATS_ANY.length) : 0;
  const rg = RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1], tot = rg.rarity[0] + rg.rarity[1] + rg.rarity[2];
  let p = 0;
  ['Common', 'Uncommon', 'Rare'].forEach((r, ri) => {
    for (const [L, share] of [[DEPOSIT_MATS, 1 - P_NEW / 100], [DEPOSIT_MATS_NEW, P_NEW / 100]]) {
      const list = L[r]; if (list.includes(mat)) p += (rg.rarity[ri] / tot) * share * (list.filter((x) => x === mat).length / list.length);
    }
  });
  return CHANCE.deposit * p;
}
