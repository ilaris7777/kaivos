// Gear on the map (phase 4.5, chunk 7): the gear cache claim, the best-tier-held bookkeeping and the chests' Suonikartta (vein map). Pure state edits, no DOM.
// Gear tiers 1..3 have a fixed quality colour: T1 Epätavallinen (green), T2 Harvinainen (blue), T3 Eeppinen (purple), see gearQuality.
import { hexOf, fullHexOf } from './mapApi.js';
import { qualityAt } from './quality.js';
import { within, distance, key } from './hex.js';
import { CACHE_TIER } from '../data/discoveries.js';
import { GEAR } from '../../mine/data/heat.js';

export const GEAR_KINDS = ['heat', 'cold'];
export const GEAR_MAX = 3;
/** Quality tier index (frame colour, name) of a gear tier 1..3: green, blue, purple. */
export const gearQuality = (tier) => Math.min(GEAR_MAX, Math.max(1, tier | 0)) + 1;
/** The string key of the gear piece of a kind at a tier (tier 1..3). */
export const gearNameKey = (kind, tier) => GEAR[kind][Math.min(GEAR_MAX, Math.max(1, tier | 0)) - 1];
/** The best gear tier held of a kind (0..3). */
export const gearHeld = (state, kind) => { const g = state && state.player && state.player.gear; const v = g && g[kind]; return Number.isFinite(v) ? Math.max(0, Math.min(GEAR_MAX, Math.floor(v))) : 0; };

/** Give a gear piece: a tier never goes down (a lower or equal piece changes nothing). Returns { kind, tier, upgraded, from }. */
export function grantGear(state, kind, tier) {
  if (!GEAR_KINDS.includes(kind)) return { kind, tier, upgraded: false, from: 0 };
  tier = Math.min(GEAR_MAX, Math.max(0, Math.floor(tier) || 0));
  const from = gearHeld(state, kind);
  if (!state.player.gear || typeof state.player.gear !== 'object') state.player.gear = { heat: 0, cold: 0 };
  if (tier > from) { state.player.gear[kind] = tier; return { kind, tier, upgraded: true, from }; }
  return { kind, tier, upgraded: false, from };
}

// ---------- the gear cache (Varustekätkö) ----------
export const cachesOf = (state) => (state.map && state.map.caches) || [];
export const isCacheClaimed = (state, q, r) => cachesOf(state).some((c) => c.q === q && c.r === r);
/** Claim the gear cache at (q, r): the player must stand there; once per hex. Gives T2 gear of the cache's kind (never lowers a held tier). -> { ok, kind, tier, upgraded } | { ok: false, reason: 'notHere' | 'noCache' | 'claimed' } */
export function claimCache(state, q, r) {
  const pos = state.map.pos;
  if (!pos || pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = fullHexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'cache') return { ok: false, reason: 'noCache' };
  if (isCacheClaimed(state, q, r)) return { ok: false, reason: 'claimed' };
  if (!Array.isArray(state.map.caches)) state.map.caches = [];
  state.map.caches.push({ q, r, kind: h.disc.kind });
  const g = grantGear(state, h.disc.kind, CACHE_TIER);
  return { ok: true, kind: h.disc.kind, tier: CACHE_TIER, upgraded: g.upgraded, from: g.from };
}

// ---------- Suonikartta (the vein map in a Legendary / Mythic chest) ----------
export const VEIN_MAP_RADIUS = 40;
/** The nearest deposit of Eeppinen quality or better that is neither claimed nor seen (explored) yet, measured from the player's hex: { q, r, mat, tier } or null. */
export function veinMapTarget(state) {
  const pos = state.map.pos || { q: 0, r: 0 }, seen = new Set(state.map.explored || []), claimed = new Set((state.map.claims || []).map((c) => key(c.q, c.r)));
  let best = null, bd = Infinity;
  for (const h of within(pos.q, pos.r, VEIN_MAP_RADIUS)) {
    const k = key(h.q, h.r);
    if (seen.has(k) || claimed.has(k)) continue;
    const x = hexOf(state, h.q, h.r);
    if (!x.disc || x.disc.type !== 'deposit') continue;
    const tier = qualityAt(state, h.q, h.r);
    if (tier < 4) continue;
    const d = distance(pos, h);
    if (d < bd || (d === bd && (h.q < best.q || (h.q === best.q && h.r < best.r)))) { bd = d; best = { q: h.q, r: h.r, mat: x.disc.mat, tier }; }
  }
  return best;
}
/** Show a deposit hex on the map: it and its neighbours join map.explored (so it is "seen" from now on). */
export function revealHex(state, q, r) {
  const set = new Set(state.map.explored);
  for (const h of within(q, r, 1)) set.add(key(h.q, h.r));
  state.map.explored = [...set];
}
