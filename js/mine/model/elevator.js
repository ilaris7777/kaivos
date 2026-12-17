// Elevator (Hissi): the cabin is an entity (state.mine.elevator = {x, top, bot, y}), the shaft is rails in the build layer (B_SHAFT, 5 cells wide).
// This module is pure and DOM-free: updateElevator(mine, dt, requests) is deterministic (no clock, no randomness) so that in multiplayer the host can own
// the cabin and peers only send requests. It imports nothing from physics / build (physics imports it for the cabin floor).
//
// Geometry: x = centre column, the shaft covers columns x-2 .. x+2, rows top .. bot (cell rows). y = the cabin FLOOR's top edge in cell rows (a real
// number; the player's feet y when standing on it). The floor is 1 cell thick (occupies [y, y+1)), the cage rises ELEV.cabH cells above y.
// top = the station row (ground level of the highest ground column), bot = the last row the rails reach.
import { bus } from '../../shared/bus.js';
import { toolValue } from '../../shop/data/upgrades.js';
import { perkValue } from '../../shop/data/perks.js';
import { bodies } from './players.js';

export const B_SHAFT = 5;
export const ELEV = {
  speed: 20,            // cells/s = 5 m/s (level 0 of the Nopeus line; elevSpeedOf gives the upgraded speed, up to 40 cells/s = 10 m/s)
  half: 2,              // columns each side of the centre column
  width: 5,             // shaft / cabin width in cells
  cabH: 9,              // cage height above the floor top (player is 8 tall)
  minRows: 8,           // shortest shaft that may be built (2 m)
  woodPerCell: 0.05,    // 2 wood per 2 m (8 rows x 5 columns = 40 cells)
  woodBack: 0.5,        // share of the wood a blast / the axe gives back
  step: 0.5,            // longest sub-step (cells) of the cabin's movement
  callRange: 9,         // cells from the shaft centre within which "Kutsu hissi" works
  price: { money: 1500, iron: 15, copper: 10 },
  chest: { money: 10000, iron: 20, tin: 10, silver: 4 },   // the elevator chest (Hissin arkku): needs the kit; the money comes back on "Uusi kaivos", the minerals do not
};
const EPS = 1e-4, PWH = 1.5, PH = 8;

const toast = (key) => bus.emit('toast', { key });
const solidAt = (mine, cx, cy) => (cx < 0 || cx >= mine.w || cy >= mine.h ? true : cy < 0 ? false : mine.mat[cy * mine.w + cx] !== 0);

/** Clean a saved cabin record: whole numbers for the shaft, a finite y inside [top, bot]. Returns a fresh object or null. */
export function sanitizeElevator(e, w = 1e9, h = 1e9) {
  if (!e || typeof e !== 'object') return null;
  const { x, top, bot, y } = e;
  if (![x, top, bot].every(Number.isInteger) || !Number.isFinite(y)) return null;
  if (top < 0 || bot < top || bot >= h || x - ELEV.half < 0 || x + ELEV.half >= w) return null;
  return { x, top, bot, y: Math.max(top, Math.min(bot, y)) };
}

/** Does the player's body overlap the cabin floor's x span (the shaft columns) by a visible amount? */
export function overFloor(el, x) { return x + PWH > el.x - ELEV.half + 0.3 && x - PWH < el.x + ELEV.half + 1 - 0.3; }

/** Body box (3 x 8, feet at y) free of solid terrain? */
function bodyFree(mine, x, y) {
  const x0 = Math.floor(x - PWH + EPS), x1 = Math.floor(x + PWH - EPS), y0 = Math.floor(y - PH + EPS), y1 = Math.ceil(y - EPS) - 1;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) if (solidAt(mine, cx, cy)) return false;
  return true;
}
/** First solid row among rows [r0..r1] (in the order given by `down`) across the shaft's 5 columns, or -1. */
function solidRow(mine, el, r0, r1, down) {
  const x0 = el.x - ELEV.half, x1 = el.x + ELEV.half;
  for (let k = 0, n = r1 - r0; k <= n; k++) {
    const r = down ? r0 + k : r1 - k;
    for (let cx = x0; cx <= x1; cx++) if (solidAt(mine, cx, r)) return r;
  }
  return -1;
}

/** Is the player standing on the cabin floor (feet on its top edge, over its span, not climbing / hooked / rising)? */
export function isRiding(mine, p = mine.player) {
  const el = mine.elevator;
  return !!el && !!p && !p.climbing && !p.hook && overFloor(el, p.x) && Math.abs(p.y - el.y) <= 0.02 && p.vy >= -0.001;
}

/** Physics: would feet moving from oldY to newY (down) land on the cabin floor? Returns the floor's y or null. */
export function cabinLand(mine, x, oldY, newY) {
  const el = mine.elevator;
  if (!el || !overFloor(el, x)) return null;
  return oldY <= el.y + EPS && newY >= el.y - EPS && newY >= oldY ? el.y : null;
}
/** Physics: do the feet at (x, y) rest on the cabin floor? */
export function cabinHolds(mine, x, y) {
  const el = mine.elevator;
  return !!el && overFloor(el, x) && Math.abs(y - el.y) < 2 * EPS;
}

/** The cabin may go from `top` to `bot`; a call target is clamped to that. */
const clampY = (el, y) => Math.max(el.top, Math.min(el.bot, Math.round(y)));

/**
 * One sub-step of the cabin by dy cells (|dy| <= ELEV.step). Stops at the shaft ends, at solid cells (rock, sand, gravel) in the 5 columns the floor
 * enters, and when the carried player's body (or a player the floor would run into) has no room. Returns { dy, stop: null | 'end' | 'terrain' | 'body' }.
 */
function stepCabin(mine, el, dy, riders) {
  const ps = bodies(mine), down = dy > 0, old = el.y;
  let ny = old + dy;
  if (down ? ny >= el.bot : ny <= el.top) { ny = down ? el.bot : el.top; if (Math.abs(ny - old) < 1e-9) { el.y = ny; for (let i = 0; i < ps.length; i++) if (riders[i] && overFloor(el, ps[i].x)) ps[i].y = ny; return { dy: 0, stop: 'end' }; } }   // snap onto the end exactly
  let stop = null;
  // terrain: only the rows the floor newly enters can stop it (a grain that landed on the floor does not trap it)
  const a0 = Math.floor(old + EPS), a1 = Math.ceil(old + 1 - EPS) - 1, b0 = Math.floor(ny + EPS), b1 = Math.ceil(ny + 1 - EPS) - 1;
  if (down && b1 > a1) { const r = solidRow(mine, el, a1 + 1, b1, true); if (r >= 0) { ny = r - 1; stop = 'terrain'; } }
  if (!down && b0 < a0) { const r = solidRow(mine, el, b0, a0 - 1, false); if (r >= 0) { ny = r + 1; stop = 'terrain'; } }
  if (stop && Math.abs(ny - old) < 1e-9) return { dy: 0, stop };
  // the players: a rider (or a player the rising floor catches) is carried, its head needs room; a player below must not be squashed
  let carried = null;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], near = overFloor(el, p.x);
    let c = false;
    if (near && riders[i]) c = true;
    else if (near && !down && p.y > ny + 1e-9 && p.y <= old + 0.02) c = true;    // the rising floor passes the feet of a player standing above it
    if (c) (carried || (carried = [])).push(p);
    else if (near && down && p.y - PH >= old + 1 - 0.02 && ny + 1 > p.y - PH + 1e-9) {   // a player below the floor: the cabin stops with its floor on the head
      ny = Math.min(ny, p.y - PH - 1); stop = 'body';
      if (ny <= old + 1e-9) return { dy: 0, stop };
    }
  }
  if (carried) for (const p of carried) if (!bodyFree(mine, p.x, ny)) return { dy: 0, stop: 'body' };
  el.y = ny;
  if (carried) for (const p of carried) { p.y = ny; p.vy = 0; p.onGround = true; p.hook = null; p.climbing = false; }   // a hook rope would stretch as the cabin leaves: let go
  return { dy: ny - old, stop };
}

/**
 * Advance the cabin by dt seconds. requests (applied in order): { type: 'drive', dir: -1 | 1 } moves up / down this tick (cancels a pending call),
 * { type: 'call', y } sends the cabin to cell row y (clamped to the shaft) and keeps going over the next ticks. Without a request a pending call continues.
 * State used: mine.elevator (saved), mine.elevTo (pending call, runtime), every player body (model/players.js bodies: each rider is carried). Returns { moved, dir, stop } or null without an elevator.
 * speed = cells per second (ELEV.speed by default); the caller passes elevSpeedOf of the MINE OWNER (the cabin is host-owned, so its speed is the owner's level).
 */
export function updateElevator(mine, dt, requests = [], speed = ELEV.speed, callMul = 1) {
  const el = mine.elevator;
  mine.elevMoving = 0;
  if (!el) return null;
  dt = Math.max(0, Math.min(dt, 1 / 30));
  let drive = 0;
  for (const r of requests) {
    if (!r) continue;
    if (r.type === 'drive') { drive = r.dir < 0 ? -1 : r.dir > 0 ? 1 : 0; if (drive) mine.elevTo = null; }
    else if (r.type === 'call' && Number.isFinite(r.y)) { mine.elevTo = clampY(el, r.y); drive = 0; }
    else if (r.type === 'settle' && !drive) { const t = clampY(el, el.y); if (Math.abs(t - el.y) > 1e-6) mine.elevTo = t; }
  }
  let dir = drive, target = null;
  if (!dir && mine.elevTo != null) {
    target = mine.elevTo;
    if (Math.abs(target - el.y) < 1e-6) { mine.elevTo = null; target = null; } else dir = target > el.y ? 1 : -1;
  }
  if (!dir) return { moved: 0, dir: 0, stop: null };
  const riders = bodies(mine).map((p) => isRiding(mine, p)), rider = riders.includes(true);
  let left = speed * (rider ? 1 : callMul) * dt, moved = 0, stop = null;   // Pikakutsu: an empty cabin (a call) moves callMul x faster; a rider never exceeds the line's own speed
  if (target != null) left = Math.min(left, Math.abs(target - el.y));
  while (left > 1e-9) {
    const step = Math.min(ELEV.step, left); left -= step;
    const r = stepCabin(mine, el, dir * step, riders);
    moved += r.dy;
    if (r.stop) { stop = r.stop; break; }
  }
  if (target != null && Math.abs(target - el.y) < 1e-6) { el.y = target; mine.elevTo = null; }
  if (stop) {
    mine.elevTo = null;
    if (stop === 'terrain' && !mine.elevStuck) toast('mine.shaftBlocked');
    else if (stop === 'body' && !mine.elevStuck) toast('mine.elevatorSqueeze');
  }
  mine.elevStuck = !!stop && stop !== 'end';           // one toast per blockage, not one per tick
  mine.elevMoving = moved !== 0 ? dir : 0;
  return { moved, dir, stop };
}

/** Cabin speed in cells per second of a player's Nopeus level: 5 m/s + 0.5 m/s per level, 4 cells per metre (40 cells/s = 10 m/s at level 10). */
/** Pikakutsu (elevSpeed perk): factor on an empty cabin's speed (1 without the perk, 2 from line level 10). */
export const callMulOf = (state) => perkValue(state, 'elevSpeed') || 1;
export const elevSpeedOf = (state) => toolValue('elevSpeed', (state && state.player && state.player.upgrades && state.player.upgrades.elevSpeed) || 0) * 4;

/** Requests of this tick: the rider's up / down (stick or W / S) drives, plus calls queued by callElevator. */
export function gatherRequests(mine, input) {
  const out = mine.elevReq && mine.elevReq.length ? mine.elevReq.splice(0) : [];
  let driving = false;
  if (isRiding(mine) && input) {
    const my = input.moveY || 0, mx = input.moveX || 0;
    if (Math.abs(my) > 0.5 && Math.abs(my) > Math.abs(mx)) { out.push({ type: 'drive', dir: my < 0 ? -1 : 1 }); driving = true; }
  }
  if (!driving && mine.elevDriven) out.push({ type: 'settle' });   // input released (or the rider left): finish to the nearest whole row like a call
  mine.elevDriven = driving;
  return out;
}

/** Is the player at the shaft (not on the cabin) close enough to call it? */
export function nearElevator(mine, p = mine.player) {
  const el = mine.elevator;
  if (!el || !p || isRiding(mine, p)) return false;
  if (Math.abs(clampY(el, p.y) - el.y) < 0.05) return false;     // the cabin is already at the player's level
  return Math.abs(p.x - el.x) <= ELEV.callRange && p.y >= el.top - 3 && p.y <= el.bot + 3;
}
/** Distance in cells from the player to the shaft's span (for choosing the nearest interactable). */
export function elevatorDistance(mine, p = mine.player) { return Math.max(Math.abs(p.x - mine.elevator.x) - ELEV.width / 2, 0); }

/** Queue a call to the player's floor. Returns true when the cabin was sent. */
export function callElevator(mine, p = mine.player) {
  if (!nearElevator(mine, p)) return false;
  const el = mine.elevator, y = clampY(el, p.y);
  if (Math.abs(y - el.y) < 0.05) return false;           // already here
  (mine.elevReq || (mine.elevReq = [])).push({ type: 'call', y });
  return true;
}

/**
 * After loading a mine: keep state.mine.elevator only when its rails still stand (the station row's centre cell is a shaft cell), clamp the cabin into
 * the shaft (a blast may have cut rails in between: the cabin keeps its saved range). Sets mine.elevator (the same object as state.mine.elevator). Returns the elevator or null.
 */
export function restoreElevator(mine, state) {
  const e = sanitizeElevator(state.mine.elevator, mine.w, mine.h);
  let ok = false;
  if (e) for (let y = e.top; y <= e.bot && !ok; y++) for (let x = e.x - ELEV.half; x <= e.x + ELEV.half; x++) if (mine.build[y * mine.w + x] === B_SHAFT) { ok = true; break; }   // any rail left keeps the elevator
  if (!ok) { state.mine.elevator = null; mine.elevator = null; return null; }
  e.y = Math.max(e.top, Math.min(e.bot, e.y));
  for (let x = e.x - ELEV.half; x <= e.x + ELEV.half; x++) { const i = e.top * mine.w + x; if (!mine.mat[i] && !mine.build[i]) mine.build[i] = B_SHAFT; }   // the station row always has its rails
  state.mine.elevator = e; mine.elevator = e; mine.elevTo = null; mine.elevReq = [];
  return e;
}
