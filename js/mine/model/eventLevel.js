// Event level scene (phase 5, chunk 11). Pure, DOM-free state helpers around the event generator (genEvent.js) and the map events (map/model/events.js).
//
// The level machinery of the abandoned mine (model/level.js) with kind 'event': state.level = { kind: 'event', q, r, key, theme, tier, bonus, end, seed, dug } while the
// player is inside; it is runtime only (saveView writes "on the map at that hex", saveTarget writes the HOME mine's delta, the level's terrain is never saved), so a
// save made inside an event loads on the map with the home mine intact. One visit per event (map.events[key].visited is written on the way in): a reload does not
// resume, the rebuilt level would have its dug cells back.
// The clock: the level ends at the event's end in play time (state.stats.playMs, which stops behind menus and the pause screen). Then the player is pulled out to the
// map on the same hex; the backpack is never touched (whatever was dug is kept, even over a full pack).
// Inside: the shop on the surface buys the theme minerals at market price, + bonus x the plain market price on the units dug inside this event (state.level.dug) and sells steps, rope and wood (into the backpack: the home storage chest is
// out of reach); one prize chest with the event's tier (decision 4b); dynamite is allowed; no storage chest, museum, beacons or elevator.
import { EVENT_KINDS } from '../../map/data/events.js';
import { eventAt, eventRecord, pruneEvents, timeLeft } from '../../map/model/events.js';
import { distance } from '../../map/model/hex.js';
import { MAT_INDEX } from '../data/materials.js';
import { openChest, nearChest } from './treasure.js';
import { chestTier } from '../../map/model/quality.js';
import { eventScale } from './genEvent.js';
import * as E from '../../shop/model/economy.js';
import * as M from '../../shop/model/market.js';
import { freeWeight, stackWeight } from './backpack.js';
import { markSeen } from '../../shop/model/museum.js';
import { spend } from '../../shared/cashLog.js';

export const EVENT_LEVEL_KIND = 'event';
/** Play time (ms) an event must still have to be entered (an event about to end is not worth the walk down). */
export const ENTER_MIN_MS = 60 * 1000;
/** The last seconds of the clock tick in the HUD. */
export const TICK_LAST_S = 10;

const playOf = (state) => (state && state.stats && Number(state.stats.playMs)) || 0;
const r2 = (x) => Math.round(x * 100) / 100;

/**
 * May the player go into the event on (q, r)? -> { ok: true, ev } or { ok: false, reason: 'inLevel' | 'notHere' | 'noEvent' | 'visited' | 'ending' }.
 * The player must stand on the hex, the event must be running with at least ENTER_MIN_MS left, and it must not have been visited.
 */
export function canEnterEvent(state, q, r) {
  if (state.level) return { ok: false, reason: 'inLevel' };
  if (!state.map.pos || state.map.pos.q !== q || state.map.pos.r !== r) return { ok: false, reason: 'notHere' };
  const ev = eventAt(state, q, r);
  if (!ev) return { ok: false, reason: 'noEvent' };
  if (eventRecord(state, ev.key)) return { ok: false, reason: 'visited', ev };
  if (timeLeft(state, ev) < ENTER_MIN_MS) return { ok: false, reason: 'ending', ev };
  return { ok: true, ev };
}
/** The generator arguments of an event's level. */
export const eventLevelArgs = (ev) => ({ kind: EVENT_LEVEL_KIND, seed: ev.seed, theme: ev.theme, tier: ev.tier, scale: eventScale(ev.slot) });
/** The slot of an event key 'slot.j'. */
export const slotOfKey = (k) => Math.max(0, parseInt(String(k), 10) || 0);

/** Record the visit (one per event) and open the level scene state. Call once the level mine is built. Returns the record. */
export function beginEvent(state, ev) {
  const recs = pruneEvents(state);
  const rec = recs[ev.key] = { visited: true, prize: false };
  state.level = { kind: EVENT_LEVEL_KIND, q: ev.q, r: ev.r, key: ev.key, theme: ev.theme, tier: ev.tier, bonus: ev.bonus, end: ev.end, seed: ev.seed, dug: {} };
  return rec;
}
/** Leave the event level (the visit stays used). The backpack, money and every record stay as they are. */
export function endEvent(state) { if (state.level && state.level.kind === EVENT_LEVEL_KIND) state.level = null; }
/** Seconds of the event's clock left inside the level (null outside an event level). */
export function levelSecondsLeft(state) {
  const lv = state.level;
  if (!lv || lv.kind !== EVENT_LEVEL_KIND) return null;
  return Math.max(0, (lv.end - playOf(state)) / 1000);
}
/** Has the open event level run out of time? */
export const eventExpired = (state) => { const s = levelSecondsLeft(state); return s !== null && s <= 0; };

// ---------- the prize chest ----------
/** Is the player close enough to the event level's unopened prize chest? */
export function nearPrize(mine) { return !!mine && mine.kind === EVENT_LEVEL_KIND && !!mine.vault && !mine.vault.opened && !!mine.vault.chest && nearChest(mine, mine.vault.chest); }
/**
 * Open the prize chest of the open event level: once per event (map.events[key].prize), loot with the event's tier (money x tier, gems, T2 gear chance from
 * Harvinainen up, a Suonikartta from Legendaarinen), seeded by the event. -> { ok, loot } | { ok: false, reason: 'none' | 'opened' }
 */
export function openEventPrize(state, mine) {
  const lv = state.level;
  if (!lv || lv.kind !== EVENT_LEVEL_KIND || !mine || mine.kind !== EVENT_LEVEL_KIND) return { ok: false, reason: 'none' };
  const rec = eventRecord(state, lv.key);
  if (!rec) return { ok: false, reason: 'none' };
  return openChest(state, { kind: 'event', seed: lv.seed, dist: distance({ q: lv.q, r: lv.r }, { q: 0, r: 0 }), tier: chestTier('event', state.seed, lv.tier), scale: eventScale(slotOfKey(lv.key)),
    isOpened: () => !!rec.prize, markOpened: () => { rec.prize = true; if (mine.vault) mine.vault.opened = true; } });
}

// ---------- the event shop ----------
/** Units of a mineral dug inside the open event level and not yet sold to its shop (only these earn the event bonus; minerals carried in from home sell at the plain market price). */
export function dugLeft(state, mat) {
  const lv = state.level, d = lv && lv.kind === EVENT_LEVEL_KIND && lv.dug;
  return d ? Math.max(0, Number(d[mat]) || 0) : 0;
}
/** The event bonus on n units: bonus x the plain market quote (supply pressure, no price contract, no museum bonus), so it never stacks on a merchant's contract price. */
const bonusOn = (state, mat, n) => (n > 0 ? r2(M.quote(state, mat, n, null) * state.level.bonus) : 0);
/**
 * The minerals the open event's shop buys: [{ mat (index), id, have (backpack), dug (of those, dug here: they earn the bonus), unit (price of the next unit, incl. the
 * bonus while dug units are left), value (the whole stack: the market sale + the bonus on the dug part) }].
 */
export function eventShopRows(state) {
  const lv = state.level, K = lv && EVENT_KINDS[lv.theme];
  if (!K) return [];
  return K.buy.map((id) => {
    const mat = MAT_INDEX[id], have = state.backpack.items[mat] || 0, dug = Math.min(have, dugLeft(state, mat));
    return { mat, id, have, dug, unit: r2(E.unitPrice(state, mat) + (dug > 0 ? M.unitPrice(state, mat, null) * lv.bonus : 0)), value: r2(E.quote(state, mat, have) + bonusOn(state, mat, dug)) };
  });
}
/**
 * Sell up to n of a theme mineral from the backpack: the market sale (supply pressure, contracts and the museum bonus as at home) plus the event bonus on the units
 * dug inside this event (state.level.dug, used up by the sale; the bonus comes from the plain market quote). -> { sold, gained, bonus }
 */
export function sellTheme(state, mat, n = Infinity) {
  const lv = state.level, K = lv && EVENT_KINDS[lv.theme];
  mat = Number(mat);
  if (!K || !K.buy.some((id) => MAT_INDEX[id] === mat)) return { sold: 0, gained: 0, bonus: 0 };
  const sell = Math.min(state.backpack.items[mat] || 0, n), b = Math.min(sell, dugLeft(state, mat));
  const bonus = bonusOn(state, mat, b);                    // quoted before the sale moves the supply pressure
  const res = E.sell(state, 'backpack', mat, n);
  if (b > 0 && lv.dug) { const left = Math.round((lv.dug[mat] - b) * 1000) / 1000; if (left > 1e-9) lv.dug[mat] = left; else delete lv.dug[mat]; }
  state.money = r2(state.money + bonus);
  return { sold: res.sold, gained: r2(res.gained + bonus), bonus };
}
/** Goods of the event shop: steps (a pack of 5 at the home price) and rope / wood into the backpack (home prices). */
export const EVENT_GOODS = [{ key: 'steps', n: E.STEPS_PER_PACK, price: E.STEP_PRICE * E.STEPS_PER_PACK }, { key: 'rope', n: 1, price: E.ROPE_PRICE }, { key: 'wood', n: 5, price: E.WOOD_PRICE * 5 }];
/** Buy one lot of an event good. -> { ok, key, n, price } | { ok: false, reason: 'money' | 'full' | 'none' } */
export function buyEventGood(state, key) {
  const g = EVENT_GOODS.find((x) => x.key === key);
  if (!g || !state.level || state.level.kind !== EVENT_LEVEL_KIND) return { ok: false, reason: 'none' };
  if (key === 'steps') { const r = E.buySteps(state, 1); return r.ok ? { ok: true, key, n: r.steps, price: r.cost } : r; }
  if (state.money + 1e-9 < g.price) return { ok: false, reason: 'money' };
  if (stackWeight(state, key, g.n) > freeWeight(state, key) + 1e-9) return { ok: false, reason: 'full' };
  spend(state, g.price, 'item:' + key);
  state.backpack.items[key] = Math.round(((state.backpack.items[key] || 0) + g.n) * 1000) / 1000;
  markSeen(state, key);
  return { ok: true, key, n: g.n, price: g.price };
}
