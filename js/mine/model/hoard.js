// Mineraalikätkö (mineral cache, decision 8b, phase 5 chunk 11b): the loadout ("Täytä kätkö"), entering and leaving the level, and the end screen's numbers. Pure, DOM-free.
//
// Loadout: alloc = { [mat]: portions }. Minerals allowed: every mineral with a claimed deposit on the map (coal and home minerals included), diamond after a claimed pipe,
// meteoric iron after a claimed crater site; never filler or structure rock. A mineral above the tier's rarity cap is listed but locked. Points and slots never overflow.
// One visit per cache: "Aloita" (beginHoard) writes map.hoards[key] (used, tier, alloc, plan, run, res: null) and the game saves before the clock starts; "Peru" writes nothing.
// The run's clock, pickups and cell counts live in hoardRun.js. endHoard closes it (res = { reason, t, value }); a reload mid-run is closed by closeInterruptedHoards
// ("Kätkö sortui kesken – saalis tallessa": the units already in storage stay, the level is not rebuilt).
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { COST, VAL, STEP, MAX_PORTIONS, RARITY_ORDER, HOARD_NEVER, HOARD_LEVEL } from '../data/hoard.js';
import { hoardOf } from '../../map/data/quality.js';
import { hasHoard, hoardTier, hoardKey, hoardRecord } from '../../map/model/hoardMap.js';
import { collectionInfo } from '../../map/model/claims.js';
import { hash32 } from '../../shared/rng.js';
import * as E from '../../shop/model/economy.js';
import { HOARD_KIND, openRecord, clearedCells } from './hoardRun.js';

export { HOARD_KIND };
const rank = (rarity) => RARITY_ORDER.indexOf(rarity);
const r2 = (x) => Math.round(x * 100) / 100;

/** Points of the k-th portion (k = 1, 2, ...) of a mineral of this rarity: ceil(COST x (1 + STEP x (k - 1))). */
export function portionCost(rarity, k) { return Math.ceil((COST[rarity] || COST.Common) * (1 + STEP * (Math.max(1, k) - 1)) - 1e-9); }
/** Points of n portions of one mineral. */
export function portionsCost(rarity, n) { let s = 0; for (let k = 1; k <= n; k++) s += portionCost(rarity, k); return s; }
/** The collection bonus of a mineral (decision 4: every claim counts, at most +25 %). */
export const kokoelmaOf = (state, mat) => collectionInfo(state, mat).kokoelma || 0;
/** Cells of ONE portion of a mineral (every portion is the same size; k is accepted for symmetry): round(VAL[rarity] x (1 + kokoelma) / (price x yield)), at least 1. */
export function portionCells(state, mat, k = 1) {
  const d = MATERIALS[mat];
  return Math.max(1, Math.round(VAL[d.rarity] * (1 + kokoelmaOf(state, mat)) / (d.price * d.yield)));
}
/** Base-price value of n cells of a mineral (cells x price x yield). */
export const cellsValue = (mat, cells) => cells * MATERIALS[mat].price * MATERIALS[mat].yield;

const NEVER = new Set(HOARD_NEVER.map((id) => MAT_INDEX[id]));
const canHold = (mat) => { const d = MATERIALS[mat]; return !!d && mat > 0 && d.price > 0 && !d.filler && !NEVER.has(mat) && !!COST[d.rarity]; };
/** Minerals the player has found on the map (sorted ids): claimed deposits, diamond after a claimed pipe, meteoric iron after a claimed crater site. */
export function foundMinerals(state) {
  const s = new Set();
  for (const c of state.map.claims || []) if (canHold(Number(c.mat))) s.add(Number(c.mat));
  if ((state.map.special || []).some((c) => c.kind === 'pipe')) s.add(MAT_INDEX.diamond);
  if ((state.map.biomes || []).includes('crater')) s.add(MAT_INDEX.meteoricIron);
  return [...s].sort((a, b) => a - b);
}
/** May a mineral of this rarity go into a cache of this tier? */
export const underCap = (tier, rarity) => rank(rarity) >= 0 && rank(rarity) <= rank(hoardOf(tier).cap);
/**
 * The loadout rows of a cache of this tier: every found mineral, sorted by rarity then price: { mat, id, rarity, ok (under the cap), kokoelma, cells (one portion), value (one portion, base price) }.
 */
export function hoardEligible(state, tier) {
  return foundMinerals(state).map((mat) => {
    const d = MATERIALS[mat], cells = portionCells(state, mat);
    return { mat, id: d.id, rarity: d.rarity, ok: underCap(tier, d.rarity), kokoelma: kokoelmaOf(state, mat), cells, value: r2(cellsValue(mat, cells)) };
  }).sort((a, b) => rank(a.rarity) - rank(b.rarity) || MATERIALS[a.mat].price - MATERIALS[b.mat].price || a.mat - b.mat);
}

// ---------- the loadout ----------
const entries = (alloc) => Object.entries(alloc || {}).map(([m, n]) => [Number(m), Math.floor(Number(n))]).filter(([m, n]) => n > 0 && MATERIALS[m]);
/** Points a loadout costs. */
export function loadoutCost(alloc) { let s = 0; for (const [m, n] of entries(alloc)) s += portionsCost(MATERIALS[m].rarity, n); return s; }
/** Different minerals in a loadout. */
export const loadoutSlots = (alloc) => entries(alloc).length;
/** Canonical loadout string (sorted by mineral id): "11:2,15:1" (the level's seed input). */
export const loadoutString = (alloc) => entries(alloc).sort((a, b) => a[0] - b[0]).map(([m, n]) => m + ':' + n).join(',');
/**
 * Is the loadout valid for a cache of this tier? -> { ok, cost, slots, reason: 'empty' | 'mineral' | 'cap' | 'portions' | 'points' | 'slots' }.
 */
export function validateLoadout(state, tier, alloc) {
  const T = hoardOf(tier), ok = new Set(foundMinerals(state)), es = entries(alloc), cost = loadoutCost(alloc), slots = es.length;
  const bad = (reason) => ({ ok: false, cost, slots, reason });
  if (!es.length) return bad('empty');
  for (const [m, n] of es) {
    if (!ok.has(m)) return bad('mineral');
    if (!underCap(tier, MATERIALS[m].rarity)) return bad('cap');
    if (n > MAX_PORTIONS) return bad('portions');
  }
  if (cost > T.points) return bad('points');
  if (slots > T.slots) return bad('slots');
  return { ok: true, cost, slots, reason: null };
}
/** Can one more portion of `mat` be added? -> { ok, cost (of that portion), reason } (the stepper's "+5 p"). */
export function canAddPortion(state, tier, alloc, mat) {
  const n = (alloc && alloc[mat]) | 0, d = MATERIALS[mat], cost = portionCost(d.rarity, n + 1);
  const next = { ...alloc, [mat]: n + 1 }, v = validateLoadout(state, tier, next);
  return { ok: v.ok, cost, reason: v.reason };
}
/** Add one portion (returns the new alloc, or the same one when it does not fit). */
export function addPortion(state, tier, alloc, mat) { return canAddPortion(state, tier, alloc, mat).ok ? { ...alloc, [mat]: ((alloc && alloc[mat]) | 0) + 1 } : alloc; }
/** Take one portion off (returns the new alloc). */
export function removePortion(alloc, mat) {
  const n = ((alloc && alloc[mat]) | 0) - 1, out = { ...alloc };
  if (n > 0) out[mat] = n; else delete out[mat];
  return out;
}
/**
 * "Ehdota": greedy fill by value per point, spread over the slots. Each step adds the portion with the best base value per point among the allowed minerals (a new
 * mineral only while a slot is free); the +50 % step per extra portion spreads it. Ties: the higher collection bonus, then the dearer mineral. Pure per state.
 */
export function suggestLoadout(state, tier) {
  const T = hoardOf(tier), rows = hoardEligible(state, tier).filter((r) => r.ok);
  let alloc = {}, left = T.points;
  for (let guard = 0; guard < 64; guard++) {
    let best = null, bv = -1;
    for (const r of rows) {
      const n = alloc[r.mat] | 0;
      if (n >= MAX_PORTIONS || (!n && loadoutSlots(alloc) >= T.slots)) continue;
      const c = portionCost(r.rarity, n + 1);
      if (c > left) continue;
      const v = r.value / c, tb = best && (v > bv + 1e-9 || (Math.abs(v - bv) <= 1e-9 && (r.kokoelma > best.kokoelma || (r.kokoelma === best.kokoelma && MATERIALS[r.mat].price > MATERIALS[best.mat].price))));
      if (!best || tb) { best = r; bv = v; }
    }
    if (!best) break;
    left -= portionCost(best.rarity, (alloc[best.mat] | 0) + 1);
    alloc = { ...alloc, [best.mat]: (alloc[best.mat] | 0) + 1 };
  }
  return alloc;
}
/** The level plan of a loadout: [{ mat, portions, cells (per portion) }] sorted by mineral id. */
export function hoardPlan(state, alloc) { return entries(alloc).sort((a, b) => a[0] - b[0]).map(([mat, portions]) => ({ mat, portions, cells: portionCells(state, mat) })); }
/** The loadout's totals for the sticky footer: { cells, value (base prices) }. */
export function loadoutTotals(state, alloc) {
  let cells = 0, value = 0;
  for (const p of hoardPlan(state, alloc)) { cells += p.cells * p.portions; value += cellsValue(p.mat, p.cells * p.portions); }
  return { cells, value: r2(value) };
}

// ---------- entering and leaving ----------
/**
 * May the player open the cache at (q, r)? -> { ok: true, tier } | { ok: false, reason: 'inLevel' | 'notHere' | 'noHoard' | 'used' | 'nothing' }.
 * 'nothing': no mineral found yet that this tier allows (the card says what the tier allows).
 */
export function canEnterHoard(state, q, r) {
  if (state.level) return { ok: false, reason: 'inLevel' };
  if (!state.map.pos || state.map.pos.q !== q || state.map.pos.r !== r) return { ok: false, reason: 'notHere' };
  if (!hasHoard(state, q, r)) return { ok: false, reason: 'noHoard' };
  const tier = hoardTier(state, q, r);
  if (hoardRecord(state, q, r)) return { ok: false, reason: 'used', tier };
  if (!hoardEligible(state, tier).some((x) => x.ok)) return { ok: false, reason: 'nothing', tier };
  return { ok: true, tier };
}
/** Seed of a cache's level: the hex seed. */
export const hoardSeed = (state, q, r) => hash32((state.seed >>> 0) ^ 0x4b0a1, q, r);
/** The generator arguments of a cache's level for a loadout (deterministic per (seed, loadout)). */
export function hoardLevelArgs(state, q, r, alloc) {
  return { kind: HOARD_KIND, seed: hoardSeed(state, q, r), tier: hoardTier(state, q, r), plan: hoardPlan(state, alloc) };
}
/**
 * "Aloita": use the cache (one visit) and open the level state. `placed` = the level's seeded cells per mineral ({ mat: n }, from the generated level).
 * Call once the level mine is built; the caller saves at once (before the clock starts). Returns the record.
 */
export function beginHoard(state, q, r, alloc, placed) {
  const tier = hoardTier(state, q, r), T = hoardOf(tier), k = hoardKey(q, r);
  if (!state.map.hoards || typeof state.map.hoards !== 'object') state.map.hoards = {};
  const plan = {}; let total = 0;
  for (const [m, n] of Object.entries(placed || {})) { plan[m] = n; total += n; }
  const clean = {}; for (const [m, n] of entries(alloc)) clean[m] = n;
  const rec = state.map.hoards[k] = { used: true, tier, alloc: clean, plan, run: { units: {}, cells: {}, host: 0, best: 0, t: 0 }, res: null };
  state.level = { kind: HOARD_KIND, q, r, key: k, tier, secs: T.secs, cd: HOARD_LEVEL.COUNTDOWN_S, t: 0, total, lastPick: null, cur: 0 };
  return rec;
}
/** Value of a record's units: { now: Σ units x the current unit price, batch: Σ the market's batch integral (selling everything at once) }. */
export function unitsValue(state, units) {
  let now = 0, batch = 0;
  for (const [m, n] of Object.entries(units || {})) { if (!(n > 0)) continue; now += n * E.unitPrice(state, Number(m)); batch += E.quote(state, Number(m), n); }
  return { now: r2(now), batch: r2(batch) };
}
function settle(state, rec, reason) {
  rec.res = { reason, t: Math.round((rec.run.t || 0) * 100) / 100 };
  const v = unitsValue(state, rec.run.units).now;
  if (!state.stats) state.stats = {};
  const prev = Number(state.stats.hoardBest) || 0;
  rec.res.best = v > prev;
  if (v > prev) state.stats.hoardBest = v;
}
/** Close the open cache run: reason 'time' | 'empty' | 'quit'. Returns the record's key (for the end screen) or null. The units are already in storage. */
export function endHoard(state, reason = 'quit') {
  const lv = state.level, rec = openRecord(state);
  if (!lv || lv.kind !== HOARD_KIND) return null;
  if (rec && !rec.res) settle(state, rec, reason);
  state.level = null;
  return lv.key;
}
/** After a load: every run that was cut short (a record without res) is closed as 'crash'. Returns their keys (the first gets the end screen). */
export function closeInterruptedHoards(state) {
  const out = [], hs = state.map && state.map.hoards;
  if (!hs) return out;
  for (const [k, rec] of Object.entries(hs)) if (rec && rec.used && !rec.res) { settle(state, rec, 'crash'); out.push(k); }
  return out;
}

// ---------- the end screen ----------
/**
 * The numbers of "Kätkön saalis" for a record key: { key, tier, reason, t, secs, left, rows: [{ mat, id, units, cells, placed, share, value }], mineralCells, hostCells,
 * placed, emptied (0..1), now, batch, best (longest streak), record (stats.hoardBest), newBest }. Values at the current market prices.
 */
export function hoardResult(state, k) {
  const rec = state.map.hoards && state.map.hoards[k];
  if (!rec) return null;
  const T = hoardOf(rec.tier), rows = [];
  const mats = new Set([...Object.keys(rec.plan || {}), ...Object.keys(rec.run.units || {})]);
  let placed = 0;
  for (const m of [...mats].map(Number).sort((a, b) => a - b)) {
    const units = rec.run.units[m] || 0, cells = rec.run.cells[m] || 0, pl = (rec.plan || {})[m] || 0;
    placed += pl;
    rows.push({ mat: m, id: MATERIALS[m].id, units, cells, placed: pl, share: pl > 0 ? Math.min(1, cells / pl) : 0, value: r2(units * E.unitPrice(state, m)) });
  }
  const v = unitsValue(state, rec.run.units), mc = clearedCells(rec), t = rec.res ? rec.res.t : rec.run.t || 0;
  return { key: k, tier: rec.tier, reason: rec.res ? rec.res.reason : null, t, secs: T.secs, left: Math.max(0, T.secs - t), rows, mineralCells: mc, hostCells: rec.run.host || 0,
    placed, emptied: placed > 0 ? Math.min(1, mc / placed) : 0, now: v.now, batch: v.batch, best: rec.run.best || 0, record: Number(state.stats && state.stats.hoardBest) || 0, newBest: !!(rec.res && rec.res.best) };
}
