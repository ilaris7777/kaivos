// Living prices for selling minerals. Pure model (no DOM); all randomness is seeded from state.seed + tick counter,
// so the market is deterministic given the saved state and the game time fed to tickMarket().
//
//   unit price = base sellPrice x rate[mat] x surge multiplier x D / (D + supply[mat])
//   batch of n units = base x rate x surge x D x ln((D + s + n) / (D + s))        (integral of the unit price)
//
// RATE: mean-reverting random walk (Ornstein-Uhlenbeck on the log rate), one step per TICK_S = 5 s of game time:
//     x' = x (1 - THETA) + sigma * z,   rate = clamp(exp(x), 0.5, 2),   z ~ N(0,1)
// Variance of x after k ticks from x = 0:  sigma^2 (1 - (1-THETA)^(2k)) / (1 - (1-THETA)^2).
// With THETA = 0.06 and k = 24 (2 minutes) sd(x) = 2.855 sigma. Sigma per rarity is chosen so the 10-90 % range of the rate
// after 2 minutes is about 0.83-1.19 (Common), 0.72-1.30 (Uncommon), 0.69-1.42 (Rare): sd(x) = 0.140 / 0.230 / 0.283,
// i.e. sigma = 0.049 / 0.0806 / 0.0991 per tick.
// SUPPLY: +n per unit sold, decays with half-life 120 s (applied every tick). D per rarity, filler materials 2500.
// SURGE: one mineral at a time gets x1.25..1.45 for 150 s. The next one is due 60..150 s AFTER the previous one ended (mean gap
//   105 s, so a surge is active about 150 / (150 + 105) = 59 % of the time), never overlapping and never the same mineral twice
//   in a row (unless it is the only candidate). Candidates: Common, unlocked or held minerals; filler (soil, sand, ...) and cheap minerals (base price < MIN_TRADE_PRICE) never.
// HISTORY: one unit-price sample per 10 s, last 30; `last` = unit price at the player's last shop visit (markSeen).
import { MATERIALS, MAT_INDEX, MIN_TRADE_PRICE, isFiller } from '../../mine/data/materials.js';
import { mulberry32, hash32 } from '../../shared/rng.js';

export const TICK_S = 5;
export const THETA = 0.06;
export const SIGMA = { Common: 0.0490, Uncommon: 0.0806, Rare: 0.0991, Epic: 0.1100, Legendary: 0.12 };   // Epic (bog oak, opal): a little wilder than Rare; Legendary (diamond) 0.12 (plan phase 4; Depths says 0.15)
export const RATE_MIN = 0.5, RATE_MAX = 2;
export const RATE_RANGE_LEGENDARY = [0.75, 1.4];   // Legendary (diamond) price swings are capped tighter
export const rateBounds = (id) => (MATERIALS[id] && MATERIALS[id].rarity === 'Legendary' ? RATE_RANGE_LEGENDARY : [RATE_MIN, RATE_MAX]);
export const DEPTH = { Common: 1000, Uncommon: 400, Rare: 300, Epic: 200, Legendary: 120 };   // Legendary: plan phase 4 (Depths says 8, far too thin a market for a mineral that is sold in tens)
export const FILLER_DEPTH = 2500;
export const FILLER = new Set(['soil', 'sand', 'clay', 'gravel', 'granite', 'limestone', 'chalk', 'mud', 'peat', 'redsand', 'sandstone'].map((id) => MAT_INDEX[id]));
for (const [i, m] of MATERIALS.entries()) if (isFiller(m)) FILLER.add(i);   // materials flagged `filler` (basalt, kimberlite, ash)
export const SUPPLY_HALF_LIFE_S = 120;
export const SURGE = { min: 1.25, max: 1.45, durationS: 150, gapMin: 60, gapMax: 150 };
export const HIST_EVERY_TICKS = 2, HIST_LEN = 30;

const SUPPLY_DECAY = Math.pow(0.5, TICK_S / SUPPLY_HALF_LIFE_S);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r3 = (x) => Math.round(x * 1e3) / 1e3;

/** Ids of all materials that can be sold. */
export const SELLABLE = MATERIALS.map((m, i) => (m.price > 0 ? i : 0)).filter((i) => i > 0);
export const baseOf = (id) => (MATERIALS[id] && MATERIALS[id].price) || 0;
export const depthOf = (id) => (FILLER.has(Number(id)) ? FILLER_DEPTH : DEPTH[MATERIALS[id].rarity] || DEPTH.Common);
export const sigmaOf = (id) => SIGMA[MATERIALS[id].rarity] || SIGMA.Common;

function gauss(rnd) {   // Box-Muller
  const u = 1 - rnd(), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Fresh market: all rates 1, no supply, first surge due in 60..150 s. */
export function createMarket(seed = 1) {
  const rnd = mulberry32(hash32(seed >>> 0, 0, 4242));
  const m = { t: 0, acc: 0, tick: 0, rates: {}, supply: {}, surge: null, prevSurge: 0, nextSurge: Math.round(SURGE.gapMin + rnd() * (SURGE.gapMax - SURGE.gapMin)), hist: {}, last: {} };
  for (const id of SELLABLE) { m.rates[id] = 1; m.supply[id] = 0; m.hist[id] = [r3(baseOf(id))]; m.last[id] = r3(baseOf(id)); }
  return m;
}

const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** Repair a loaded market: bad rates -> 1, bad supply -> 0, bad counters -> defaults. Returns a clean market (never throws). */
export function sanitizeMarket(raw, seed = 1) {
  const d = createMarket(seed);
  if (!raw || typeof raw !== 'object') return d;
  const m = { ...d };
  for (const k of ['t', 'acc', 'tick']) if (fin(raw[k]) && raw[k] >= 0) m[k] = raw[k];
  if (fin(raw.nextSurge)) m.nextSurge = raw.nextSurge;
  if (SELLABLE.includes(raw.prevSurge)) m.prevSurge = raw.prevSurge;
  const sg = raw.surge;
  m.surge = sg && SELLABLE.includes(Number(sg.mat)) && fin(sg.mult) && sg.mult > 0 && fin(sg.endsAt) ? { mat: Number(sg.mat), mult: sg.mult, endsAt: sg.endsAt } : null;
  const rs = raw.rates || {}, sp = raw.supply || {}, hs = raw.hist || {}, ls = raw.last || {};
  for (const id of SELLABLE) {
    m.rates[id] = fin(rs[id]) && rs[id] > 0 ? Math.min(rateBounds(id)[1], Math.max(rateBounds(id)[0], rs[id])) : 1;
    m.supply[id] = fin(sp[id]) && sp[id] >= 0 ? sp[id] : 0;
    if (Array.isArray(hs[id])) { const h = hs[id].filter((v) => fin(v) && v >= 0).slice(-HIST_LEN); if (h.length) m.hist[id] = h; }
    if (fin(ls[id]) && ls[id] > 0) m.last[id] = ls[id];
  }
  return m;
}

function ensure(state) { return state.market || (state.market = createMarket(state.seed)); }

const rateOf = (m, id) => (m.rates[id] === undefined ? 1 : m.rates[id]);
const supplyOf = (m, id) => m.supply[id] || 0;
const surgeMult = (m, id) => (m.surge && m.surge.mat === Number(id) ? m.surge.mult : 1);

// DEAL (optional, from the travelling merchant's contract): { mult, units }. The first `units` units use multiplier max(surge, mult) in place of
// the surge multiplier (relative to the price WITHOUT the surge: a contract never stacks with a surge); later units use the surge as usual.

/** Current price of ONE unit (at the present supply). 0 for materials that are not sellable. */
export function unitPrice(state, matId, deal) {
  const base = baseOf(matId); if (!(base > 0)) return 0;
  const m = state.market; if (!m) return base * (deal && deal.units > 0 ? deal.mult : 1);
  const sg = surgeMult(m, matId), mult = deal && deal.units > 0 ? Math.max(sg, deal.mult) : sg;
  return base * rateOf(m, matId) * mult * depthOf(matId) / (depthOf(matId) + supplyOf(m, matId));
}

/** Value of selling n units in one batch: the integral of the unit price while the supply grows by n (a deal covers the first deal.units). */
export function quote(state, matId, n, deal) {
  const base = baseOf(matId);
  if (!(base > 0) || !(n > 0) || !Number.isFinite(n)) return 0;
  const k = deal && deal.units > 0 ? Math.min(n, deal.units) : 0;
  const m = state.market;
  if (!m) return base * (n - k + k * (deal ? deal.mult : 1));
  const D = depthOf(matId), s = supplyOf(m, matId), sg = surgeMult(m, matId), eff = k > 0 ? Math.max(sg, deal.mult) : sg;
  return base * rateOf(m, matId) * D * (eff * Math.log((D + s + k) / (D + s)) + sg * Math.log((D + s + n) / (D + s + k)));
}

/** Selling pressure after a sale. */
export function addSupply(state, matId, n) {
  if (!(n > 0) || !(baseOf(matId) > 0)) return;
  const m = state.market; if (!m) return;   // bare test states without a market sell at the base price
  m.supply[matId] = r4(supplyOf(m, matId) + n);
}

/** { pct, left (seconds) } while this mineral has the surge, else null. */
export function surgeInfo(state, matId) {
  const m = state.market;
  if (!m || !m.surge || m.surge.mat !== Number(matId)) return null;
  return { pct: Math.round((m.surge.mult - 1) * 100), left: Math.max(0, Math.ceil(m.surge.endsAt - m.t)) };
}

/** Reference price for "change": base x rate only (no supply pressure, no surge), so selling does not look like a market move. */
const refPrice = (m, id) => baseOf(id) * rateOf(m, id);

/** Relative change of base x rate since the last shop visit (0.05 = +5 %). */
export function changeFor(state, matId) {
  const m = state.market;
  if (!m) return 0;
  const p = refPrice(m, matId), last = m.last[matId];
  return last > 0 ? p / last - 1 : 0;
}

export const historyOf = (state, matId) => (state.market && state.market.hist[matId]) || [];

/** Remember the current base x rate prices as "the last visit" (call when the shop closes). */
export function markSeen(state) {
  const m = ensure(state);
  for (const id of SELLABLE) m.last[id] = r3(refPrice(m, id));
}

function pickSurge(state, m, rnd) {
  const unlocked = new Set(((state.mine && state.mine.unlocked) || []).map(Number));
  const held = (id) => ((state.backpack && state.backpack.items[id]) || 0) > 0 || ((state.storage && state.storage.items[id]) || 0) > 0;
  let cand = SELLABLE.filter((id) => !FILLER.has(id) && MATERIALS[id].rarity !== 'Legendary' && MATERIALS[id].price >= MIN_TRADE_PRICE && (MATERIALS[id].rarity === 'Common' || unlocked.has(id) || held(id)));
  if (cand.length > 1) cand = cand.filter((id) => id !== m.prevSurge);   // no immediate repeat
  if (!cand.length) return null;
  const mat = cand[Math.floor(rnd() * cand.length) % cand.length];
  return { mat, mult: r4(SURGE.min + rnd() * (SURGE.max - SURGE.min)), endsAt: m.t + SURGE.durationS };
}

function step(state, m) {
  m.t += TICK_S; m.tick++;
  const rnd = mulberry32(hash32(state.seed >>> 0, m.tick, 1));
  for (const id of SELLABLE) {
    const x = Math.log(rateOf(m, id)) * (1 - THETA) + sigmaOf(id) * gauss(rnd);
    m.rates[id] = r4(Math.min(rateBounds(id)[1], Math.max(rateBounds(id)[0], Math.exp(x))));
    const s = supplyOf(m, id) * SUPPLY_DECAY;
    m.supply[id] = s < 1e-3 ? 0 : r4(s);
  }
  if (m.surge && m.t >= m.surge.endsAt) m.surge = null;
  if (!m.surge && m.t >= m.nextSurge) {
    const rs = mulberry32(hash32(state.seed >>> 0, m.tick, 2));
    const sg = pickSurge(state, m, rs);
    if (sg) { m.surge = sg; m.prevSurge = sg.mat; m.nextSurge = Math.round(sg.endsAt + SURGE.gapMin + rs() * (SURGE.gapMax - SURGE.gapMin)); }
  }
  if (m.tick % HIST_EVERY_TICKS === 0) {
    for (const id of SELLABLE) { const h = m.hist[id] || (m.hist[id] = []); h.push(r3(unitPrice(state, id))); if (h.length > HIST_LEN) h.splice(0, h.length - HIST_LEN); }
  }
}

/** Advance the market by dt seconds of game time (cheap: one step per 5 s). */
export function tickMarket(state, dt) {
  const m = ensure(state);
  if (!(dt > 0)) return;
  m.acc += dt;
  let n = 0;
  while (m.acc >= TICK_S && n < 5000) { m.acc -= TICK_S; step(state, m); n++; }
  if (m.acc >= TICK_S) m.acc = 0;
}
