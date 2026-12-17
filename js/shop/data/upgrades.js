// Upgrade lines, Depths tier model: per tier a main mineral (and from the 3rd level of the tier a second one at half amount).
// 3 tiers x 5 levels = 15 levels per line. Tiers 1-2 (levels 1-10) as in the MVP.
// Tier 1-2 first-level main amount: [20, 12]; grows x1.32 per level within the tier. Money starts at base and grows x1.3 per level.
//
// TIER 3 ("Porras 3", levels 11-15) needs phase-1 minerals (slate, soapstone, malachite, garnet, gold) and is locked until the player has
// claimed at least one phase-1 mineral on the map (PHASE1_UNLOCK). Costs per line, level step lit = 0..4 inside the tier:
//   money = T3_MONEY[line] x 1.45^lit, rounded to 10 $         (sum of 1.45^lit over lit 0-4 = 12.02)
//   main mineral  = n0 x 1.30^lit  (uncommon mains n0 = 30, rare mains n0 = 8)
//   second mineral (from lit 2) = ceil(main x secondFrac)
// Money per line, levels 11-15 together (rounded per level to 10 $): pickPower 8,410, pickSpeed 7,810, shovelSpeed 6,620, capacity 7,210; all four
// lines 30,050 $ (about 15-18 min of late income, estimate 1,650-2,000 $/min). Mineral mains: pickPower slate + garnet,
// pickSpeed soapstone + gold, shovelSpeed slate + malachite, capacity malachite + gold.
// EFFECT: levels 11-15 are worth less than earlier ones (diminishing): they add EFF_T3 = [0.8, 0.7, 0.6, 0.5, 0.4] effective levels
// (sum 3.0 for 5 levels), so level 15 acts like level 13. Use effLevel(level) wherever a level feeds a formula.
// 50 LEVELS (plan tyokalutasot50.md): levels 16-50 add EFF_TAIL = 0.25 effective levels each, the milestones 20 / 30 / 40 / 50 add EFF_MILESTONE = 1.0. Levels 1-15 of the main lines and
// 1-5 of the tool lines are EXACTLY what they were (money, minerals, effect). Past them the money grows x1.12 per level (main lines) and x1.5 at a milestone, and every
// level asks for a bulk mineral plus ONE key slot (primary mineral + nearest substitutes, see substitutes.js and economy.js upgradeTable()).
import { tuning } from '../../shared/dev/tuning.js';
export const MILESTONES = [20, 30, 40, 50];       // money x1.5, +1.0 effective level, a star on the bar
export const EFF_TAIL = 0.25;
export const EFF_MILESTONE = 1.0;
export const ABS_MAX = 50;                          // the longest line
export const LINES = {
  pickPower:   { name: 'up.pickPower',   maxLevel: 50, per: 0.08, base: 20, tiers: [{ main: 'granite', second: 'gravel' }, { main: 'iron', second: 'tin' }, { main: 'slate', second: 'garnet', n0: 30, secondFrac: 0.15, money: 700 }] },
  pickSpeed:   { name: 'up.pickSpeed',   maxLevel: 50, per: 0.06, base: 25, tiers: [{ main: 'limestone', second: 'clay' }, { main: 'copper', second: 'quartz' }, { main: 'soapstone', second: 'gold', n0: 30, secondFrac: 0.12, money: 650 }] },
  shovelSpeed: { name: 'up.shovelSpeed', maxLevel: 30, per: 0.08, base: 15, tiers: [{ main: 'clay', second: 'sand' }, { main: 'coal', second: 'iron' }, { main: 'slate', second: 'malachite', n0: 30, secondFrac: 0.2, money: 550 }] },
  capacity:    { name: 'up.capacity',    maxLevel: 50, per: 0.10, base: 18, tiers: [{ main: 'soil', second: 'clay' }, { main: 'coal', second: 'copper' }, { main: 'malachite', second: 'gold', n0: 8, secondFrac: 0.3, money: 600 }] },
};
export const TIER_MAIN = [20, 12];
export const LEVELS_PER_TIER = 5;
export const MAX_LEVEL = 15;                   // the length of the ORIGINAL ladder (3 tiers); the lines now go further, see maxLevelOf
export const TIER3_START = 10;                 // level at which tier 3 begins (cost of going 10 -> 11 is tier 3)
export const T3_MONEY_GROWTH = 1.45;
export const T3_MAT_GROWTH = 1.3;
export const PHASE1_UNLOCK = ['gold', 'garnet', 'soapstone', 'slate', 'malachite'];
export const EFF_T3 = [0.8, 0.7, 0.6, 0.5, 0.4];
/** Money of the main lines' level 15 -> 16 and the growth per level after it (x1.5 more at a milestone). */
export const T4_MONEY = { pickPower: 4500, pickSpeed: 4200, shovelSpeed: 3500, capacity: 3900 };
export const T4_GROWTH = 1.12;

/** Index of the purchase's 5-level band: 0 = levels 1-5 ... 9 = levels 46-50 (the shop's "Porras", +1). */
export const tierOf = (level) => Math.min(9, Math.max(0, Math.floor(level / LEVELS_PER_TIER)));
/** Effective level for formulas: full value up to level 10, diminishing returns to 15, then EFF_TAIL per level (EFF_MILESTONE at 20 / 30 / 40 / 50). */
export function effLevel(level) {
  const l = Math.max(0, Math.min(ABS_MAX, Math.floor(Number(level) || 0)));
  let e = Math.min(l, TIER3_START);
  for (let i = 0; i < Math.min(l, MAX_LEVEL) - TIER3_START; i++) e += EFF_T3[i];
  for (let i = MAX_LEVEL + 1; i <= l; i++) e += MILESTONES.includes(i) ? EFF_MILESTONE : EFF_TAIL;
  return e;
}

/** What a line is worth at `level`, for the shop's "nyt X -> seuraava Y" text: { unit: 'pct' | 'kg', value }. Same formulas as dig.js / backpack.js
 *  (pickPower: hit strength x(1 + 0.08 eff); speeds: hit rate x(1/0.94)^eff; capacity: 100 x 1.1^eff), all through effLevel. */
export function effectOf(line, level) {
  const e = effLevel(level);
  if (line === 'pickPower') return { unit: 'pct', value: 100 * (1 + 0.08 * e) };
  if (line === 'capacity') return { unit: 'kg', value: 100 * Math.pow(1.1, e) };
  return { unit: 'pct', value: 100 / Math.pow(0.94, e) };
}

// Tool lines (plan-tools.md T1): owned only with their tool. Levels 1-5: tier-3 formula (money = base x 1.45^lvl, one mineral n0 x 1.3^lvl); past 5 (`tail`): money = tail.money x tail.growth^(lvl-5)
// (x1.5 at a milestone), a bulk mineral and a key slot. The two NEW lines (scanRange, elevSpeed) start from level 0 (`fresh`): money = base x 1.3^lvl, no formula mineral.
export const TOOL_LINES = {
  drillBlade:  { name: 'up.drillBlade',  tool: 'drill',      maxLevel: 50, base: 400,  per: 0.08, main: 'slate',  n0: 30, tail: { money: 2600, growth: 1.10 } },
  drillCool:   { name: 'up.drillCool',   tool: 'drill',      maxLevel: 15, base: 400,  per: 0.12, main: 'lead',   n0: 30, tail: { money: 2600, growth: 1.16 } },
  hammerTank:  { name: 'up.hammerTank',  tool: 'jackhammer', maxLevel: 25, base: 1000, per: 0.20, main: 'zinc',   n0: 30, tail: { money: 6500, growth: 1.10 } },
  hammerWidth: { name: 'up.hammerWidth', tool: 'jackhammer', maxLevel: 15, base: 1000, per: 0.08, main: 'garnet', n0: 8,  tail: { money: 6500, growth: 1.16 } },
  blastRadius: { name: 'up.blastRadius', tool: 'dynamite',   maxLevel: 15, base: 700,  per: 0.6,  main: 'iron',   n0: 30, tail: { money: 4500, growth: 1.16 } },   // +0.6 cells of radius per level to 5, +0.3 after
  blastYield:  { name: 'up.blastYield',  tool: 'dynamite',   maxLevel: 15, base: 700,  per: 0.04, main: 'gold',   n0: 8,  tail: { money: 4500, growth: 1.16 } },   // ore / gem yield 60 % + 4 % per level (80 % at level 5), +1 % after
  hookLen:     { name: 'up.hookLen',     tool: 'hook',       maxLevel: 10, base: 150,  per: 0.15, main: 'copper', n0: 30, tail: { money: 1000, growth: 1.30 } },   // rope 8 m + 1.2 m per level (20 m at level 10)
  scanRange:   { name: 'up.scanRange',   tool: 'scanner',    maxLevel: 10, fresh: true, base: 400,  growth: 1.3 },    // range 12 m + 0.8 m / lvl, cooldown 10 s - 0.4 s / lvl (20 m / 6 s at 10)
  elevSpeed:   { name: 'up.elevSpeed',   tool: 'elevator',   maxLevel: 10, fresh: true, base: 1200, growth: 1.3 },   // cabin 5 m/s + 0.5 m/s / lvl (10 m/s at 10)
  // Kiila ja lekka (phase 5 chunk 12): two short tool lines like the dynamite's. Levels 1-5 on the old tool-line formula (one Uncommon mineral each, quartz / tin: no other tool line's),
  // 6-15 the key-slot ladder (STEPS / BULK below). wedgeDepth = the biggest block a split may free (40 cells + 4 / lvl to 5, +2 after: 80 at 15, the plan's cap; zone blocks are 12 / 34 / 61 cells at q10 / 50 / 90);
  // swingPower = the sledge's power line, x(1 + 0.08 eff) like drillBlade: the crusher's strength and the split's strength against hard deep rock.
  wedgeDepth:  { name: 'up.wedgeDepth',  tool: 'wedge',      maxLevel: 15, base: 250,  per: 4,    main: 'quartz', n0: 30, tail: { money: 1600, growth: 1.16 } },
  swingPower:  { name: 'up.swingPower',  tool: 'wedge',      maxLevel: 15, base: 250,  per: 0.08, main: 'tin',    n0: 30, tail: { money: 1600, growth: 1.16 } },
};
/** First level whose purchase uses the new (key slot) formula: 15 for the main lines, 5 for the tool lines, 0 for the two new lines. */
export const slotStart = (line) => (LINES[line] ? MAX_LEVEL : TOOL_LINES[line] && TOOL_LINES[line].fresh ? 0 : 5);
export const lineDef = (line) => LINES[line] || TOOL_LINES[line] || WORKSHOP_LINES[line] || null;
export const maxLevelOf = (line) => (LINES[line] ? LINES[line].maxLevel : TOOL_LINES[line] ? TOOL_LINES[line].maxLevel : WORKSHOP_LINES[line] ? WORKSHOP_LINES[line].maxLevel : MAX_LEVEL);
/** Every ladder line the game knows, main lines first (the keys a save's upgrades object always has). The Mestaripaja lines (WORKSHOP_LINES, below) are kept apart: they have their own cost rule. */
export const ALL_LINES = [...Object.keys(LINES), ...Object.keys(TOOL_LINES)];

/** The value of a tool line at `level` (plan section 2.1): drillCool = heat rise multiplier, hammerTank / hammerWidth = multipliers, blastRadius = radius (cells), blastYield = share,
 *  hookLen = metres, drillBlade = power multiplier, scanRange = { range (m), cooldown (s) }, elevSpeed = m/s. The level is clamped to the line's maximum. */
export function toolValue(line, level) {
  const l = Math.max(0, Math.min(maxLevelOf(line), Math.floor(Number(level) || 0)));
  const a = Math.min(l, 5), b = Math.max(0, l - 5);
  switch (line) {
    case 'drillCool': return Math.max(0.2, 1 - 0.12 * a - 0.02 * b);
    case 'hammerTank': return 1 + 0.2 * a + 0.1 * b;
    case 'hammerWidth': return 1 + 0.08 * a + 0.04 * b;
    case 'blastRadius': return 8 + 0.6 * a + 0.3 * b;
    case 'blastYield': return 0.6 + 0.04 * a + 0.01 * b;
    case 'hookLen': return 8 + 1.2 * l;
    case 'scanRange': return { range: 12 + 0.8 * l, cooldown: 10 - 0.4 * l };
    case 'elevSpeed': return 5 + 0.5 * l;
    case 'drillBlade': return 1 + 0.08 * effLevel(l);
    case 'wedgeDepth': return 40 + 4 * a + 2 * b;
    case 'swingPower': return 1 + 0.08 * effLevel(l);
  }
  return null;
}
/** What a tool line gives on top of level 0 (radius cells, yield share): for code that has its own base value (tuning.blastRadius). */
export const toolGain = (line, level) => toolValue(line, level) - toolValue(line, 0);
/** What a tool line is worth at `level` for the shop text: { unit: 'pct', value } (heat line: heat rise as % of the base; hookLen: % of the 8 m base);
 *  scanRange: { unit: 'm', value: range, cooldown }; elevSpeed: { unit: 'ms', value }. */
export function toolEffectOf(line, level) {
  const l = Math.max(0, Math.min(maxLevelOf(line), Math.floor(level) || 0));
  if (line === 'blastRadius') return { unit: 'pct', value: 100 * (1 + toolGain(line, l) / tuning.blastRadius) };      // radius as % of the base radius (tuning)
  if (line === 'scanRange') { const v = toolValue(line, l); return { unit: 'm', value: v.range, cooldown: v.cooldown }; }
  if (line === 'elevSpeed') return { unit: 'ms', value: toolValue(line, l) };
  if (line === 'hookLen') return { unit: 'pct', value: 100 * toolValue(line, l) / 8 };
  if (line === 'blastYield') return { unit: 'pct', value: 100 * toolValue(line, l) };
  if (line === 'drillCool') return { unit: 'pct', value: 100 * toolValue(line, l) };
  if (line === 'wedgeDepth') return { unit: 'cells', value: toolValue(line, l) };
  return { unit: 'pct', value: 100 * toolValue(line, l) };
}

// ---- the 50-level ladder (plan section 3): which mineral is the key of each band, how much it is worth, what the bulk mineral is. Mineral ids are strings; economy.js builds the table.
/** Value of a main-line key slot (dollars) at the first level of band 4..10 (levels 16-20 .. 46-50). Inside a band it grows x1.08 per level and x1.5 at a milestone. */
export const BAND_V = { 4: 480, 5: 520, 6: 320, 7: 450, 8: 640, 9: 700, 10: 800 };
/** Value of the diamond slot of level 50 (2 diamonds); the slot's safety net is the Epic option one class lower. */
export const LEGEND_V = 7000;
/** Legendary slot of the level-50 purchase: its own key slot (diamond, or the safety net one class lower). Only these four lines have one. */
export const LEGEND = { pickPower: 'diamond', pickSpeed: 'diamond', capacity: 'diamond', drillBlade: 'diamond' };
/** Bulk amount at the first level of a band by the mineral's rarity (x1.1 per ladder band from band 4, x1.08 per level, x1.5 at a milestone). */
export const BULK_N = { Common: 100, Uncommon: 40, Rare: 8 };
const S = (band, key, V, stage = 'mid', net = false) => ({ band, key, V, stage, net });
/** An early Rare band (bought at 1.5-4 h while today's tier 3 still eats garnet / gold / malachite) always carries the one-class-down net. */
const SE = (band, key, V) => S(band, key, V, 'mid', true);
const L = (band, key) => S(band, key, BAND_V[band], band >= 9 ? 'late' : 'mid');
/** Key step per line and 5-level band (from level 16 / 6 / 1): { band (ladder class), key (primary mineral id), V (value of the slot, $), stage ('early' | 'mid' | 'late' = how sure the substitutes must be), net }.
 *  Themes: pickPower = hard crystals and glass, pickSpeed = light clear gems, capacity = stone and organic finds, shovelSpeed = finds of the soil, drillBlade = metals and tungsten. */
export const STEPS = {
  pickPower:   [L(4, 'silver'),   L(5, 'amethyst'), L(6, 'topaz'),     L(7, 'obsidian'),  L(8, 'topaz'),    L(9, 'obsidian'),  L(10, 'topaz')],
  pickSpeed:   [L(4, 'garnet'),   L(5, 'gold'),     L(6, 'opal'),      L(7, 'topaz'),     L(8, 'opal'),     L(9, 'scheelite'), L(10, 'opal')],
  capacity:    [L(4, 'amber'),    L(5, 'fossil'),   L(6, 'bogoak'),    L(7, 'ancient'),   L(8, 'bogoak'),   L(9, 'ancient'),   L(10, 'bogoak')],
  shovelSpeed: [L(4, 'fluorite'), L(5, 'amber'),    L(6, 'obsidian')],
  drillBlade:  [SE(2, 'malachite', 280), S(3, 'silver', 400), L(4, 'gold'), L(5, 'garnet'), L(6, 'scheelite'), L(7, 'scheelite'), L(8, 'obsidian'), L(9, 'topaz'), L(10, 'scheelite')],
  drillCool:   [SE(2, 'malachite', 300), S(4, 'silver', 480)],
  hammerTank:  [SE(2, 'gold', 330), S(4, 'silver', 480), S(5, 'amethyst', 520), S(6, 'scheelite', 320)],
  hammerWidth: [SE(2, 'fluorite', 330), S(4, 'amethyst', 480)],
  blastRadius: [SE(2, 'garnet', 330), S(4, 'silver', 480)],
  blastYield:  [SE(2, 'malachite', 300), S(4, 'amber', 480)],
  hookLen:     [SE(2, 'silver', 300)],
  scanRange:   [S(1, 'quartz', 72, 'early'), SE(2, 'amethyst', 300)],
  elevSpeed:   [S(1, 'lead', 100, 'early'), SE(2, 'malachite', 300)],   // lead = counterweight; iron / tin / silver stay free for the elevator kit and the elevator chest
  // the wedge lines: no other tool line has the same primary (or bulk) in the same band
  wedgeDepth:  [SE(2, 'fossil', 300), S(4, 'fluorite', 480)],           // splitting rock along its seams: the fossils it frees, then fluorite (the mineral with a perfect cleavage)
  swingPower:  [SE(2, 'amber', 300), S(4, 'gold', 480)],                // the sledge: an amber-inlaid haft, then a gold-banded head
};
/** Bulk mineral per line and band (the 'early' bands of the new lines have none: today's tiers 1-2 already eat the Common stone then). Spread so one band's lines dig different rocks. */
export const BULK = {
  pickPower:   ['slate', 'lead', 'basalt', 'basalt', 'granite', 'ember', 'ember'],
  pickSpeed:   ['soapstone', 'zinc', 'granite', 'slate', 'basalt', 'basalt', 'ember'],
  capacity:    ['zinc', 'soapstone', 'schist', 'limestone', 'schist', 'basalt', 'basalt'],
  shovelSpeed: ['chalk', 'limestone', 'gravel'],
  drillBlade:  ['tin', 'iron', 'lead', 'zinc', 'iron', 'copper', 'basalt', 'ember', 'ember'],
  drillCool: ['lead', 'copper'], hammerTank: ['zinc', 'iron', 'lead', 'basalt'], hammerWidth: ['slate', 'soapstone'], blastRadius: ['iron', 'zinc'], blastYield: ['copper', 'lead'],
  hookLen: ['copper'], scanRange: ['chalk', 'tin'], elevSpeed: ['gravel', 'copper'],
  wedgeDepth: ['schist', 'limestone'], swingPower: ['granite', 'chalk'],
};

// ---- Mestaripaja (master workshop) lines, phase 5 chunk 10. Each claimed workshop on the map unlocks the NEXT line in WORKSHOP_ORDER (fixed order, one per workshop).
// Costs: money = base x growth^lvl (rounded to 10 $) + per-level minerals n0 x matGrowth^lvl (rounded, at least 1), taken from storage first, then the backpack (economy.buyUpgrade).
//   diamondTip (Timanttikärki): pickaxe AND jackhammer hit strength x(1 + 0.10 lvl) against gem and ore cells only (stone / soil unchanged: no power creep against the hardness cap).
//     5 levels; 4 000 $ x 1.45^lvl (4 000 / 5 800 / 8 410 / 12 190 / 17 680 = 48 080 $) + diamonds 1 / 1 / 2 / 2 / 3 (9) + topaz 6 / 8 / 10 / 13 / 17 (54).
//   glint (Kimallus): Rare-and-better cells within 4 / 7 / 10 m glint through the fog and the darkness (never revealed). 3 levels; 6 000 $ x 1.5^lvl + amethyst 10 x 1.3^lvl + gold 15 x 1.3^lvl.
//   beam (Valokeila): lamp-ray reach 28 -> 40 cells (+3 per level; the plan said 20 -> 32 when the ray was 20 long, it is 28 today, so +12 cells / +43 %). 4 levels; 3 000 $ x 1.45^lvl
//     + quartz 40 x 1.3^lvl (lens) + silver 10 x 1.3^lvl (reflector).
export const WORKSHOP_ORDER = ['diamondTip', 'glint', 'beam'];
export const WORKSHOP_LINES = {
  diamondTip: { name: 'up.diamondTip', workshop: true, maxLevel: 5, base: 4000, growth: 1.45, mats: [{ id: 'diamond', n0: 1, growth: 1.35 }, { id: 'topaz', n0: 6, growth: 1.3 }], per: 0.10, tools: ['pickaxe', 'jackhammer'], cls: ['gem', 'ore'] },
  glint:      { name: 'up.glint',      workshop: true, maxLevel: 3, base: 6000, growth: 1.5,  mats: [{ id: 'amethyst', n0: 10, growth: 1.3 }, { id: 'gold', n0: 15, growth: 1.3 }], radiusM: [0, 4, 7, 10], minRarity: 'Rare' },
  beam:       { name: 'up.beam',       workshop: true, maxLevel: 4, base: 3000, growth: 1.45, mats: [{ id: 'quartz', n0: 40, growth: 1.3 }, { id: 'silver', n0: 10, growth: 1.3 }], ray0: 28, per: 3 },
};
/** Rarities, low to high (the glint line shows minRarity and up). */
export const RARITY_ORDER = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythical'];
const wsLevel = (state, line) => { const u = state && state.player && state.player.upgrades; const v = u && u[line]; return Number.isFinite(v) ? Math.max(0, Math.min(WORKSHOP_LINES[line].maxLevel, Math.floor(v))) : 0; };
/** Timanttikärki multiplier of a hit by `tool` on a cell of class `cls` (1 = none). */
export function tipMul(state, tool, cls) {
  const d = WORKSHOP_LINES.diamondTip;
  if (!tool || !d.tools.includes(tool.id) || !d.cls.includes(cls)) return 1;
  return 1 + d.per * wsLevel(state, 'diamondTip');
}
/** Kimallus (workshop line) glint radius in metres (0 = none). */
export const glintRadiusM = (state) => WORKSHOP_LINES.glint.radiusM[wsLevel(state, 'glint')];
/** Valokeila: the lamp's ray length in cells (28 at level 0). */
export const beamLen = (state) => WORKSHOP_LINES.beam.ray0 + WORKSHOP_LINES.beam.per * wsLevel(state, 'beam');
/** What a workshop line is worth at `level` for the shop text: diamondTip = % strength vs gem / ore, glint = metres, beam = cells. */
export function workshopEffectOf(line, level) {
  const d = WORKSHOP_LINES[line], l = Math.max(0, Math.min(d.maxLevel, Math.floor(level) || 0));
  if (line === 'diamondTip') return { unit: 'pct', value: 100 * (1 + d.per * l) };
  if (line === 'glint') return { unit: 'm', value: d.radiusM[l] };
  return { unit: 'cells', value: d.ray0 + d.per * l };
}
