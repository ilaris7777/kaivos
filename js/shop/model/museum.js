// Multiplayer note: the museum belongs to the world / host, not to a single player, so its grants pay once per world (the host's save holds donated + paid).
// Museum (Museo): donate one specimen of each sellable mineral. Pure model on state, DOM-free, plain JSON.
// state.museum = { donated: [matId, ...], paid: [donations count of every grant already paid, e.g. 5, 10], seen: [matId, ...] (minerals ever picked up) }. Survives new mines.
// Sale bonus: every donated mineral adds a fixed share by rarity; economy.unitPrice / economy.quote apply it ONCE (x(1 + bonus)).
// The market's own history / reference prices are not touched, and order rewards do not get it.
import { MATERIALS } from '../../mine/data/materials.js';
import { unlockedFor } from '../../map/model/claims.js';
import { codeOf } from '../../map/model/mapApi.js';

export const BONUS = { Common: 0.002, Uncommon: 0.0035, Rare: 0.0055, Epic: 0.008, Legendary: 0.013 };   // fraction per donated mineral
export const GRANT_EVERY = 5;
export const GRANTS = [300, 1000, 2000, 3500, 5500, 8000, 11000, 15000, 20000, 30000];   // at 5, 10, ... 50 donations
const EPS = 1e-6;
const r2 = (x) => Math.round(x * 100) / 100;

/** Every mineral the museum accepts (the sellable ones), by material id. */
export const SPECIMENS = MATERIALS.map((m, i) => (m.price > 0 ? i : 0)).filter(Boolean);
const isSpecimen = (id) => Number.isInteger(id) && SPECIMENS.includes(id);
/** Biomes the save's map type cannot produce: river / crater on the classic map (code 1); none on the Saaristo / Manner maps (codes 2, 3). */
export const unreachableBiomes = (state) => (codeOf(state || 0) === 1 ? ['river', 'crater'] : []);
const cannotMake = (state, id) => unreachableBiomes(state).includes((MATERIALS[id] || {}).biome);
/** The specimens this save's world can ever yield (the museum total N and the milestones count these): all of SPECIMENS, minus river / crater minerals on a classic map. */
export const specimensFor = (state) => SPECIMENS.filter((id) => !cannotMake(state, id));
export const bonusOf = (matId) => BONUS[(MATERIALS[matId] || {}).rarity] || 0;

export const createMuseum = () => ({ donated: [], paid: [], seen: [] });

/** A hand-edited / corrupt museum becomes a valid one: unique real specimens, paid only real grant milestones. */
export function sanitizeMuseum(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const donated = [...new Set((Array.isArray(m.donated) ? m.donated : []).map(Number).filter(isSpecimen))].sort((a, b) => a - b);
  const milestones = GRANTS.map((_, i) => (i + 1) * GRANT_EVERY);
  // a grant can only have been paid if that many minerals were donated
  const paid = [...new Set((Array.isArray(m.paid) ? m.paid : []).map(Number).filter((n) => milestones.includes(n) && n <= donated.length))].sort((a, b) => a - b);
  const seen = [...new Set([...(Array.isArray(m.seen) ? m.seen : []).map(Number), ...donated].filter(isSpecimen))].sort((a, b) => a - b);
  return { donated, paid, seen };
}
const ensure = (state) => (state.museum && Array.isArray(state.museum.donated) && Array.isArray(state.museum.paid) && Array.isArray(state.museum.seen) ? state.museum : (state.museum = sanitizeMuseum(state.museum)));

export const donatedCount = (state) => ensure(state).donated.length;
export const isDonated = (state, matId) => ensure(state).donated.includes(Number(matId));
/** Sale bonus as a fraction (0.0035 = +0.35 %). 0 without a museum. */
export function museumBonus(state) {
  const m = state && state.museum;
  if (!m || !Array.isArray(m.donated)) return 0;
  let b = 0;
  for (const id of new Set(m.donated.map(Number))) if (isSpecimen(id)) b += bonusOf(id);
  return Math.round(b * 1e6) / 1e6;
}

/** Units of a mineral held in storage + backpack. */
const num = (x) => Math.max(0, Number(x) || 0);   // a corrupt stock value (NaN, string, negative) counts as 0
export const stockOf = (state, matId) => num(state.storage && state.storage.items[matId]) + num(state.backpack && state.backpack.items[matId]);

/** Remember that the player has had this mineral in hand (any pickup into backpack / storage, or a donation). Cheap, idempotent. */
export function markSeen(state, matId) {
  const id = Number(matId);
  if (!state || !isSpecimen(id)) return;
  const m = ensure(state);
  if (!m.seen.includes(id)) { m.seen.push(id); m.seen.sort((a, b) => a - b); }
}

/** { ok:true } or { ok:false, reason: 'unknown' (not a specimen) | 'done' (already donated) | 'few' (less than 1.0 owned) }. */
export function canDonate(state, matId) {
  const id = Number(matId);
  if (!isSpecimen(id)) return { ok: false, reason: 'unknown' };
  if (isDonated(state, id)) return { ok: false, reason: 'done' };
  if (stockOf(state, id) + EPS < 1) return { ok: false, reason: 'few' };
  return { ok: true };
}

function takeUnit(bag, key, n) {
  const have = (bag && bag.items[key]) || 0, used = Math.min(have, n), left = Math.round((have - used) * 1000) / 1000;
  if (left <= EPS) delete bag.items[key]; else bag.items[key] = left;
  return used;
}

/** Grant milestones reached but not yet paid: [{ at, amount }]. */
export function grantsDue(state) {
  const m = ensure(state), n = m.donated.length, out = [];
  GRANTS.forEach((amount, i) => { const at = (i + 1) * GRANT_EVERY; if (n >= at && !m.paid.includes(at)) out.push({ at, amount }); });
  return out;
}
/** The next grant still to come: { at, amount, left (donations missing) }, or null when none is left (milestones beyond the number of donatable minerals are skipped; they become reachable when later phases add minerals). */
export function nextGrant(state) {
  const m = ensure(state), n = m.donated.length, N = specimensFor(state).length;
  for (let i = 0; i < GRANTS.length; i++) { const at = (i + 1) * GRANT_EVERY; if (at > N) break; if (!m.paid.includes(at) && n < at) return { at, amount: GRANTS[i], left: at - n }; }
  return null;
}
/** Pay every due grant once. Returns { total, grants: [{ at, amount }] }. */
export function payGrants(state) {
  const due = grantsDue(state);
  let total = 0;
  for (const g of due) { ensure(state).paid.push(g.at); total += g.amount; }
  if (due.length) { state.museum.paid.sort((a, b) => a - b); state.money = r2((state.money || 0) + total); }
  return { total, grants: due };
}

/** Donate ONE unit of a mineral: taken from storage first, then from the backpack. Pays milestone grants. Returns { ok, grants, total } or { ok:false, reason }. */
export function donate(state, matId) {
  const c = canDonate(state, matId);
  if (!c.ok) return c;
  const id = Number(matId);
  let left = 1;
  for (const bag of [state.storage, state.backpack]) { if (left <= EPS) break; left -= takeUnit(bag, id, left); }
  ensure(state).donated.push(id);
  markSeen(state, id);
  state.museum.donated.sort((a, b) => a - b);
  const p = payGrants(state);
  return { ok: true, grants: p.grants, total: p.total };
}

/** Is this mineral known to the player (else the grid shows "?")? Donated, held, unlocked on the map, or a Common of a biome that has been visited / claimed. */
export function isKnown(state, id) {
  const m = MATERIALS[id];
  if (isDonated(state, id) || ensure(state).seen.includes(Number(id)) || stockOf(state, id) > 0) return true;
  if (m.free || m.struct) return false;   // ember rock and structure minerals (kimberlite, ancient stone) show "?" until the player has met one
  if (m.rarity !== 'Common') return unlockedFor((state.map && state.map.claims) || []).includes(id) || ((state.mine && state.mine.unlocked) || []).map(Number).includes(id);
  if (m.phase === 4) return false;   // phase-4 Commons (ash, basalt, kimberlite) are unknown until one has been seen / held, like the free and struct ones
  if (!m.biome) return true;
  return (state.mine && state.mine.biome === m.biome) || ((state.map && state.map.biomes) || []).includes(m.biome);
}

