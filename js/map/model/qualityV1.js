// Find quality of the classic map (map code 1): the pure rolls and the guaranteed lifts, split out of quality.js so mapApi.js can use them without an import cycle.
// Pure functions of (seed, q, r) with their own salts; hexAt is NOT touched, so the frozen map fixtures stay.
import { hash32 } from '../../shared/rng.js';
import { hexAt, reachable } from './mapgen.js';
import { distance } from './hex.js';
import { DIST_TABLE, GUARANTEES } from '../data/quality.js';

const SALT_TIER = 0x71e4, SALT_GUAR = 0x6a4a;
const HOME = { q: 0, r: 0 };
const dist0 = (q, r) => distance({ q, r }, HOME);
const keyOf = (q, r) => q + ',' + r;
const roll = (w, u) => { let tot = 0; for (const x of w) tot += x; let x = u * tot; for (let i = 0; i < w.length; i++) { if (x < w[i]) return i; x -= w[i]; } return w.length - 1; };
const rowFor = (table, d) => table.find((r) => d <= r.maxD) || table[table.length - 1];

// ---------- the map roll ----------
/** The rolled tier of a hex before the guarantees (the table of its distance). */
export function rolledTier(seed, q, r) {
  const u = hash32(seed >>> 0, q * 31 + SALT_TIER, r * 17 - SALT_TIER) / 4294967296;
  return roll(rowFor(DIST_TABLE, dist0(q, r)).w, u);
}
const guarCache = new Map();
/** Per seed: the lifted hexes { 'q,r': tier }: in every guarantee range the lowest-hash reachable deposit is lifted when no deposit there rolled the tier. */
export function guaranteedLifts(seed) {
  seed >>>= 0;
  let g = guarCache.get(seed);
  if (g) return g;
  g = {};
  const maxD = Math.max(...GUARANTEES.map((x) => x.to));
  const deps = reachable(seed, maxD).filter((h) => { const x = hexAt(seed, h.q, h.r); return x.disc && x.disc.type === 'deposit'; });
  for (let gi = 0; gi < GUARANTEES.length; gi++) {
    const G = GUARANTEES[gi], inRange = deps.filter((h) => { const d = dist0(h.q, h.r); return d >= G.from && d <= G.to; });
    if (!inRange.length || inRange.some((h) => finalOf(seed, h.q, h.r, g) >= G.tier)) continue;
    let best = null, bh = Infinity;
    for (const h of inRange) { const x = hash32(seed, h.q * 13 + SALT_GUAR + gi, h.r * 7); if (x < bh) { bh = x; best = h; } }
    g[keyOf(best.q, best.r)] = G.tier;
  }
  if (guarCache.size > 8) guarCache.clear();
  guarCache.set(seed, g);
  return g;
}
const finalOf = (seed, q, r, lifts) => Math.max(rolledTier(seed, q, r), lifts[keyOf(q, r)] || 0);
/** Quality tier (0 Perus .. 6 Myyttinen) of the find at (q, r): pure in (seed, q, r). Only meaningful on deposit hexes (any hex gets a roll). */
export function qualityAt(seed, q, r) {
  const t = rolledTier(seed, q, r);
  const d = dist0(q, r);
  if (d < GUARANTEES[0].from || d > GUARANTEES[GUARANTEES.length - 1].to) return t;
  return Math.max(t, guaranteedLifts(seed)[keyOf(q, r)] || 0);
}
/** The hexes where a guarantee lifted the tier: [{ q, r, tier }]. */
export function liftedHexes(seed) { return Object.entries(guaranteedLifts(seed)).map(([k, tier]) => { const [q, r] = k.split(',').map(Number); return { q, r, tier }; }); }

