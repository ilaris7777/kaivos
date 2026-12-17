// Kiertävät tapahtumat (phase 5, chunk 11): which events are on the hex map, where and until when. Pure and DOM-free.
//
// Clock: game play time, state.stats.playMs (see map/data/events.js: it does not run while the game is closed, paused, behind a menu or on the hex map).
// Slot s = floor(playMs / SLOT_MS). The events of slot s are a pure function of (map seed, s) and of the map itself (map code; on an island map the land that the
// bridges built when the slot was first seen reach: a bridge built later never moves a running event): 1 or 2 events start when the slot starts and last 15-25 min (so the last minutes of a slot may have none). A long event of slot s - 1 still runs at the start of slot s; slots of
// opposite parity use disjoint hex sets, so two running events never share a hex, and at most EVENT.MAX_ACTIVE run at once (a later event of the new slot waits
// its turn: it is dropped while the old one still takes a place).
// Placement: a free passable hex (no find of any layer, never home, never a pier or the sea) at distance MIN_D or more; continents: within MAX_D and reachable
// from home inside that radius; islands: any land of the islands reached over built bridges. An event never moves a find and no find layer reads events.
// Themes: only kinds whose minerals this map type has (meteor shower needs a crater biome: map codes 2 and 3; glacier melt needs fells: codes 2 and 3, or a
// classic map with a fells site).
//
// state.map.events = { [key]: { visited: true, prize: boolean } }: key = 'slot.j' (plus, on island maps, the slot pins '<slot>': { bridges: n }, see pinEvents). Written when the player goes in (one visit per event) and when the prize chest is
// opened (one prize per event). Records of slots older than KEEP_SLOTS are dropped (they can never be active again).
import { EVENT, EVENT_KINDS, EVENT_ORDER } from '../data/events.js';
import { hexOf, passableOf, codeOf, seedOf, sitesOf } from './mapApi.js';
import { distance, neighbors, key } from './hex.js';
import { hash32 } from '../../shared/rng.js';

const SALT = 0xe7e0;
const u = (S, a, b) => hash32((S ^ SALT) >>> 0, a, b) / 4294967296;
const HOME = { q: 0, r: 0 };

/** May this map roll the event kind? (a map type without its minerals never does) */
export function kindAvailable(w, id) {
  const K = EVENT_KINDS[id];
  if (!K) return false;
  if (K.needs === 'crater') return codeOf(w) !== 1;
  if (K.needs === 'fells') return codeOf(w) !== 1 || !!(sitesOf(w) || {}).fells;
  return true;
}
/** The kinds this map can roll, in the fixed order. */
export const kindsFor = (w) => EVENT_ORDER.filter((id) => kindAvailable(w, id));

// ---------- placement ----------
const candCache = new Map();
const bridgeList = (w) => (w && typeof w === 'object' && w.map && Array.isArray(w.map.bridges) ? w.map.bridges : []);
/**
 * Candidate hexes of a world (deterministic order), split by hex parity: [even, odd]. On an island map the land reached over `bridges` (default: the bridges built
 * now; slotEvents passes the bridges the slot was pinned to). Cached per seed, map code and (islands) bridge list.
 */
export function eventCandidates(w, bridges = null) {
  const S = seedOf(w) >>> 0, code = codeOf(w), isl = code === 2, list = isl ? (bridges || bridgeList(w)) : [], ck = S + ':' + code + ':' + list.join(';');
  let c = candCache.get(ck);
  if (c) return c;
  if (isl && typeof w === 'object') w = { seed: w.seed, map: { version: w.map && w.map.version, bridges: list } };   // the map as those bridges make it (passableOf reads map.bridges)
  const seen = new Set([key(0, 0)]), queue = [HOME], out = [[], []];
  for (let i = 0; i < queue.length && seen.size < EVENT.REACH_CAP; i++) {
    const h = queue[i];
    for (const n of neighbors(h.q, h.r)) {
      const k = key(n.q, n.r);
      if (seen.has(k)) continue;
      const d = distance(n, HOME);
      if (!isl && d > EVENT.MAX_D) continue;
      if (!passableOf(w, n.q, n.r)) continue;
      seen.add(k); queue.push(n);
      if (d < EVENT.MIN_D) continue;
      const hx = hexOf(w, n.q, n.r);
      if (hx.disc || hx.terrain === 'sea' || hx.laituri) continue;     // never on a find, a bridge's planks or a pier
      out[hash32(S, n.q * 7 + 3, n.r * 13 + SALT) & 1].push(n);
    }
  }
  if (candCache.size > 8) candCache.clear();
  candCache.set(ck, out);
  return out;
}

/** The kind of event j of a slot. `avoid` = the kind already running in the same slot (j = 1 never repeats j = 0's theme when another kind is valid on this map). */
function pickKind(w, S, slot, j, avoid = null) {
  const all = kindsFor(w), ids = avoid && all.length > 1 ? all.filter((id) => id !== avoid) : all;
  let tot = 0; for (const id of ids) tot += EVENT_KINDS[id].weight;
  let x = u(S, slot * 8 + j, 11) * tot;
  for (const id of ids) { x -= EVENT_KINDS[id].weight; if (x < 0) return id; }
  return ids[ids.length - 1];
}

// ---------- island maps: the bridges a slot was placed with ----------
// A bridge built while a slot runs must not re-index its candidate list (that would move a running event). The first time a slot is seen running on an island
// map (activeEvents -> pinEvents) the number of bridges built then is written as map.events['<slot>'] = { bridges: n }; the slot's placement reads the first n
// bridges of the list (bridges are kept in build order, so that prefix is the reached land of that moment). A slot without a pin (continents, or never seen yet)
// uses the bridges of now. Pins are pruned with the visit records (KEEP_SLOTS).
const pinOf = (w, slot) => { const p = w && typeof w === 'object' && w.map && w.map.events && w.map.events[String(slot)]; return p && Number.isInteger(p.bridges) ? p.bridges : null; };
/** The bridges list slot `slot` places its events with (null on a continent: they do not matter there). */
export function slotBridges(w, slot) {
  if (codeOf(w) !== 2) return null;
  const all = bridgeList(w), n = pinOf(w, slot);
  return n === null || n >= all.length ? all : all.slice(0, Math.max(0, n));
}
/** Pin the running slots (this one and the last) of an island map to the bridges built now, once per slot. Returns true when a pin was written. */
export function pinEvents(state) {
  if (!state || typeof state !== 'object' || !state.map || codeOf(state) !== 2) return false;
  const s = slotOf(playOf(state)), need = [s - 1, s].filter((slot) => slot >= 0 && pinOf(state, slot) === null);
  if (!need.length) return false;
  const recs = pruneEvents(state), n = bridgeList(state).length;
  for (const slot of need) recs[String(slot)] = { bridges: n };
  return true;
}

/**
 * The events of one slot (pure): [{ key, slot, j, q, r, theme, tier, bonus, up, start, end, seed }], start / end in playMs. An event whose hex could not be placed
 * (no candidate left) is left out.
 */
export function slotEvents(w, slot) {
  slot = Math.max(0, Math.floor(slot));
  const S = seedOf(w) >>> 0, cand = eventCandidates(w, slotBridges(w, slot))[slot & 1], out = [];
  const n = 1 + (u(S, slot, 1) < EVENT.TWO_CHANCE ? 1 : 0);
  const taken = new Set();
  for (let j = 0; j < n; j++) {
    if (!cand.length) break;
    let idx = Math.floor(u(S, slot * 8 + j, 41) * cand.length) % cand.length, tries = 0;
    while (taken.has(idx) && tries++ < cand.length) idx = (idx + 1) % cand.length;
    if (taken.has(idx)) break;
    taken.add(idx);
    const h = cand[idx], theme = pickKind(w, S, slot, j, j > 0 && out.length ? out[0].theme : null), K = EVENT_KINDS[theme];
    const mins = EVENT.DUR_MIN[0] + Math.floor(u(S, slot * 8 + j, 21) * (EVENT.DUR_MIN[1] - EVENT.DUR_MIN[0] + 1));
    const up = u(S, slot * 8 + j, 31) < EVENT.UP_CHANCE, tier = Math.min(5, K.tier + (up ? 1 : 0));
    const start = slot * EVENT.SLOT_MS;
    out.push({ key: slot + '.' + j, slot, j, q: h.q, r: h.r, theme, tier, up, bonus: up ? EVENT.BONUS_UP : EVENT.BONUS, start, end: start + mins * 60000, seed: hash32(S, slot * 8 + j, SALT + 1) });
  }
  return out;
}

/** The slot of a play time. */
export const slotOf = (playMs) => Math.max(0, Math.floor((Number(playMs) || 0) / EVENT.SLOT_MS));
/** Events running at play time `playMs` (pure per world): the still-running ones of the last slot first, then the new slot's, at most MAX_ACTIVE. */
export function eventsAt(w, playMs) {
  const s = slotOf(playMs), out = [];
  if (s > 0) for (const e of slotEvents(w, s - 1)) if (e.end > playMs) out.push(e);
  for (const e of slotEvents(w, s)) if (e.end > playMs && out.length < EVENT.MAX_ACTIVE) out.push(e);
  return out;
}
const playOf = (state) => (state && state.stats && Number(state.stats.playMs)) || 0;
/** The events running now in a game. */
export const activeEvents = (state) => { pinEvents(state); return eventsAt(state, playOf(state)); };
/** The running event on hex (q, r), or null. */
export function eventAt(state, q, r) { return activeEvents(state).find((e) => e.q === q && e.r === r) || null; }
/** Milliseconds of play time an event has left now (0 when over). */
export const timeLeft = (state, ev) => Math.max(0, ((ev && ev.end) || 0) - playOf(state));

// ---------- records ----------
/** The record of an event key ({ visited, prize }) or null. */
export function eventRecord(state, k) { return (state.map && state.map.events && state.map.events[k]) || null; }
/** Drop the records that can never matter again (older than KEEP_SLOTS slots). Returns the map.events object. */
export function pruneEvents(state) {
  const m = state.map || (state.map = {}), ev = m.events && typeof m.events === 'object' && !Array.isArray(m.events) ? m.events : (m.events = {});
  const min = slotOf(playOf(state)) - EVENT.KEEP_SLOTS;
  for (const k of Object.keys(ev)) if (Number(k.split('.')[0]) < min) delete ev[k];
  return ev;
}
/** map.events sanitized (migrate): keys 'slot.j' with whole slot >= 0 and j in 0..1, records { visited: true, prize: boolean }; island pins 'slot' -> { bridges: whole n >= 0 }. */
export function sanitizeEvents(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(raw)) {
    if (/^\d{1,9}$/.test(k) && raw[k] && typeof raw[k] === 'object') {   // a slot's bridge pin (island maps)
      const n = Number(raw[k].bridges);
      if (Number.isInteger(n) && n >= 0 && n <= 99999) out[k] = { bridges: n };
      continue;
    }
    if (!/^\d{1,9}\.[01]$/.test(k) || !raw[k] || typeof raw[k] !== 'object') continue;
    out[k] = { visited: true, prize: raw[k].prize === true };
  }
  return out;
}
