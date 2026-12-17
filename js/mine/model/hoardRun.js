// Mineraalikätkö: the run inside the cache level (phase 5, chunk 11b). Pure and DOM-free; dig.js calls the collect hooks, main.js the clock.
//
// state.level = { kind: 'hoard', q, r, key, tier, secs, cd, t, total, lastPick, cur } while the player is inside (runtime only; saveView writes "on the map at that hex").
//   cd = countdown seconds left before the clock starts (3), t = sim seconds of the run, secs = the tier's clock, total = seeded mineral cells of the level,
//   lastPick / cur = the time of the last mineral pickup and the current streak ("Pisin putki").
// The run's totals ride in the saved record map.hoards[key].run = { units: { mat: n }, cells: { mat: cleared cells }, host: cleared host cells, best: longest streak, t }:
// a reload mid-run lands on the map and the end screen is built from them (the level itself is never rebuilt: its dug cells would come back and pay twice).
// Straight to storage: every unit of a seeded mineral goes to state.storage.items at the tool's normal yield and ignores the backpack's weight. Host rock gives nothing.
import { markSeen } from '../../shop/model/museum.js';
import { HOARD_LEVEL } from '../data/hoard.js';

export const HOARD_KIND = 'hoard';
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The open cache level's record (map.hoards[key]) or null. */
export function openRecord(state) {
  const lv = state && state.level;
  if (!lv || lv.kind !== HOARD_KIND) return null;
  return (state.map.hoards && state.map.hoards[lv.key]) || null;
}
/** Does this mine collect into storage (a cache level)? */
export const collects = (mine) => !!mine && !!mine.collect;

/**
 * A dig gain in a cache level: a seeded mineral goes to storage (all of it; the backpack is never touched), anything else gives nothing. Tallies the run
 * (units, the pickup streak). Returns the amount stored (0 for host rock).
 */
export function collectGain(state, mine, m, amount) {
  if (!mine.collect || !mine.collect.only.has(Number(m)) || !(amount > 0)) return 0;
  const k = String(m), st = state.storage.items;
  st[k] = r3((st[k] || 0) + amount);
  markSeen(state, k);
  const rec = openRecord(state), lv = state.level;
  if (rec) {
    rec.run.units[k] = r3((rec.run.units[k] || 0) + amount);
    if (lv.lastPick != null && lv.t - lv.lastPick < HOARD_LEVEL.STREAK_GAP_S) lv.cur = (lv.cur || 1) + 1; else lv.cur = 1;
    lv.lastPick = lv.t;
    if (lv.cur > rec.run.best) rec.run.best = lv.cur;
  }
  return amount;
}
/** A cell cleared in a cache level (seeded mineral or host rock): counted for "Tyhjennetty" and the end screen. */
export function countCleared(state, mine, m) {
  const rec = openRecord(state);
  if (!rec) return;
  if (mine.collect && mine.collect.only.has(Number(m))) { const k = String(m); rec.run.cells[k] = (rec.run.cells[k] || 0) + 1; }
  else rec.run.host = (rec.run.host || 0) + 1;
}

// ---------- the clock ----------
/** Seeded mineral cells cleared so far in the open run. */
export function clearedCells(rec) { let n = 0; for (const v of Object.values((rec && rec.run && rec.run.cells) || {})) n += v; return n; }
/** Is every seeded cell of the open level dug? */
export function hoardEmptied(state) {
  const lv = state.level, rec = openRecord(state);
  return !!rec && lv.total > 0 && clearedCells(rec) >= lv.total;
}
/**
 * One sim tick of the cache clock (call only while the game runs: the pause menu and a hidden tab stop it). Returns 'countdown' (the 3-2-1 before the start: the
 * player cannot act yet), 'run', or 'time' (the clock has run out). Pure on state.level and the record.
 */
export function tickHoard(state, dt) {
  const lv = state.level;
  if (!lv || lv.kind !== HOARD_KIND) return null;
  if (lv.cd > 0) { lv.cd = Math.max(0, lv.cd - dt); return 'countdown'; }
  lv.t = Math.min(lv.secs, lv.t + dt);
  const rec = openRecord(state); if (rec) rec.run.t = Math.round(lv.t * 100) / 100;
  if (lv.t >= lv.secs - 1e-9) { lv.t = lv.secs; if (rec) rec.run.t = lv.secs; return 'time'; }
  return 'run';
}
/** Seconds left on the open cache clock (the full clock during the countdown); null outside a cache level. */
export function hoardSecondsLeft(state) {
  const lv = state && state.level;
  if (!lv || lv.kind !== HOARD_KIND) return null;
  return Math.max(0, lv.secs - lv.t);
}
/** The countdown digit to show (3, 2, 1), 0 for "Kaiva!" in the first second of the run, or null. */
export function countdownShown(state) {
  const lv = state && state.level;
  if (!lv || lv.kind !== HOARD_KIND) return null;
  if (lv.cd > 0) return Math.ceil(lv.cd - 1e-9);
  return lv.t < 1 ? 0 : null;
}
