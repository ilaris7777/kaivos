// Mestaripaja (master workshop), phase 5 chunk 10: claiming a workshop on the map unlocks the next workshop line in the shop (fixed order, WORKSHOP_ORDER). Pure state edits, no DOM.
// state.map.workshops = [{ q, r, line }] in claim order (line = the line that claim opened; the order alone decides, `line` is for the card text).
import { hexOf } from './mapApi.js';
import { WORKSHOP_ORDER } from '../../shop/data/upgrades.js';

export const workshopsOf = (state) => (state.map && Array.isArray(state.map.workshops) ? state.map.workshops : []);
export const isWorkshopClaimed = (state, q, r) => workshopsOf(state).some((c) => c.q === q && c.r === r);
/** The line the NEXT claim opens, or null when every line is open. */
export const nextWorkshopLine = (state) => WORKSHOP_ORDER[workshopsOf(state).length] || null;

/** Claim the workshop at (q, r): the player must stand there; once per hex. -> { ok, line (null when every line was already open), n (workshops claimed) } | { ok: false, reason: 'notHere' | 'noWorkshop' | 'claimed' }.
 *  A workshop past the last line still counts as visited (it is remembered so the hex shows as taken), it just opens nothing new. */
export function claimWorkshop(state, q, r) {
  const pos = state.map.pos;
  if (!pos || pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = hexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'workshop') return { ok: false, reason: 'noWorkshop' };
  if (isWorkshopClaimed(state, q, r)) return { ok: false, reason: 'claimed' };
  if (!Array.isArray(state.map.workshops)) state.map.workshops = [];
  const line = nextWorkshopLine(state);
  state.map.workshops.push(line ? { q, r, line } : { q, r });
  return { ok: true, line, n: state.map.workshops.length };
}

/** map.workshops of a save: whole hexes, once each, in claim order; the line of each entry is re-derived from its position. */
export function sanitizeWorkshops(list) {
  const seen = new Set(), out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || !Number.isInteger(c.q) || !Number.isInteger(c.r)) continue;
    const k = c.q + ',' + c.r; if (seen.has(k)) continue; seen.add(k);
    const line = WORKSHOP_ORDER[out.length];
    out.push(line ? { q: c.q, r: c.r, line } : { q: c.q, r: c.r });
  }
  return out;
}
