// Price contracts from the travelling merchant. Pure model (no DOM).
// state.contracts = [{ mat, pct (integer %, 25..50; 75 for the merchant's rare Eeppinen offer), left (seconds of game time), unitsLeft (units the bonus still covers) }], at most MAX_ACTIVE.
// A contract covers a UNIT CAP (orders.contractCap = 60 % of the estimated digging in the contract's minutes), fixed when the offer is made.
// While a contract for mineral X is active and has units left, the FIRST `unitsLeft` units sold at the HOME merchant (economy.sell / sellAll,
// backpack or storage alike) are paid at the contract multiplier; every sale consumes the cap. Units beyond the cap sell at the normal market price.
// NO STACKING with a surge: the covered units use multiplier max(surgeMult, 1 + pct / 100), applied to the market price WITHOUT the surge
// (base x rate x supply pressure), so the better of the two applies, never both. Time ticks like orders: mine, shop, map; not behind the pause /
// inventory menus. A contract ends when its time or its units run out.
import { MATERIALS } from '../../mine/data/materials.js';
import { contractCap } from './orders.js';

export const MAX_ACTIVE = 2;
export const PCT_MIN = 25, PCT_MAX = 50, PCT_EPIC = 75, MIN_MIN = 8, MIN_MAX = 12;
export const CAP_MAX = 100000, UNITS_EPS = 0.005;

/** Offer / contract percent: 25..50, or exactly 75 (the merchant's Eeppinen offer); anything else is clamped into 25..50. */
export const clampPct = (p) => (Math.round(p) === PCT_EPIC ? PCT_EPIC : Math.min(PCT_MAX, Math.max(PCT_MIN, Math.round(p))));
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

export function sanitizeContracts(raw) {
  const out = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!c || out.length >= MAX_ACTIVE) continue;
    const mat = Number(c.mat);
    if (!Number.isInteger(mat) || !MATERIALS[mat] || !(MATERIALS[mat].price > 0) || out.some((x) => x.mat === mat)) continue;
    if (!fin(c.pct) || !fin(c.left) || c.left <= 0 || !fin(c.unitsLeft) || c.unitsLeft <= UNITS_EPS) continue;
    out.push({ mat, pct: clampPct(c.pct), left: Math.min(MIN_MAX * 60, c.left), unitsLeft: Math.min(CAP_MAX, c.unitsLeft) });
  }
  return out;
}

export const activeContract = (state, matId) => (Array.isArray(state.contracts) ? state.contracts.find((c) => c.mat === Number(matId) && c.unitsLeft > UNITS_EPS) : undefined) || null;
/** { mult (1 + pct / 100), units (still covered) } for the market maths, or undefined without a usable contract. */
export function contractDeal(state, matId) { const c = activeContract(state, matId); return c ? { mult: 1 + c.pct / 100, units: c.unitsLeft } : undefined; }
/** { pct, left (whole seconds), units (whole units, rounded up) } for the market table badge, or null. */
export function contractInfo(state, matId) {
  const c = activeContract(state, matId);
  return c ? { pct: c.pct, left: Math.max(0, Math.ceil(c.left)), units: Math.max(1, Math.ceil(c.unitsLeft - 1e-9)) } : null;
}

/** Add a contract covering `units` units (default: the estimated cap for `minutes`). Returns { ok } or { ok:false, reason: 'max' | 'dup' | 'bad' }. */
export function addContract(state, mat, pct, minutes, units) {
  if (!Array.isArray(state.contracts)) state.contracts = [];
  if (units === undefined && MATERIALS[mat]) units = contractCap(state, mat, minutes);
  if (!MATERIALS[mat] || !(pct > 0) || !(minutes > 0) || !(units > 0)) return { ok: false, reason: 'bad' };
  if (state.contracts.some((c) => c.mat === mat)) return { ok: false, reason: 'dup' };
  if (state.contracts.length >= MAX_ACTIVE) return { ok: false, reason: 'max' };
  state.contracts.push({ mat, pct, left: Math.round(minutes * 60), unitsLeft: Math.min(CAP_MAX, units) });
  return { ok: true };
}

/** `used` units were sold: they eat the cap; a used-up contract vanishes. */
export function consumeContract(state, matId, used) {
  const c = activeContract(state, matId);
  if (!c || !(used > 0)) return;
  c.unitsLeft = Math.round(Math.max(0, c.unitsLeft - used) * 1e4) / 1e4;
  if (c.unitsLeft <= UNITS_EPS) state.contracts = state.contracts.filter((x) => x !== c);
}

/** Advance by dt seconds of game time; expired contracts vanish. Returns the number that expired. */
export function tickContracts(state, dt) {
  if (!Array.isArray(state.contracts) || !state.contracts.length || !(dt > 0)) return 0;
  for (const c of state.contracts) c.left -= dt;
  const n = state.contracts.length;
  state.contracts = state.contracts.filter((c) => c.left > 0);
  return n - state.contracts.length;
}
