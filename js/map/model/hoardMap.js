// Mineraalikätkö on the map (phase 5, chunk 11b): where the caches are, their quality tier and the per-hex records. Pure and DOM-free.
//
// The find is { type: 'mineralCache' } on every map code (code 1: the hexAtHoard layer of mapgen.js; codes 2 / 3: placed by their frozen generators).
// Tier: hoardTier(w, q, r), rolled from HOARD_TIER (map/data/quality.js) by the hex's quality distance (mapApi.qualityDistOf) with its own salt, never Perus. The
// guaranteed cache of a map (code 1: hoardSite; code 3: the forced / first cache of the plan; code 2: the cache of the landmark island) is at least Epätavallinen.
// Records: state.map.hoards = { 'q,r': { used: true, tier, alloc: { [mat]: portions }, plan: { [mat]: seeded cells }, run: { units, cells, host, best, t }, res: null | { reason, t, best } } }
// (written on "Aloita"; res when the run ends).
import { hexOf, sitesOf, codeOf, seedOf, qualityDistOf, islandsOf, islandHexesOf } from './mapApi.js';
import { HOARD_TIER, HOARD_GUARANTEE_TIER, TIER_MAX } from '../data/quality.js';
import { hash32 } from '../../shared/rng.js';
import { key } from './hex.js';
import { MATERIALS } from '../../mine/data/materials.js';

export const HOARD_TYPE = 'mineralCache';
const SALT = 0x4b0a;

/** Does the hex hold a mineral cache? */
export function hasHoard(w, q, r) { const h = hexOf(w, q, r); return !!(h && h.disc && h.disc.type === HOARD_TYPE); }

const gCache = new Map();
/** The guaranteed cache of a world ({q, r} or null). */
export function guaranteedHoard(w) {
  const S = seedOf(w) >>> 0, code = codeOf(w), ck = S + ':' + code;
  if (gCache.has(ck)) return gCache.get(ck);
  const sites = sitesOf(w) || {};
  let out = null;
  if (code === 2) {
    const lm = sites.forced && sites.forced.mineralCache, isl = islandsOf(w);
    if (lm && lm.cell && isl) {
      const [a, b] = String(lm.cell).split(',').map(Number), c = isl.cell(S, a, b);
      const list = islandHexesOf(w, c.cq, c.cr).filter((x) => hasHoard(w, x.q, x.r)).sort((x, y) => x.q - y.q || x.r - y.r);
      if (list.length) out = { q: list[0].q, r: list[0].r };
    }
  } else if (code === 3 && sites.forced && sites.forced.mineralCache) out = { q: sites.forced.mineralCache.q, r: sites.forced.mineralCache.r };
  if (!out && sites.mineralCache) out = { q: sites.mineralCache.q, r: sites.mineralCache.r };
  if (gCache.size > 16) gCache.clear();
  gCache.set(ck, out);
  return out;
}

/** The rolled tier (1..6) of a cache at quality distance d with the hex's own draw u in [0, 1). */
export function hoardTierAt(d, u) {
  const row = HOARD_TIER.find((x) => d <= x.maxD) || HOARD_TIER[HOARD_TIER.length - 1];
  let tot = 0; for (const x of row.w) tot += x;
  let x = u * tot;
  for (let i = 0; i < row.w.length; i++) { if (row.w[i] > 0 && x < row.w[i]) return i + 1; x -= row.w[i]; }
  for (let i = row.w.length - 1; i >= 0; i--) if (row.w[i] > 0) return i + 1;
  return 1;
}
/** Quality tier 1..6 of the cache at (q, r) (pure per world; pinned by the hex). The guaranteed cache is at least Epätavallinen. */
export function hoardTier(w, q, r) {
  const S = seedOf(w) >>> 0, u = hash32((S ^ SALT) >>> 0, q * 41 + 7, r * 43 + 11) / 4294967296;
  let t = hoardTierAt(qualityDistOf(w, q, r), u);
  const g = guaranteedHoard(w);
  if (g && g.q === q && g.r === r) t = Math.max(t, HOARD_GUARANTEE_TIER);
  return Math.min(TIER_MAX, t);
}

// ---------- records ----------
export const hoardKey = (q, r) => key(q, r);
/** The record of a cache hex or null (never opened). */
export function hoardRecord(state, q, r) { return (state.map && state.map.hoards && state.map.hoards[hoardKey(q, r)]) || null; }
/** Has the cache been used ("Aloita" pressed once)? */
export const isHoardUsed = (state, q, r) => !!(hoardRecord(state, q, r) || {}).used;

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
function cleanMap(raw, int = false) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(raw)) {
    if (!/^\d{1,3}$/.test(k) || !MATERIALS[k] || !(MATERIALS[k].price > 0)) continue;   // a mineral id this version does not know (or that does not sell) is dropped: the end screen reads MATERIALS[m]
    const v = num(Number(raw[k])); if (v > 0) out[k] = int ? Math.min(99999, Math.floor(v)) : Math.round(v * 1000) / 1000;
  }
  return out;
}
/** map.hoards sanitized (migrate): whole-hex keys, records { used: true, tier 1..6, alloc { mat: 1..6 }, plan { mat: seeded cells }, run { units, cells, host, best, t }, res null | { reason, t } }. */
export function sanitizeHoards(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(raw)) {
    const r = raw[k];
    if (!/^-?\d{1,6},-?\d{1,6}$/.test(k) || !r || typeof r !== 'object') continue;
    const alloc = {}; for (const [m, n] of Object.entries(cleanMap(r.alloc, true))) alloc[m] = Math.min(6, n);
    const run = r.run && typeof r.run === 'object' ? r.run : {};
    const res = r.res && typeof r.res === 'object' ? { reason: ['time', 'empty', 'quit', 'crash'].includes(r.res.reason) ? r.res.reason : 'crash', t: num(Number(r.res.t)), best: r.res.best === true } : null;
    out[k] = { used: true, tier: Math.min(TIER_MAX, Math.max(1, Math.floor(Number(r.tier)) || 1)), alloc, plan: cleanMap(r.plan, true),
      run: { units: cleanMap(run.units), cells: cleanMap(run.cells, true), host: Math.floor(num(Number(run.host))), best: Math.floor(num(Number(run.best))), t: num(Number(run.t)) }, res };
  }
  return out;
}
