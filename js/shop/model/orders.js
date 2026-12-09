// Order board: 3 open delivery orders for ONE mineral each. Pure model (no DOM), seeded from state.seed + a counter, so the board is
// deterministic given the saved state and the game time fed to tickOrders().
//
// MINERAL: Common non-filler (coal) always, plus minerals in state.mine.unlocked. Fillers (soil, sand, clay, gravel, granite,
//   limestone) never. An open order's mineral is avoided for a new one while another candidate exists.
// TIME LIMIT: random 6..12 min of game time (orders tick on the same clock as the market: mine, shop, map; not while regenerating).
// ESTIMATED INCOME  estRate ($/min) = estimateIncome(state), NOT from the player's own sales (that would be an exploit):
//   depth progress  d = (mine depth m - 50) / 100            (50 m start, 150 m max; claims.mineDepth = depthFor(drills))
//   upgrade progress a = mean(effLevel(level) of the 4 lines) / 10   (levels 11-15 count as 0.8 .. 0.4 each, so effective 13 at level 15)
//   x = (d + a) / 2, piecewise linear through (x=0: 260 $/min) -> (x=0.35: 430, i.e. 80 m + level 4) -> (x=1: 1650, 150 m + level 10)
//   -> (x=1.15: 2000, 150 m + level 15 = effective 13) -> (x=1.65: 3000, the 50-level ladder: level 50 = effective 24.75, so a reaches 2.5 and x 1.65 only with a deep mine).
// QUANTITY:
//   target = estRate x minutes x share / (base price x 1.95)         share = random 0.25..0.35 (1.95 = mean reward multiplier)
//   cellsPerMin = 110 x estRate / 260                                 (digging incl. trips, scales with income)
//   unitsPerMin(mat) = cellsPerMin x CELL_SHARE[mat] x yield[mat]     (CELL_SHARE = fraction of cells that are this mineral)
//   cap = 0.4 x unitsPerMin x minutes
//   qty = max(5, round(min(target, cap)))
//   The per-mineral cap is divided by the number of open orders of the same mineral (including the new one).
// REWARD = max(200, round(qty x base price + estRate x minutes x random 0.12..0.20)). Not affected by the market, no selling pressure.
// REFILL DELAY: a completed or expired slot stays empty for random 60..120 s of game time (wait[] holds the readyAt of each empty slot),
//   so a full storage cannot finish orders back to back. A board that has never been filled (new game / old save) fills at once.
// DELIVERY: from the backpack first, then storage, in whole cents; sub-cent dust stays in the bag. Partial deliveries accumulate.
//   Expired orders vanish with their partial deliveries.
// state.orders = { list: [{ id, mat, qty, reward, expiresAt, delivered }], wait: [readyAt], next, counter (RNG counter), t (game seconds) }
import { MATERIALS, MAT_INDEX, MIN_TRADE_PRICE } from '../../mine/data/materials.js';
import { DEPTH, depthFor } from '../../mine/data/depth.js';
import { LINES, effLevel } from '../data/upgrades.js';
import { mulberry32, hash32 } from '../../shared/rng.js';
import { FILLER } from './market.js';

export const SLOTS = 3;
export const TIME_MIN_S = 6 * 60, TIME_MAX_S = 12 * 60;
export const SHARE_MIN = 0.25, SHARE_MAX = 0.35;
export const MULT_MIN = 1.6, MULT_MAX = 2.3, MULT_MEAN = 1.95;
export const MIN_QTY = 5, MIN_REWARD = 200, CAP_FRAC = 0.4;
export const BONUS_MIN = 0.12, BONUS_MAX = 0.20;       // x estRate x minutes
export const REFILL_MIN_S = 60, REFILL_MAX_S = 120;
export const INCOME_ANCHORS = [[0, 260], [0.35, 430], [1, 1650], [1.15, 2000], [1.65, 3000]];   // [progress x, $/min]
export const CELLS_PER_MIN_START = 110;
export const CELL_SHARE = { coal: 0.07, iron: 0.075, copper: 0.05, tin: 0.04, quartz: 0.03, silver: 0.02,
  gold: 0.012, garnet: 0.015, soapstone: 0.04, slate: 0.04, malachite: 0.015, chalk: 0.05, schist: 0.05,   // phase 1 (chalk is filler, never ordered)
  bogiron: 0.03, amber: 0.012, bogoak: 0.008, marble: 0.04, lead: 0.03, zinc: 0.028, fluorite: 0.012, fossil: 0.01, opal: 0.00002,   // phase 2 (mud, peat, red sand, sandstone are filler)
  mud: 0.1, peat: 0.1, redsand: 0.1, sandstone: 0.1,
  ash: 0.1, basalt: 0.1, kimberlite: 0.1, ember: 0.03, chalcedony: 0.02, amethyst: 0.01, obsidian: 0.00006, ancient: 0.005, topaz: 0.006, diamond: 0.002,   // phase 4
  snow: 0.1, glacierIce: 0.1, scheelite: 0.00003,   // phase 5 (fells; snow and ice are filler)
  nickel: 0.0003, petrifiedWood: 0.0003, cobalt: 0.0002, jade: 0.00005, platinum: 0.00003, meteoricIron: 0.00001, sapphire: 0.00001, breccia: 0.1 };   // chunk 9 (river / crater zones only, like scheelite: rough, re-measure in tests/riverCrater.test.js; breccia is filler, meteoric iron and sapphire are Legendary: never ordered)
// opal / obsidian / scheelite: measured whole-mine share of solid cells (v6, 3 seeds 11/777/31337, w480 h150 m, all five zones on, everything unlocked): opal 0.00012, obsidian 0.00038, scheelite 0.00009 (zone-only materials; 0 without their zone)
// v7 re-measure (sparse zones, 8-18 % of the area): opal 0.000015, obsidian 0.000057, scheelite 0.000029 (3 seeds 11/777/31337, w640 h150 m, all five zones on, everything unlocked; counts 16 / 61 / 31 of ~1.07M solid cells); the table holds them rounded up
export const CELL_SHARE_DEFAULT = 0.03;

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(x * 100) / 100;
const orderable = (id) => Number.isInteger(id) && id > 0 && !!MATERIALS[id] && MATERIALS[id].price >= MIN_TRADE_PRICE && MATERIALS[id].rarity !== 'Legendary' && !FILLER.has(id);   // Legendary: too rare to fulfil
const COMMON = MATERIALS.map((m, i) => i).filter((i) => orderable(i) && MATERIALS[i].rarity === 'Common' && MATERIALS[i].cls !== 'base');

export const createOrders = () => ({ list: [], wait: [], next: 1, counter: 0, t: 0 });

/** Estimated $/min of a player with this progress (depth + upgrades). Never reads the player's sales. */
export function estimateIncome(state) {
  const drills = (state.map && Array.isArray(state.map.drills) ? state.map.drills.length : 0);
  const depth = depthFor(drills, state.mine && state.mine.genVersion);
  const d = Math.min(1, (depth - DEPTH.BASE_M) / (DEPTH.MAX_M - DEPTH.BASE_M));   // progress is normalised to the old 150 m range (a deep v6 mine saturates it)
  const up = (state.player && state.player.upgrades) || {};
  const lines = Object.keys(LINES);
  const a = lines.reduce((s, k) => s + effLevel(fin(up[k]) ? up[k] : 0), 0) / lines.length / 10;
  const x = Math.min(INCOME_ANCHORS[INCOME_ANCHORS.length - 1][0], Math.max(0, (d + a) / 2));
  for (let i = 1; i < INCOME_ANCHORS.length; i++) {
    const [x1, y1] = INCOME_ANCHORS[i];
    if (x <= x1) { const [x0, y0] = INCOME_ANCHORS[i - 1]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  }
  return INCOME_ANCHORS[INCOME_ANCHORS.length - 1][1];
}

/** Units of a mineral the player can dig per minute at the current depth / upgrades (rough). */
export function unitsPerMin(state, matId) {
  const m = MATERIALS[matId];
  const cells = CELLS_PER_MIN_START * estimateIncome(state) / INCOME_ANCHORS[0][1];
  return cells * (CELL_SHARE[m.id] || CELL_SHARE_DEFAULT) * (m.yield || 1);
}

export const CONTRACT_CAP_FRAC = 0.6;
/** Units a price contract of `minutes` covers: 60 % of what the player is estimated to dig in that time (unitsPerMin). At least 1. */
export const contractCap = (state, matId, minutes) => Math.max(1, Math.round(unitsPerMin(state, matId) * minutes * CONTRACT_CAP_FRAC));

/** Minerals an order may ask for in this state. */
export function candidates(state) {
  const un = ((state.mine && state.mine.unlocked) || []).map(Number).filter(orderable);
  return [...new Set([...COMMON, ...un])].sort((a, b) => a - b);
}

function generate(state, o) {
  const rnd = mulberry32(hash32(state.seed >>> 0, o.counter, 7331));
  o.counter++;
  let cand = candidates(state);
  const open = new Set(o.list.map((x) => x.mat));
  const free = cand.filter((id) => !open.has(id));
  if (free.length) cand = free;
  const mat = cand[Math.floor(rnd() * cand.length) % cand.length];
  const seconds = Math.round(TIME_MIN_S + rnd() * (TIME_MAX_S - TIME_MIN_S));
  const minutes = seconds / 60;
  const share = SHARE_MIN + rnd() * (SHARE_MAX - SHARE_MIN);
  const base = MATERIALS[mat].price;
  const bonus = BONUS_MIN + rnd() * (BONUS_MAX - BONUS_MIN);
  const sameOpen = o.list.filter((x) => x.mat === mat).length + 1;
  const est = estimateIncome(state);
  const target = est * minutes * share / (base * MULT_MEAN);
  const cap = CAP_FRAC * unitsPerMin(state, mat) * minutes / sameOpen;
  const qty = Math.max(MIN_QTY, Math.round(Math.min(target, cap)));
  const reward = Math.max(MIN_REWARD, Math.round(qty * base + est * minutes * bonus));
  o.list.push({ id: o.next++, mat, qty, reward, expiresAt: o.t + seconds, delivered: 0 });
}

/** Repair a loaded board: bad orders are dropped, numbers clamped. Never throws. */
export function sanitizeOrders(raw) {
  const o = createOrders();
  if (!raw || typeof raw !== 'object') return o;
  if (fin(raw.t) && raw.t >= 0) o.t = raw.t;
  if (fin(raw.counter) && raw.counter >= 0) o.counter = Math.floor(raw.counter);
  if (fin(raw.next) && raw.next >= 1) o.next = Math.floor(raw.next);
  const seen = new Set();
  const maxReward = INCOME_ANCHORS[INCOME_ANCHORS.length - 1][1] * (TIME_MAX_S / 60) * BONUS_MAX;   // largest possible income bonus
  for (const r of Array.isArray(raw.list) ? raw.list : []) {
    if (!r || o.list.length >= SLOTS) continue;
    const mat = Number(r.mat), id = Number(r.id);
    if (!orderable(mat) || !fin(r.qty) || !fin(r.reward) || r.reward < 0 || !fin(r.expiresAt) || !Number.isInteger(id) || id < 1 || seen.has(id)) continue;
    const qty = Math.round(r.qty);
    if (qty < 1) continue;
    const delivered = fin(r.delivered) ? r2(Math.min(Math.max(0, r.delivered), qty - 0.01)) : 0;
    const expiresAt = Math.min(r.expiresAt, o.t + TIME_MAX_S);
    const reward = Math.min(Math.round(r.reward), Math.max(MIN_REWARD, Math.round(qty * MATERIALS[mat].price * MULT_MAX + maxReward)));
    seen.add(id);
    o.list.push({ id, mat, qty, reward, expiresAt, delivered });
    if (id >= o.next) o.next = id + 1;
  }
  for (const w of Array.isArray(raw.wait) ? raw.wait : []) {
    if (o.list.length + o.wait.length >= SLOTS) break;
    if (fin(w)) o.wait.push(Math.min(w, o.t + REFILL_MAX_S));
  }
  return o;
}

function startWait(state, o) {
  const rnd = mulberry32(hash32(state.seed >>> 0, o.counter, 9157));
  o.counter++;
  o.wait.push(o.t + REFILL_MIN_S + rnd() * (REFILL_MAX_S - REFILL_MIN_S));
}

/** Advance the board by dt seconds of game time: expire (slot waits 60..120 s), fill slots whose wait is over.
 *  Returns { expired, lost (expired orders that had deliveries), created }. */
export function tickOrders(state, dt = 0) {
  const o = state.orders || (state.orders = createOrders());
  if (!Array.isArray(o.wait)) o.wait = [];
  if (fin(dt) && dt > 0) o.t += dt;
  const gone = o.list.filter((x) => x.expiresAt <= o.t);
  if (gone.length) o.list = o.list.filter((x) => x.expiresAt > o.t);
  for (let i = 0; i < gone.length; i++) startWait(state, o);
  let created = 0;
  const ready = o.wait.filter((w) => w <= o.t).length;
  if (ready) o.wait = o.wait.filter((w) => w > o.t);
  for (let i = 0; i < ready && o.list.length < SLOTS; i++) { generate(state, o); created++; }
  while (o.list.length + o.wait.length < SLOTS) { generate(state, o); created++; }   // never-filled board: no delay
  return { expired: gone.length, lost: gone.filter((x) => x.delivered > 0).length, created };
}

const bagAmount = (bag, key) => { const v = bag && bag.items ? Number(bag.items[key]) : 0; return Number.isFinite(v) ? Math.max(0, v) : 0; };
const cents = (x) => Math.floor(x * 100 + 1e-6);   // whole cents available (1e-6 absorbs float error such as 4.35*100)
/** Units of a mineral that can be delivered over backpack + storage (whole cents per bag). */
export const haveMat = (state, matId) => (cents(bagAmount(state.backpack, matId)) + cents(bagAmount(state.storage, matId))) / 100;
/** Units still missing for an order. */
export const remaining = (ord) => Math.max(0, r2(ord.qty - ord.delivered));

/** Takes up to `needC` cents from the bag; returns the cents taken. Dust below one cent stays in the bag. */
function takeFrom(bag, key, needC) {
  const have = bagAmount(bag, key);
  const used = Math.min(cents(have), needC);
  if (used <= 0) return 0;
  const left = Math.round((have - used / 100) * 1e6) / 1e6;
  if (left <= 1e-6) delete bag.items[key]; else bag.items[key] = left;
  return used;
}

/** Deliver what the player has for order `id` (backpack first, then storage). Returns { given, done, reward }. */
export function deliver(state, id) {
  const o = state.orders;
  const idx = o ? o.list.findIndex((x) => x.id === id) : -1;
  if (idx < 0) return { given: 0, done: false, reward: 0 };
  const ord = o.list[idx];
  const needC = Math.round(remaining(ord) * 100);
  let givenC = 0;
  for (const bag of [state.backpack, state.storage]) { if (givenC >= needC) break; givenC += takeFrom(bag, ord.mat, needC - givenC); }
  const given = givenC / 100;
  ord.delivered = (Math.round(ord.delivered * 100) + givenC) / 100;
  if (givenC >= needC && needC > 0) {
    o.list.splice(idx, 1);
    state.money = r2(state.money + ord.reward);
    startWait(state, o);
    return { given, done: true, reward: ord.reward };
  }
  return { given, done: false, reward: 0 };
}

/** Seconds until the next empty slot refills (null when none waits). */
export const nextReadyIn = (state, k = 0) => {
  const w = (state.orders.wait || []).slice().sort((a, b) => a - b)[k];
  return w === undefined ? null : Math.max(0, Math.ceil(w - state.orders.t));
};
