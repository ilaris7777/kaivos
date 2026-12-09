// The abandoned mine as a level scene (phase 4, chunk 7). Pure, DOM-free state helpers around the level generator (genAbandoned.js).
//
// Model: the game has ONE state and two mines in memory while a level is visited: the home mine (kept exactly as it was: terrain, player position, delta) and the
// level mine. `state.level = null | { kind: 'abandoned', q, r }` marks the visit; it is runtime only: a save made in a level is written as if the player stood on the map
// at that hex (saveView) and carries the HOME mine's delta (saveTarget), never the level's terrain, so a reload comes back on the map with the home mine intact.
//
// One visit per hex: map.abandoned[key] = { visited: true, opened: boolean } is written when the player goes down. Leaving (or reloading) mid-visit consumes it.
// What you dig in the level is yours (the backpack is shared); there is no shop, storage chest, museum, beacon or elevator in it, and no dynamite (rotten timbers).
import { fullHexOf } from '../../map/model/mapApi.js';
import { distance, key } from '../../map/model/hex.js';
import { hash32 } from '../../shared/rng.js';
import { LEVEL } from '../data/level.js';
import { openChest, nearChest } from './treasure.js';
import { chestTier } from '../../map/model/quality.js';
import { SURFACE_ROW } from './gen.js';

export const LEVEL_KIND = 'abandoned';
export const levelKey = (q, r) => key(q, r);

/** The visit record of a hex ({ visited, opened }) or null when nobody has been down there. */
export function visitRecord(state, q, r) { return (state.map && state.map.abandoned && state.map.abandoned[levelKey(q, r)]) || null; }
/** Is the hex a finished mine (chest looted)? */
export const isLooted = (state, q, r) => !!(visitRecord(state, q, r) || {}).opened;
/** Does the map hex hold an abandoned mine? */
export function hasMine(state, q, r) { const h = fullHexOf(state, q, r); return !!(h && h.disc && h.disc.type === 'abandoned'); }

/**
 * May the player go down here? The hex must hold a mine, the player must stand on it, no visit may be recorded yet (one visit only) and no level may be open.
 * -> { ok: true } or { ok: false, reason: 'notHere' | 'noMine' | 'visited' | 'looted' | 'inLevel' }
 */
export function canEnter(state, q, r) {
  if (state.level) return { ok: false, reason: 'inLevel' };
  if (!state.map.pos || state.map.pos.q !== q || state.map.pos.r !== r) return { ok: false, reason: 'notHere' };
  if (!hasMine(state, q, r)) return { ok: false, reason: 'noMine' };
  const rec = visitRecord(state, q, r);
  if (rec) return { ok: false, reason: rec.opened ? 'looted' : 'visited' };
  return { ok: true };
}

/** Seed of a hex's level (and of its chest's loot): hash32(map seed, q, r). */
export const levelSeed = (state, q, r) => hash32(state.seed >>> 0, q, r);
/** { seed, biome, dist } of a hex's level: the rock follows the hex's biome. */
export function levelInfo(state, q, r) {
  const h = fullHexOf(state, q, r);
  return { seed: levelSeed(state, q, r), biome: (h && h.biome) || 'home', dist: distance({ q, r }, { q: 0, r: 0 }) };
}

/** Record the visit (one visit per hex) and open the level scene state. Call once the level mine is built. Returns the record. */
export function beginVisit(state, q, r) {
  if (!state.map.abandoned) state.map.abandoned = {};
  const rec = state.map.abandoned[levelKey(q, r)] = { visited: true, opened: false, active: true };   // active: the visit is under way; a save made now lets ONE reload resume it
  state.level = { kind: LEVEL_KIND, q, r };
  return rec;
}
/** Leave the level scene (the visit stays consumed; it can no longer be resumed). */
export function endVisit(state) {
  const lv = state.level, rec = lv && visitRecord(state, lv.q, lv.r);
  if (rec) rec.active = false;
  state.level = null;
}
/** The hex of a visit that was cut short (tab killed / reload mid-visit) and may still be resumed once: { q, r } or null. Only valid where the player stands on that mine hex. */
export function resumableVisit(state) {
  if (state.level || !state.map || !state.map.pos || !state.map.abandoned) return null;
  const { q, r } = state.map.pos, rec = visitRecord(state, q, r);
  return rec && rec.active === true && hasMine(state, q, r) ? { q, r } : null;
}
/** Re-open a cut-short visit (call once the level mine is built): the resume is used up, a further reload lands on the map. Returns the record. */
export function resumeVisit(state, q, r) {
  const rec = visitRecord(state, q, r);
  rec.active = false;
  state.level = { kind: LEVEL_KIND, q, r };
  return rec;
}

/** The state that is written to disk: while a level is open it is saved as "on the map at that hex" (never with state.level), otherwise the state itself. */
export function saveView(state) { return state.level ? { ...state, level: null, scene: 'map' } : state; }
/** The mine whose delta is written to disk: always the HOME mine (the level's terrain is never saved). */
export const saveTarget = (current, home) => home || current;

// ---------- interaction ----------
/** Is the player at the entrance (the spot on the surface beside the first shaft) where "Takaisin kartalle" works? */
export function nearExit(mine) {
  if (!mine || mine.kind !== LEVEL_KIND || !mine.entrance) return false;
  const p = mine.player;
  return Math.abs(p.x - mine.entrance.x) < LEVEL.EXIT_REACH && p.y <= SURFACE_ROW + 1.5 && p.y > SURFACE_ROW - 14;
}
/** Is the player close enough to the vault's unopened chest? */
export function nearVault(mine) { return !!mine && mine.kind === LEVEL_KIND && !!mine.vault && !mine.vault.opened && !!mine.vault.chest && nearChest(mine, mine.vault.chest); }

/**
 * Open the vault chest of the open level: loot once per hex (seeded by the hex, scaled by its distance from home), paid through treasure.js (money, gems into the
 * backpack, a relic with 25 %). -> { ok, loot } | { ok: false, reason: 'none' | 'opened' }
 */
export function openVault(state, mine) {
  const lv = state.level;
  if (!lv || lv.kind !== LEVEL_KIND || !mine || mine.kind !== LEVEL_KIND) return { ok: false, reason: 'none' };
  const rec = visitRecord(state, lv.q, lv.r);
  if (!rec) return { ok: false, reason: 'none' };
  const info = levelInfo(state, lv.q, lv.r);
  const r = openChest(state, { kind: 'abandoned', seed: info.seed, dist: info.dist, tier: chestTier('vault', state.seed, info.dist, lv.q, lv.r), isOpened: () => !!rec.opened, markOpened: () => { rec.opened = true; mine.vault.opened = true; } });
  return r;
}
