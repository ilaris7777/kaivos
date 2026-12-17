// Find quality data (phase 4.5, plan decisions 4 and 4b). Pure data: the rolls live in model/quality.js, the effects in gen6.js and claims.js.
// Tier index: 0 Perus, 1 Tavallinen, 2 Epätavallinen, 3 Harvinainen, 4 Eeppinen, 5 Legendaarinen, 6 Myyttinen.
import { RARITY_COLOR } from '../../mine/data/materials.js';

export const TIERS = ['perus', 'tavallinen', 'epatavallinen', 'harvinainen', 'eeppinen', 'legendaarinen', 'myyttinen'];
export const TIER_MAX = TIERS.length - 1;
/** One colour scale (the shop's rarity colours). Colour is never alone: map frames and pips carry the tier (mapView drawIcon). */
export const QUALITY_COLOR = ['#8d8d8d', '#eeeeee', RARITY_COLOR.Uncommon, RARITY_COLOR.Rare, RARITY_COLOR.Epic, RARITY_COLOR.Legendary, RARITY_COLOR.Mythical];
/** Pips under the gem (Tavallinen 1, Epätavallinen 2, Harvinainen 3) and the frame shape of Eeppinen and up. */
export const TIER_PIPS = [0, 1, 2, 3, 0, 0, 0];
export const TIER_FRAME = [null, null, null, null, 'diamond', 'star4', 'star6'];
/** Show quality in the map UI. Chunk 3b ships the UI before v6 is the default generator (chunk 4); flip to false to hide it again. */
export const QUALITY_SHOWN = true;

// Points per claimed deposit by tier (percent points): kokoelma = cap * P / (P + h), P = the summed points of every claim of the mineral (the active one too).
export const COLLECTION = { pts: [2, 3, 4, 6, 8, 11, 15], cap: 0.25, h: 25 };

/** Tier shares (percent) by distance from home: the row with the first maxD >= d. */
export const DIST_TABLE = [
  { maxD: 4, w: [55, 30, 13, 2, 0, 0, 0] },
  { maxD: 8, w: [35, 32, 22, 9, 2, 0, 0] },
  { maxD: 12, w: [22, 28, 28, 15, 6, 1, 0] },
  { maxD: 18, w: [12, 22, 30, 22, 10, 3.5, 0.5] },
  { maxD: Infinity, w: [6, 15, 28, 28, 15, 6.5, 1.5] },
];
/** On reachable deposit hexes inside [from, to] at least one reaches `tier`: the lowest hash in range is lifted when none rolled it. */
export const GUARANTEES = [{ from: 5, to: 8, tier: 3 }, { from: 9, to: 14, tier: 4 }, { from: 15, to: 20, tier: 5 }];

// ---- affixes (decision 4b). Values by tier index; Eeppinen and up use the Epic row.
/** Minor affixes: count per tier and the numbers. runsas = +amount, puhdas = +yield (fractions), paksu = factor on the large+huge vein share, pinnallinen = window start earlier (m), syva = factor on the deep bonus. */
export const MINOR = {
  count: [0, 1, 1, 2, 2, 2, 2],
  runsas: [0, 0.06, 0.12, 0.18, 0.25, 0.25, 0.25],
  puhdas: [0, 0.04, 0.08, 0.12, 0.16, 0.16, 0.16],
  paksu: [1, 1.15, 1.3, 1.5, 1.8, 1.8, 1.8],
  pinnallinen: [0, 3, 5, 8, 10, 10, 10],
  syva: [1, 1.2, 1.4, 1.6, 2, 2, 2],
};
export const MINOR_IDS = ['runsas', 'puhdas', 'paksu', 'pinnallinen', 'syva'];
export const SIGNATURE_IDS = ['emasuoni', 'jattisuonet', 'kerrostuma'];       // Eeppinen and up: 1 of 3
export const MECHANIC_IDS = ['kimallus', 'kevyt', 'rajaton', 'viilea'];       // Legendaarinen and up: 1 of 4
export const RULE_IDS = ['malmisade', 'kaiku', 'alkemia', 'lahde'];           // Myyttinen: 1 of 4
export const AFFIX_IDS = [...MINOR_IDS, ...SIGNATURE_IDS, ...MECHANIC_IDS, ...RULE_IDS];
export const AFFIX_KIND = Object.fromEntries([...MINOR_IDS.map((i) => [i, 'minor']), ...SIGNATURE_IDS.map((i) => [i, 'signature']), ...MECHANIC_IDS.map((i) => [i, 'mechanic']), ...RULE_IDS.map((i) => [i, 'rule'])]);
/** Pinnallinen never lifts a window above this share of its start (the new start is at least 70 % of the old one). */
export const PINNALLINEN_MIN_SHARE = 0.7;
/** Caps per mineral: amount = (1 + kokoelma) * (1 + Runsas) at most x1.6, yield at most x1.2 (a safety net: the highest reachable is ~x1.56 / x1.16). */
export const CAPS = { amount: 1.6, yield: 1.2 };
/** Signature numbers. */
export const SIGNATURE = {
  hugeSize: [2.8, 4.5],                                 // Jättisuonet: one huge vein per 50 m band, radius multiplier range (the huge class of the size draw)
  bandM: 50,
  seam: { len: [60, 120], thick: [2, 3], bandM: 100 },  // Kerrostuma: one horizontal seam per 100 m band
  commonLode: [600, 1200],                              // Emäsuoni taattu of a Common mineral
  lodeOpen: 0.5,                                        // ... in the first band where the mineral's window is at least half open
};
/** Rajaton: a zone mineral also appears in home rock at this density. */
export const RAJATON_DENSITY = 0.35;
/** Mechanic and Mythic rule numbers (pinned now, they go live in chunk 6b). */
export const RULES = { malmisadeCap: 0.02, malmisadeMoney: 1.1, kaikuM: 30, kaikuBaseM: 12, alkemiaUnits: 0.25, lahdeMoney: 600, lahdeCells: 60, lahdeCooldownS: 300, lahdeRangeM: 30 };
export const MECHANICS = { kimallusM: 8, kevytWeight: 0.65, viileaCells: 3 };

// ---- chests (decision 4b). Tier shares (percent) over tiers 1..6 [Tavall., Epätav., Harvin., Eeppinen, Legend., Myytt.]; the first row with maxD >= the value.
export const CHEST_TABLES = {
  chamber: [{ maxD: 99, w: [50, 35, 13, 2, 0, 0] }, { maxD: 199, w: [0, 40, 38, 18, 4, 0] }, { maxD: 299, w: [0, 0, 40, 40, 17, 3] }, { maxD: Infinity, w: [0, 0, 25, 45, 24, 6] }],
  vault: [{ maxD: 12, w: [40, 40, 18, 2, 0, 0] }, { maxD: 18, w: [0, 35, 40, 20, 5, 0] }, { maxD: Infinity, w: [0, 0, 35, 40, 20, 5] }],
};
/** Chest effect by tier index: money factor, gem units added, chance (percent) of a gear piece T2 / T3. Legendaarinen and Myyttinen chests also hold a Suonikartta (vein map). */
export const CHEST_EFFECT = { money: [1, 1.1, 1.25, 1.45, 1.75, 2.2, 3], gems: [0, 0, 0, 1, 1, 2, 3], gearT2: [0, 0, 0, 30, 60, 90, 100], gearT3: [0, 0, 0, 20, 45, 80, 100], veinMapFrom: 5 };

// ---- small pure helpers the generator needs (kept here so mine/model never imports map/model)
export const clampTier = (t) => (Number.isFinite(t) ? Math.min(TIER_MAX, Math.max(0, Math.floor(t))) : 0);
/** Numbers of an affix list at a tier: { runsas, puhdas, paksu, pinnallinen (m), syva, signature, mechanic, rule }. Defaults (none) are 0 / 1 / null. */
export function affixValues(tier, affixes) {
  tier = clampTier(tier);
  const has = (id) => (affixes || []).includes(id), by = (list) => (affixes || []).find((id) => list.includes(id)) || null;
  return {
    runsas: has('runsas') ? MINOR.runsas[tier] : 0, puhdas: has('puhdas') ? MINOR.puhdas[tier] : 0, paksu: has('paksu') ? MINOR.paksu[tier] : 1,
    pinnallinen: has('pinnallinen') ? MINOR.pinnallinen[tier] : 0, syva: has('syva') ? MINOR.syva[tier] : 1,
    signature: by(SIGNATURE_IDS), mechanic: by(MECHANIC_IDS), rule: by(RULE_IDS),
  };
}
/** Window shift (m) Pinnallinen may really apply for a mineral window that starts at `start` m: never lifts a window above 70 % of its start. */
export const pinnallinenShift = (shift, start) => Math.max(0, Math.min(shift, start * (1 - PINNALLINEN_MIN_SHARE)));
/** Amount factor of a mineral: (1 + kokoelma) * (1 + Runsas) at most x1.6. */
export const amountMul = (kokoelma, runsas) => Math.min(CAPS.amount, (1 + (kokoelma || 0)) * (1 + (runsas || 0)));
/** Yield factor: 1 + Puhdas at most x1.2. */
export const yieldMul = (puhdas) => Math.min(CAPS.yield, 1 + (puhdas || 0));

// ---- Mineraalikätkö (mineral cache, decision 8b, phase 5 chunk 11b). Tier shares (percent) over tiers 1..6 [Tavall., Epätav., Harvin., Eeppinen, Legend., Myytt.] by the
// cache's quality distance (continent: distance from home; islands: dvQ); the first row with maxD >= the value (rows below 7 use the first row). Never Perus.
export const HOARD_TIER = [
  { maxD: 10, w: [50, 35, 13, 2, 0, 0] },
  { maxD: 15, w: [25, 37, 27, 9, 2, 0] },
  { maxD: 20, w: [10, 28, 35, 20, 6, 1] },
  { maxD: Infinity, w: [0, 20, 33, 28, 14, 5] },
];
/** The guaranteed cache is at least this tier (Epätavallinen). */
export const HOARD_GUARANTEE_TIER = 2;
/** What a cache's tier gives, by tier index (0 = Perus is never rolled; it reads as Tavallinen): points, slots (different minerals), the highest mineral rarity, the clock (s) and the level (cells wide, rock depth in m). */
export const HOARD = [
  null,
  { points: 10, slots: 2, cap: 'Rare', secs: 120, w: 112, depthM: 22 },
  { points: 14, slots: 3, cap: 'Rare', secs: 120, w: 112, depthM: 22 },
  { points: 20, slots: 3, cap: 'Epic', secs: 120, w: 112, depthM: 22 },
  { points: 26, slots: 4, cap: 'Epic', secs: 120, w: 112, depthM: 22 },
  { points: 34, slots: 5, cap: 'Legendary', secs: 120, w: 128, depthM: 25 },
  { points: 44, slots: 6, cap: 'Legendary', secs: 150, w: 128, depthM: 25 },
];
/** The row of a tier (Perus and junk read as Tavallinen). */
export const hoardOf = (tier) => HOARD[Math.min(TIER_MAX, Math.max(1, Number.isFinite(tier) ? Math.floor(tier) : 1))];
