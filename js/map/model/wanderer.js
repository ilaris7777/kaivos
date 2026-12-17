// Travelling merchant on the hex map. Pure model (no DOM), deterministic: every random choice is seeded from state.seed + the move counter.
//
// state.wanderer = { q, r, moves, stepsSince, tSince, offers: [{ mat, pct, mins, fee, cap }], goods: [{ key, n, price }], stepsBought, soldOut: {} }
//   soldOut keys: 'o0' 'o1' (price offers taken), 'steps', 'g0' 'g1' (goods bought).
// MOVES to a new hex 2-4 hexes away (passable, no discovery on it, 1..HOME_MAX from home, reachable from home over passable hexes,
//   never the player's hex) every STEPS_EVERY map steps the player takes OR every TIME_EVERY_S seconds of game time, whichever first.
//   Steps do NOT count (travel.js) while the merchant is within the player's view radius (he waits for you) or when the step meets him.
//   Each move starts a fresh stock: 2 price offers, ONE 5-pack of steps at 20 % off per stop, 1-2 buildables (wood / rope) at 20 % off.
// SHOP ACTIONS (acceptOffer / buyStepPack / buyGood) need the player on the merchant's hex AND the `moves` counter the window was opened with
//   (reason 'gone' otherwise), so a stale window can never trade with a merchant who has left.
// The merchant buys NOTHING on the map. Goods bought here go into the BACKPACK (no teleporting to the chest); steps go to the player.
// PRICE OFFERS: +25..50 % (steps of 5) on one mineral at the home merchant for 8..12 min. Mineral = orders.candidates(state)
//   (coal + unlocked non-filler minerals, price >= MIN_TRADE_PRICE), two different ones when possible.
//   The bonus covers `cap` units = orders.contractCap = round(unitsPerMin x minutes x 0.6) (see contracts.js: no stacking with surges).
//   Fee = max(FEE_MIN, round5(FEE_FRAC x pct/100 x cap x base price)): 40 % of the most the bonus can be worth.
import { hexOf, passableOf, seedOf, codeOf } from './mapApi.js';
import { bridgesVersion, bridgeNeighbours } from './bridges.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { distance, neighbors, ring, key } from './hex.js';
import { VIEW_RADIUS } from '../data/discoveries.js';
import { mulberry32, hash32 } from '../../shared/rng.js';
import { candidates, contractCap } from '../../shop/model/orders.js';
import { addContract, clampPct, MAX_ACTIVE, PCT_MIN, PCT_MAX, PCT_EPIC, MIN_MIN, MIN_MAX, CAP_MAX } from '../../shop/model/contracts.js';
import { STEP_PRICE, STEPS_PER_PACK, WOOD_PRICE, ROPE_PRICE } from '../../shop/model/economy.js';
import { markSeen } from '../../shop/model/museum.js';
import { gearHeld, grantGear, GEAR_KINDS } from './gear.js';
import { freeWeight, stackWeight } from '../../mine/model/backpack.js';
import { spend } from '../../shared/cashLog.js';

export const STEPS_EVERY = 6;
export const TIME_EVERY_S = 8 * 60;
// HOME_MAX (8) must stay below CACHE_MIN_D (10, map/data/discoveries.js): the merchant never stands on a gear-cache hex, so hexAtFull and hexAt agree on his hexes (tests/gear7.test.js asserts it).
export const MOVE_MIN = 2, MOVE_MAX = 4, HOME_MAX = 8;
export const ISLAND_HOP = 0.3;                      // Saaristo with bridges: the share of his moves that go to another reached island
export const FEE_MIN = 50, FEE_FRAC = 0.4;
export const DISCOUNT = 0.8;
export const STEP_PACK_LIMIT = 1;
export const OFFERS = 2;
export const EPIC_CHANCE = 0.06, EPIC_CAP_FRAC = 0.75;          // the Eeppinen offer (chunk 7)
export const GEAR_CHANCE = 0.25, GEAR_PRICE = [2500, 4000];    // the T1 gear offer: per stop, price range ($, whole 50)
const HOME = { q: 0, r: 0 };
const dist0 = (h) => distance(h, HOME);
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(x * 100) / 100;

/** `w` (state or bare seed) with its seed as an unsigned 32-bit number: the merchant's hexes were always drawn from `seed >>> 0`. */
const unsignedWorld = (w) => (typeof w === 'number' ? w >>> 0 : { seed: w.seed >>> 0, map: w.map });
const reachCache = new Map();
const REACH_CAP = 6000;                             // island maps: the flood fill stops here (about 100 islands; a stub generator that is passable everywhere must not run away)
/** Passable hexes the merchant may stand on, connected to home over passable hexes (flood fill, cached per seed, map code and bridges version). `w` = the state (or a bare seed).
 *  Continents: within HOME_MAX of home. Islands (code 2): no radius, the islands the built bridges join to the start island (the bridges version is in the cache key). */
function reachable(w) {
  const isl = codeOf(w) === 2, ck = seedOf(w) + ':' + codeOf(w) + ':' + (isl ? bridgesVersion(w) : 0);
  let set = reachCache.get(ck);
  if (set) return set;
  set = new Set([key(0, 0)]);
  const queue = [HOME];
  for (let i = 0; i < queue.length && set.size < REACH_CAP; i++) {
    const c = queue[i];
    for (const n of neighbors(c.q, c.r)) {
      const k = key(n.q, n.r);
      if (set.has(k) || (!isl && dist0(n) > HOME_MAX) || !passableOf(w, n.q, n.r)) continue;
      set.add(k); queue.push(n);
    }
  }
  if (reachCache.size > 8) reachCache.clear();
  reachCache.set(ck, set);
  return set;
}
/** Island maps: the lattice cells the merchant may stop on while the player stands at `pos`: the player's island and the islands one built bridge from it (null = no limit). */
function nearCells(w, pos) {
  if (codeOf(w) !== 2 || !pos) return null;
  const h = hexOf(w, pos.q, pos.r);
  if (!h.island) return null;
  return new Set([h.island, ...bridgeNeighbours(w, h.island)]);
}

const emptyWanderer = (h) => ({ q: h.q, r: h.r, moves: 0, stepsSince: 0, tSince: 0, offers: [], goods: [], stepsBought: 0, soldOut: {} });

function candidatesAround(w, from, dMin, dMax, avoid, near) {
  const ok = reachable(w), out = [];
  for (let d = dMin; d <= dMax; d++) for (const h of ring(from.q, from.r, d)) {
    const k = key(h.q, h.r);
    if (!ok.has(k) || k === key(0, 0) || (avoid && avoid.q === h.q && avoid.r === h.r)) continue;
    const hx = hexOf(w, h.q, h.r);
    if (hx.disc) continue;                               // never share a hex with a find (its pop-up would clash)
    if (hx.terrain === 'sea' || (near && !near.has(hx.island))) continue;   // islands: never on a bridge's planks, never far from the player's island
    out.push(h);
  }
  return out;
}
/** Island maps: every land hex of the reached islands (in flood-fill order) the merchant may stop on, `other` = a cell key to leave out (the island he is on), `avoid` = the player's hex. */
function landHexes(w, near, avoid, from, otherThan) {
  const out = [];
  for (const k of reachable(w)) {
    const [q, r] = k.split(',').map(Number), hx = hexOf(w, q, r);
    if (hx.disc || hx.terrain === 'sea' || k === key(0, 0) || (avoid && avoid.q === q && avoid.r === r) || (from && from.q === q && from.r === r)) continue;
    if ((near && !near.has(hx.island)) || (otherThan && hx.island === otherThan)) continue;
    out.push({ q, r });
  }
  return out;
}

/** Fresh merchant for a new game: 3-5 hexes from home (fogged at the start: the view radius is 2), never on `avoid` (the player's hex when migrating). Offers are made on the first visit. */
export function createWanderer(w, avoid) {
  w = unsignedWorld(w);
  const rnd = mulberry32(hash32(seedOf(w), 0, 5511));
  let c = candidatesAround(w, HOME, 3, 5, avoid);
  if (!c.length) c = candidatesAround(w, HOME, 1, HOME_MAX, avoid);
  const h = c.length ? c[Math.floor(rnd() * c.length) % c.length] : { q: 1, r: 0 };
  return emptyWanderer(h);
}

/** Next hex for move number `moves` (pure): 2-4 away from `from`, falling back to any reachable hex 1..HOME_MAX when nothing fits. */
export function pickHex(w, from, moves, avoid) {
  w = unsignedWorld(w);
  const rnd = mulberry32(hash32(seedOf(w), moves, 5512)), isl = codeOf(w) === 2;
  const near = isl ? nearCells(w, avoid) : null;
  if (isl && bridgesVersion(w) && mulberry32(hash32(seedOf(w), moves, 5515))() < ISLAND_HOP) {   // Saaristo: now and then he sails on to another reached island (a bridge may be longer than his 2-4 hex move)
    const here = hexOf(w, from.q, from.r).island, c = landHexes(w, near, avoid, from, here);
    if (c.length) return c[Math.floor(rnd() * c.length) % c.length];
  }
  let c = candidatesAround(w, from, MOVE_MIN, MOVE_MAX, avoid, near);
  if (!c.length && isl) c = landHexes(w, near, avoid, from, null);
  else if (!c.length) c = candidatesAround(w, HOME, 1, HOME_MAX, avoid).filter((h) => !(h.q === from.q && h.r === from.r));
  if (!c.length) return { q: from.q, r: from.r };
  return c[Math.floor(rnd() * c.length) % c.length];
}

const round5 = (x) => Math.round(x / 5) * 5;
/** Fee of an offer: 40 % of pct x cap x base price, at least 50 $, in whole 5 $. */
export const offerFee = (mat, pct, cap) => Math.max(FEE_MIN, round5(FEE_FRAC * pct / 100 * cap * MATERIALS[mat].price));

/** Offers are drawn here so they are deterministic for (seed, moves, candidates, progress). */
export function makeOffers(state, moves) {
  const rnd = mulberry32(hash32(state.seed >>> 0, moves, 5513));
  let pool = candidates(state).slice();
  const out = [];
  for (let i = 0; i < OFFERS && pool.length; i++) {
    const mat = pool.splice(Math.floor(rnd() * pool.length) % pool.length, 1)[0];
    const pct = PCT_MIN + 5 * Math.floor(rnd() * ((PCT_MAX - PCT_MIN) / 5 + 1));
    const mins = MIN_MIN + Math.floor(rnd() * (MIN_MAX - MIN_MIN + 1));
    const cap = contractCap(state, mat, mins);
    out.push({ mat, pct, mins, fee: offerFee(mat, pct, cap), cap });
  }
  const epic = rnd();                                   // appended draw (chunk 7): a stop made before it existed never has it
  if (out.length && epic < EPIC_CHANCE) { const o = out[0]; o.pct = PCT_EPIC; o.cap = Math.max(1, Math.round(o.cap * EPIC_CAP_FRAC)); o.fee = offerFee(o.mat, o.pct, o.cap); }   // "Eeppinen tarjous": +75 % on 0.75 x the normal cap
  return out;
}
/** Quality tier (1 Tavallinen .. 4 Eeppinen) that colours an offer by its size: +25-30 %, +35-40 %, +45-50 %, +75 %. */
export const offerTier = (pct) => (pct >= PCT_EPIC ? 4 : pct >= 45 ? 3 : pct >= 35 ? 2 : 1);

/** The goods of a stop. With `state` (chunk 7) a stop may also carry ONE T1 gear piece (25 %, for a kind the player lacks, 2 500-4 000 $): key 'gear:heat1' / 'gear:cold1', drawn after the old draws so wood, rope and every earlier stock stay as they were. */
export function makeGoods(seed, moves, state) {
  const rnd = mulberry32(hash32(seed >>> 0, moves, 5514));
  const kinds = rnd() < 0.5 ? ['wood', 'rope'] : ['rope', 'wood'];
  const count = 1 + Math.floor(rnd() * 2);
  const out = kinds.slice(0, count).map((k) => {
    const n = k === 'wood' ? 10 + 5 * Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 3);
    return { key: k, n, price: r2(n * (k === 'wood' ? WOOD_PRICE : ROPE_PRICE) * DISCOUNT) };
  });
  const roll = rnd(), pickKind = rnd(), pickPrice = rnd();
  if (state && roll < GEAR_CHANCE) {
    const lacking = GEAR_KINDS.filter((k) => gearHeld(state, k) < 1);
    if (lacking.length) out.push({ key: 'gear:' + lacking[Math.floor(pickKind * lacking.length) % lacking.length] + '1', n: 1, price: GEAR_PRICE[0] + 50 * Math.floor(pickPrice * ((GEAR_PRICE[1] - GEAR_PRICE[0]) / 50 + 1)) });
  }
  return out;
}
export const isGearGood = (g) => !!g && typeof g.key === 'string' && /^gear:(heat|cold)1$/.test(g.key);
/** { kind, tier } of a gear good. */
export const gearOf = (g) => ({ kind: g.key.slice(5, g.key.length - 1), tier: Number(g.key.slice(-1)) });
export const stepPackPrice = () => r2(STEP_PRICE * STEPS_PER_PACK * DISCOUNT);

function ensure(state) { return state.wanderer || (state.wanderer = createWanderer(state)); }

/** Offers and goods for the current stop (made lazily so they use the player's present unlocks). */
export function ensureStock(state) {
  const w = ensure(state);
  if (!w.offers.length && !w.soldOut.offersMade) { w.offers = makeOffers(state, w.moves); w.soldOut.offersMade = true; }
  if (!w.goods.length && !w.soldOut.goodsMade) { w.goods = makeGoods(state.seed, w.moves, state); w.soldOut.goodsMade = true; }
  return w;
}

/** Move to the next hex now. Resets counters and stock. */
export function moveWanderer(state) {
  const w = ensure(state);
  const moves = w.moves + 1;
  const h = pickHex(state, { q: w.q, r: w.r }, moves, state.map && state.map.pos);
  Object.assign(w, { q: h.q, r: h.r, moves, stepsSince: 0, tSince: 0, offers: [], goods: [], stepsBought: 0, soldOut: {} });
  ensureStock(state);
  return w;
}

/** The player took one map step. Returns true when the merchant moved. */
export function onPlayerStep(state) {
  const w = ensure(state);
  w.stepsSince++;
  if (w.stepsSince >= STEPS_EVERY) { moveWanderer(state); return true; }
  return false;
}

/** Game time passed (seconds). Returns true when the merchant moved. */
export function tickWanderer(state, dt) {
  const w = ensure(state);
  if (!(dt > 0)) return false;
  w.tSince += dt;
  if (w.tSince >= TIME_EVERY_S) { moveWanderer(state); return true; }
  return false;
}

export const wandererAt = (state, q, r) => !!state.wanderer && state.wanderer.q === q && state.wanderer.r === r;
export const secondsToMove = (state) => Math.max(0, Math.ceil(TIME_EVERY_S - ensure(state).tSince));

/** Repair a loaded merchant (never throws). */
export function sanitizeWanderer(raw, world) {   // (the merchant may legitimately share the player's hex: that is the open window)
  const d = createWanderer(world);
  if (!raw || typeof raw !== 'object') return d;
  const q = Math.round(raw.q), r = Math.round(raw.r);
  const w = fin(q) && fin(r) && reachable(unsignedWorld(world)).has(key(q, r)) && hexOf(unsignedWorld(world), q, r).terrain !== 'sea' ? emptyWanderer({ q, r }) : d;   // (islands: never on a bridge's planks; continents have no sea)
  if (fin(raw.moves) && raw.moves >= 0) w.moves = Math.floor(raw.moves);
  if (fin(raw.stepsSince) && raw.stepsSince >= 0) w.stepsSince = Math.min(STEPS_EVERY - 1, Math.floor(raw.stepsSince));
  if (fin(raw.tSince) && raw.tSince >= 0) w.tSince = Math.min(TIME_EVERY_S - 1, raw.tSince);
  if (fin(raw.stepsBought) && raw.stepsBought >= 0) w.stepsBought = Math.min(STEP_PACK_LIMIT, Math.floor(raw.stepsBought));
  const so = raw.soldOut && typeof raw.soldOut === 'object' ? raw.soldOut : {};
  for (const k of ['o0', 'o1', 'steps', 'g0', 'g1', 'g2']) if (so[k] === true) w.soldOut[k] = true;
  const offers = [];
  for (const o of Array.isArray(raw.offers) ? raw.offers : []) {
    if (!o || offers.length >= OFFERS) continue;
    const mat = Number(o.mat);
    if (!Number.isInteger(mat) || !(mat > 0 && MATERIALS[mat] && MATERIALS[mat].price > 0) || !fin(o.pct) || !fin(o.mins) || !fin(o.fee) || !fin(o.cap) || o.cap < 1) continue;
    offers.push({ mat, pct: clampPct(o.pct), mins: Math.min(MIN_MAX, Math.max(MIN_MIN, Math.round(o.mins))), fee: Math.min(5000, Math.max(FEE_MIN, Math.round(o.fee))), cap: Math.min(CAP_MAX, Math.round(o.cap)) });
  }
  const goods = [];
  for (const g of Array.isArray(raw.goods) ? raw.goods : []) {
    const gear = isGearGood(g);
    if (!g || goods.length >= 3 || (g.key !== 'wood' && g.key !== 'rope' && !gear) || !fin(g.n) || g.n < 1 || g.n > 30 || !fin(g.price) || g.price < 0) continue;
    goods.push({ key: g.key, n: gear ? 1 : Math.round(g.n), price: gear ? Math.min(GEAR_PRICE[1], Math.max(GEAR_PRICE[0], r2(g.price))) : Math.min(1000, r2(g.price)) });
  }
  if (offers.length) { w.offers = offers; w.soldOut.offersMade = true; }
  if (goods.length) { w.goods = goods; w.soldOut.goodsMade = true; }
  return w;
}

// ---- shop actions. All return { ok } or { ok:false, reason }.
// Each needs the player on the merchant's hex and `moves` = the counter the window was opened with (else reason 'gone').
const EPS = 1e-6;
const there = (state, w, moves) => w.moves === moves && !!state.map && !!state.map.pos && state.map.pos.q === w.q && state.map.pos.r === w.r;

/** Why offer `i` cannot be accepted right now: 'sold' | 'max' | 'dup' | 'money' | null (the window greys the button and says why). */
export function offerBlock(state, i) {
  const w = ensureStock(state), o = w.offers[i];
  if (!o || w.soldOut['o' + i]) return 'sold';
  if ((state.contracts || []).some((c) => c.mat === o.mat)) return 'dup';
  if (contractsFull(state)) return 'max';
  if (state.money + EPS < o.fee) return 'money';
  return null;
}

/** Accept price offer `i`: pays the fee and starts a contract. Reasons: 'gone' | 'sold' | 'money' | 'max' | 'dup'. */
export function acceptOffer(state, i, moves) {
  const w = ensureStock(state), o = w.offers[i];
  if (!there(state, w, moves) || !o) return { ok: false, reason: 'gone' };
  if (w.soldOut['o' + i]) return { ok: false, reason: 'sold' };
  if (state.money + EPS < o.fee) return { ok: false, reason: 'money' };
  const res = addContract(state, o.mat, o.pct, o.mins, o.cap);
  if (!res.ok) return res;
  spend(state, o.fee, 'contract');
  w.soldOut['o' + i] = true;
  return { ok: true, fee: o.fee };
}
export const contractsFull = (state) => (state.contracts || []).length >= MAX_ACTIVE;

/** Buy the discounted 5-pack of map steps (one per stop). Reasons: 'gone' | 'sold' | 'money'. */
export function buyStepPack(state, moves) {
  const w = ensureStock(state);
  if (!there(state, w, moves)) return { ok: false, reason: 'gone' };
  if (w.stepsBought >= STEP_PACK_LIMIT) return { ok: false, reason: 'sold' };
  const price = stepPackPrice();
  if (state.money + EPS < price) return { ok: false, reason: 'money' };
  spend(state, price, 'steps');
  state.player.steps += STEPS_PER_PACK;
  w.stepsBought++;
  if (w.stepsBought >= STEP_PACK_LIMIT) w.soldOut.steps = true;
  return { ok: true, steps: STEPS_PER_PACK, price };
}

/** Buy goods slot `i` into the BACKPACK. Reasons: 'gone' | 'sold' | 'money' | 'full'. */
export function buyGood(state, i, moves) {
  const w = ensureStock(state), g = w.goods[i];
  if (!there(state, w, moves) || !g) return { ok: false, reason: 'gone' };
  if (w.soldOut['g' + i]) return { ok: false, reason: 'sold' };
  if (isGearGood(g)) {                       // gear goes on the player, not into the backpack; a held tier is never replaced
    const { kind, tier } = gearOf(g);
    if (gearHeld(state, kind) >= tier) return { ok: false, reason: 'owned' };
    if (state.money + EPS < g.price) return { ok: false, reason: 'money' };
    spend(state, g.price, 'gear:' + kind);
    grantGear(state, kind, tier);
    w.soldOut['g' + i] = true;
    return { ok: true, key: g.key, n: 1, price: g.price, gear: { kind, tier } };
  }
  if (state.money + EPS < g.price) return { ok: false, reason: 'money' };
  if (stackWeight(state, g.key, g.n) > freeWeight(state, g.key) + 1e-9) return { ok: false, reason: 'full' };
  spend(state, g.price, 'item:' + g.key);
  state.backpack.items[g.key] = Math.round(((state.backpack.items[g.key] || 0) + g.n) * 1000) / 1000;
  markSeen(state, g.key);
  w.soldOut['g' + i] = true;
  return { ok: true, key: g.key, n: g.n, price: g.price };
}

/** True when `hex` is inside the player's view of the merchant's hex (he does not run away from someone who can see him). */
export const wandererInView = (state, hex) => !!state.wanderer && distance(state.wanderer, hex) <= VIEW_RADIUS;
