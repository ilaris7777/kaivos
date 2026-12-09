// Kartta 2: helpers shared by the v2 generators (mapgen2.js = map code 3, islandgen.js = map code 2). Pure; the numbers are FROZEN with mapgen2 (its fixture tests/fixtures/mapv2-continent-v1.js pins them):
// hashing, hex distance, the deposit mineral pick, the biome-deposit pick, the placement masks (scatter / cluster / veins) and the per-find chance formula.
import { hash32, noise2 } from '../../shared/rng.js';
import { MAT_INDEX } from '../../mine/data/materials.js';
import { RINGS, P_NEW, DEPOSIT_MATS, DEPOSIT_MATS_NEW, DEPOSIT_MATS_BIOME } from '../data/discoveries.js';

export const TERR = ['plain', 'forest', 'hill', 'lake', 'mountain'];
export const PASS = [true, true, true, false, false];
export const MASK_CAP = 3.2, CHANCE_CAP = 0.6;
const CL_LO = 0.15, CL_HI = 2.46, VN_HI = 3.0, VN_LO = 0.17;   // the placement masks (cluster / veins): measured to average ~1, so a style moves finds around without changing their number
/** Value noise piles up around 0.5; stretching it makes the recipe's lake / mountain thresholds bite. */
export const STRETCH = (v) => 0.5 + (v - 0.5) * 1.6;
export const RARITIES = ['Common', 'Uncommon', 'Rare'];

export const hash01 = (s, x, y) => hash32(s, x, y) / 4294967296;
export const D0 = (q, r) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
export const dist = (aq, ar, bq, br) => { const dq = aq - bq, dr = ar - br; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
/** Numeric hex key. */
export const nk = (q, r) => (q + 65536) * 131072 + (r + 65536);
/** The deposit weight (claim w) of a distance (islands: of a dvP). */
export const ringW = (d) => (RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1]).w;
export const freeze = (h) => { if (h.disc) Object.freeze(h.disc); return Object.freeze(h); };

/** The vein direction of a world (the 'veins' placement style). */
export function makeVein(S) {
  const va = hash01(S, 0x7e1, 5) * Math.PI;
  return { ca: Math.cos(va), sa: Math.sin(va), period: 5 + Math.floor(hash01(S, 0x7e2, 5) * 5) };
}
/** The placement mask of a style at (q, r): ~1 on average, so a style moves finds around without changing their number. */
export function maskOfS(S, V, q, r, style) {
  if (style === 'scatter') return 1;
  if (style === 'cluster') { const n = noise2(S ^ 0xc1, q, r, 4), t = Math.min(1, Math.max(0, (n - 0.5) / 0.2)); return CL_LO + CL_HI * t * t * (3 - 2 * t); }
  const f = ((q * V.ca + r * V.sa) / V.period + noise2(S ^ 0xc2, q, r, 6) * 1.5), fr = f - Math.floor(f);
  return fr < 0.3 ? VN_HI : VN_LO;
}
/** The chance of a find at one hex: base x boost x density x mask (capped). */
export const chanceOf = (base, boost, dens, m) => Math.min(CHANCE_CAP, base * boost * dens * Math.min(MASK_CAP, m));

/** The mineral index of a deposit at (q, r) at distance (or dvP) d: the rarity weights of the ring, then the mineral from the list (30 % from the newer list). */
export function pickMatS(S, q, r, d, salt) {
  const rg = RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1], tot = rg.rarity[0] + rg.rarity[1] + rg.rarity[2];
  let x = hash01(S, q + 5000, r + salt) * tot, ri = 0;
  while (ri < 2 && x >= rg.rarity[ri]) { x -= rg.rarity[ri]; ri++; }
  const fresh = hash32(S, q + 7000, r + salt) % 100 < P_NEW;
  const list = (fresh ? DEPOSIT_MATS_NEW : DEPOSIT_MATS)[RARITIES[ri]];
  return MAT_INDEX[list[hash32(S, q + salt, r + 5000) % list.length]];
}
/** A biome deposit at (q, r); `minD(entry)` = the nearest distance (dvP) the mineral appears at (default: the continent's table). null when none is allowed yet. */
export function biomeDepositS(S, q, r, d, biome, minOf = (e) => e.minD) {
  const list = (DEPOSIT_MATS_BIOME[biome] || []).filter((e) => d >= minOf(e)), tot = list.reduce((a, e) => a + e.wt, 0);
  if (!tot) return null;
  let x = (hash32(S, q + 12000, r + 3) % 1000) / 1000 * tot, pick = list[list.length - 1];
  for (const e of list) { if (x < e.wt) { pick = e; break; } x -= e.wt; }
  return { type: 'deposit', mat: MAT_INDEX[pick.mat], w: ringW(d) };
}

/** The deposit minerals the shop and the gear need by the mid game (tests check this list against neededMinerals()). */
export const MID_DEPOSITS = ['garnet', 'gold', 'lead', 'malachite', 'slate', 'soapstone', 'zinc'];
