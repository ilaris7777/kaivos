// Generator v6 depth curve and deep-structure data (phase 4.5 chunk 3, pure data + two small pure helpers). See suunnitelmat/vaihe5-suunnitelma.md decisions 2 and 3.
//   freq(d) = VEINS.freq x scale x window(d) x deep(d)      (rarity windows, per-mineral overrides)
import { MATERIALS, MAT_INDEX } from './materials.js';

/** Rarity windows. start: depth (m) where the share is 0 (null = the mineral's own `from`; a later own `from` wins), full: depth where it reaches 1,
 *  log: deep bonus 1 + k * log2(1 + (d - from) / span) above `from`, fade: Uncommon only, linear to `mul` between from and to (mul > 1: a ramp UP, deeper is richer). */
export const DEPTH6 = {
  Uncommon: { scale: 0.9, start: null, ramp: 10, fade: { from: 150, to: 500, mul: 1.15 } },
  Rare: { scale: 0.47, curve: 0.9, start: 30, full: 150, log: { k: 0.5, from: 150, span: 150 } },
  Epic: { scale: 1, curve: 0.9, start: 60, full: 200, log: { k: 0.40, from: 200, span: 150 } },
  Legendary: { scale: 1, curve: 0.9, start: 100, full: 300, log: { k: 0.50, from: 300, span: 150 } },
  // per-mineral overrides. zone: replaces the zone vein's range (abs = metres below the surface). Zone minerals otherwise keep their zone ranges and no window.
  override: { opal: { zone: { abs: true, from: 30, to: 120 } } },
};

/** General deep ore-density multiplier for every non-filler vein of the ordinary pass: 1 + k * log2(1 + max(0, d - from) / span) (common rock dilutes less deeper). */
export const DEEP_ORE = { k: 0.15, from: 150, span: 150 };
export const deepOreAt = (d) => 1 + DEEP_ORE.k * Math.log2(1 + Math.max(0, d - DEEP_ORE.from) / DEEP_ORE.span);
/** deepMul (affix Syvä, default 1) scales the deep bonus part only: 1 + deepMul * (bonus - 1). */
export const deepOreBand = (d0, d1, deepMul = 1) => { let s = 0; for (let k = 0; k < 4; k++) s += deepOreAt(d0 + (d1 - d0) * (k + 0.5) / 4); s /= 4; return deepMul === 1 ? s : 1 + deepMul * (s - 1); };

/** Vein size draw (decision 3): [probability, radius multiplier min, max]. Blob count is divided by E[s^2] = 1.256. */
export const VEIN_SIZES = [[0.70, 0.6, 1.0], [0.24, 1.0, 1.7], [0.055, 1.7, 2.8], [0.005, 2.8, 4.5]];
export const SIZE_MAX = 4.5;
export const SIZE_ES2 = VEIN_SIZES.reduce((a, [p, lo, hi]) => a + p * (hi ** 3 - lo ** 3) / (3 * (hi - lo)), 0);   // 1.256
/** One size multiplier from two uniform draws. */
export function drawSize(u1, u2) {
  let acc = 0;
  for (const [p, lo, hi] of VEIN_SIZES) { acc += p; if (u1 < acc) return lo + u2 * (hi - lo); }
  const l = VEIN_SIZES[VEIN_SIZES.length - 1]; return l[1] + u2 * (l[2] - l[1]);
}

/** Paksu (find affix): the large + huge share of the size draw grows by `mult` (taken from the small class), the draw still uses the same two uniforms. */
export function sizeClasses(mult = 1) {
  if (mult === 1) return VEIN_SIZES;
  const extra = (VEIN_SIZES[2][0] + VEIN_SIZES[3][0]) * (mult - 1), p0 = Math.max(0.05, VEIN_SIZES[0][0] - extra);
  return VEIN_SIZES.map((c, i) => (i === 0 ? [p0, c[1], c[2]] : i >= 2 ? [c[0] * mult, c[1], c[2]] : [c[0] + (VEIN_SIZES[0][0] - p0 - extra), c[1], c[2]]));
}
export const sizeEs2 = (mult = 1) => (mult === 1 ? SIZE_ES2 : sizeClasses(mult).reduce((a, [p, lo, hi]) => a + p * (hi ** 3 - lo ** 3) / (3 * (hi - lo)), 0));
export function drawSizeP(u1, u2, mult = 1) {
  if (mult === 1) return drawSize(u1, u2);
  const cl = sizeClasses(mult); let acc = 0;
  for (const [p, lo, hi] of cl) { acc += p; if (u1 < acc) return lo + u2 * (hi - lo); }
  const l = cl[cl.length - 1]; return l[1] + u2 * (l[2] - l[1]);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/**
 * Window x deep factor of mineral `id` at depth d (m). Common minerals and biome-bound minerals (own `biome`) and ember rock are not shaped (1).
 * Affixes (find quality): shift = Pinnallinen, the window starts `shift` m earlier (the curve is read at d + shift); deepMul = Syvä, scales the deep bonus. Defaults change nothing.
 */
export function depth6At(id, d, shift = 0, deepMul = 1) {
  const def = MATERIALS[MAT_INDEX[id]], R = def && DEPTH6[def.rarity];
  if (!R || def.biome || id === 'ember') return 1;
  const from = def.from || 0;
  if (shift) d += shift;
  let win, deep = 1;
  if (def.rarity === 'Uncommon') {
    win = clamp01((d - from) / R.ramp);
    deep = 1 - (1 - R.fade.mul) * clamp01((d - R.fade.from) / (R.fade.to - R.fade.from));
  } else {
    const s = Math.max(R.start, from);
    win = clamp01((d - s) / (R.full - s)) ** R.curve;      // slightly front-loaded (curve 0.9): the plan table has 24 % of the Rare share at 50 m, a plain ramp gives 17 %
    if (R.log && d > R.log.from) deep = 1 + R.log.k * Math.log2(1 + (d - R.log.from) / R.log.span);
  }
  if (deepMul !== 1) deep = 1 + deepMul * (deep - 1);
  return R.scale * win * deep;
}
/** Mean of depth6At over [d0, d1] (4 samples): the factor a 10 m band uses. */
export function depth6Band(id, d0, d1, shift = 0, deepMul = 1) {
  let s = 0; for (let k = 0; k < 4; k++) s += depth6At(id, d0 + (d1 - d0) * (k + 0.5) / 4, shift, deepMul);
  return s / 4;
}
/** Where the window of `id` opens (m): the depth where depth6At turns positive without a shift. Common / biome-bound minerals: their own `from`. */
export function windowStart(id) {
  const def = MATERIALS[MAT_INDEX[id]], R = def && DEPTH6[def.rarity];
  if (!R || def.biome || id === 'ember') return (def && def.from) || 0;
  return def.rarity === 'Uncommon' ? def.from || 0 : Math.max(R.start, def.from || 0);
}

export const lodeDeepMul = (d) => 1 + LODE.deep.k * Math.log2(1 + Math.max(0, d - LODE.deep.from) / LODE.deep.span);
/** Mother lodes (emäsuoni): one roll per 50 m band. cells = [min, max] by rarity (Epic is smaller on purpose: it is worth far more per cell). */
export const LODE = {
  chance: 0.35, bandM: 50, minDepthM: 22,
  cells: { Uncommon: [700, 1300], Rare: [350, 800], Epic: [120, 300] },
  deep: { k: 0.25, from: 150, span: 150 },               // the cell target x (1 + k log2(1 + (d - from) / span)) below `from`
  radius: [2, 4], branchP: 0.06, maxHeads: 5, stepLen: 1.2, maxSteps: 380,
  weight: { Uncommon: 1, Rare: 0.6, Epic: 0.25 },        // x the rarity window at that depth: "that depth's rarity weights"
  epicPool: ['topaz'],                                   // Epic minerals that live in home rock (the others only exist inside their zone)
};

/** Deep structures. */
export const DEEP6 = {
  geode: { base: 0.6, perFind: 0.35, per: 160, bandM: 100, minM: 17, r: [5, 7],         // geodes per 100 m band per 160 columns = base + perFind x pinned geode finds (0-8)
    lining: [{ id: 'quartz', from: 16, to: 55 }, { id: 'amethyst', from: 25, to: 100 }, { id: 'topaz', from: 70, to: 99999 }] },
  pipe: { max: 2, minTopM: [50, 60], width: [8, 12], minGap: 28 },
  diamond: { fromM: 58, step0: 18, stepMin: 8, shrink: 2, every: 50 },       // one pocket per `step` m of pipe, the step shrinks 2 m per 50 m to 8
  magma: { fromM: 120, per: 200 },                                          // frequency x (1 + (d - 120) / 200)
  chamberCapM: 250,                                                         // the treasure chamber spot uses min(depth, 250 m)
};
/** Depth ranges (m) of the diamond pocket bands of a pipe, in order: [[m0, m1], ...] up to `maxM`. */
export function diamondBands(maxM) {
  const D = DEEP6.diamond, out = [];
  for (let m0 = D.fromM; m0 < maxM;) {
    const step = Math.max(D.stepMin, D.step0 - D.shrink * Math.floor((m0 - D.fromM) / D.every));
    out.push([m0, m0 + step]); m0 += step;
  }
  return out;
}
export const magmaMul = (d) => 1 + Math.max(0, d - DEEP6.magma.fromM) / DEEP6.magma.per;
