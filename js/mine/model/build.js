// Placing ladders, platforms, ropes and beacons into the build layer.
import { RECIPE_INDEX } from '../data/recipes.js';
import { bus } from '../../shared/bus.js';
import { touch } from './sand.js';
import { revealRect, planSeen } from './fog.js';
import { hasRelic } from './backpack.js';
import { B_SHAFT } from './elevator.js';
import { isLevelMine } from '../data/level.js';

export const B_NONE = 0, B_LADDER = 1, B_PLATFORM = 2, B_ROPE = 3, B_BEACON = 4;
export { B_SHAFT };   // 5 = elevator rails (see elevator.js / elevatorBuild.js): ladders, platforms and ropes can never overlap them (free() needs an empty build cell)
const r2 = (v) => Math.round(v * 100) / 100;

/** Wood cost after relic cheapLadder (-50 %, rounded up). */
export function costOf(state, kind) {
  const c = { ...RECIPE_INDEX[kind].cost };
  if (c.wood && hasRelic(state, 'cheapLadder')) c.wood = Math.ceil(c.wood * 0.5);
  return c;
}
// In a level scene (the abandoned mine, an event level: mine.kind other than 'home') the home storage chest is out of reach: building draws on the backpack only, and
// `state.mine.built` (the home mine's wood tally for the new-mine refund) is never touched. `mine` is optional so the home-mine callers stay as they were.
export const inLevel = isLevelMine;
export function stockOf(state, key, mine) { return (inLevel(mine) ? 0 : state.storage.items[key] || 0) + (state.backpack.items[key] || 0); }
export function canAfford(state, cost, mine) { return Object.keys(cost).every(k => stockOf(state, k, mine) >= cost[k] - 1e-9); }
/** Spend from storage first, then backpack (backpack only in a level). */
export function spend(state, cost, mine) {
  for (const k of Object.keys(cost)) {
    let left = cost[k];
    for (const bag of inLevel(mine) ? [state.backpack] : [state.storage, state.backpack]) {
      const have = bag.items[k] || 0, take = Math.min(have, left);
      if (take > 0) { bag.items[k] = r2(have - take); left -= take; }
    }
  }
}
export function maxBeacons(state) { return hasRelic(state, 'twinBeacon') ? 2 : 1; }

const free = (mine, x, y) => x >= 0 && x < mine.w && y >= 0 && y < mine.h && !mine.mat[y * mine.w + x] && !mine.build[y * mine.w + x] && !(mine.prot && mine.prot[y * mine.w + x]);   // protected cells (chest footprint) take no building

function toast(key) { bus.emit('toast', { key }); }

/** Fill cells list (x,y pairs) with build value v. */
function fill(mine, cells, v) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let n = 0; n < cells.length; n += 2) {
    const x = cells[n], y = cells[n + 1];
    mine.build[y * mine.w + x] = v;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  touch(mine, x0, y0, x1, y1);
  if (mine.fog) revealRect(mine, x0, y0, x1, y1, v === B_BEACON ? 5 : 1);   // a beacon lights its surroundings
}

/** Beacon footprint 3 wide x 4 tall; drops from the aimed cell until standing on solid ground. Returns bottom row or -1. */
function beaconRow(mine, cx, cy) {
  let y = Math.max(3, Math.min(mine.h - 2, cy));
  const fits = (yy) => { for (let dy = 0; dy < 4; dy++) for (let dx = -1; dx <= 1; dx++) if (!free(mine, cx + dx, yy - dy)) return false; return true; };
  const ground = (yy) => { for (let dx = -1; dx <= 1; dx++) if (free(mine, cx + dx, yy + 1)) return false; return true; };
  let guard = 0;
  while (fits(y) && !ground(y) && guard++ < 60) y++;
  return fits(y) && ground(y) ? y : -1;
}

/** Cells (x,y pairs) a structure would occupy at (cx,cy), or null when too few fit (ladder/platform need at least half). */
function plan(mine, kind, cx, cy, up) {
  const r = RECIPE_INDEX[kind];
  const cells = [];
  if (kind === 'ladder') {
    for (let n = 0, y = cy; n < r.size.h && free(mine, cx, y); n++, y += up ? -1 : 1) cells.push(cx, y);
    if (cells.length < r.size.h) return null;
  } else if (kind === 'platform') {
    for (let x = cx - 4; x < cx + 4; x++) if (free(mine, x, cy)) cells.push(x, cy);
    if (cells.length < r.size.w) return null;
  } else if (kind === 'rope') {
    for (let n = 0, y = cy; n < r.size.h && free(mine, cx, y); n++, y++) cells.push(cx, y);
  } else if (kind === 'beacon') {
    const y = beaconRow(mine, cx, cy);
    if (y < 0) return null;
    for (let dy = 0; dy < 4; dy++) for (let dx = -1; dx <= 1; dx++) cells.push(cx + dx, y - dy);
    return { cells, y };
  }
  return cells.length ? { cells } : null;
}

function commit(mine, state, kind, cx, p) {
  if (kind === 'beacon') {
    const bc = state.player.beacons;
    if (bc.owned <= 0) { toast('mine.noBeacon'); return false; }
    if (bc.placed.length >= maxBeacons(state) || bc.owned <= bc.placed.length) { toast('mine.beaconLimit'); return false; }
    fill(mine, p.cells, B_BEACON);
    bc.placed.push({ x: cx, y: p.y });
    bus.emit('built', { kind });
    return true;
  }
  const cost = costOf(state, kind);
  if (!canAfford(state, cost, mine)) { toast('mine.noMaterials'); return false; }
  spend(state, cost, mine);
  if (cost.wood && !inLevel(mine)) state.mine.built = r2((state.mine.built || 0) + cost.wood);
  fill(mine, p.cells, { ladder: B_LADDER, platform: B_PLATFORM, rope: B_ROPE }[kind]);
  bus.emit('built', { kind });
  return true;
}

/**
 * Try to place `kind` at cell (cx,cy). `up` = ladder extends upward from the aimed cell, otherwise downward.
 * Returns true when placed. Emits 'built' {kind} and toasts on failure.
 */
export function place(mine, state, kind, cx, cy, up = false) {
  if (!RECIPE_INDEX[kind]) return false;
  const p = plan(mine, kind, cx, cy, up);
  if (!p) { toast('mine.cantPlace'); return false; }
  return commit(mine, state, kind, cx, p);
}

export const BUILD_REACH = 12;  // cells from the player's chest (doubled 2026-12-07 at the player's request)
export const SNAP_SLACK = 4;            // aim this far past the reach is pulled back to the reach edge (snap), farther = nothing

const isB = (mine, x, y, v) => x >= 0 && x < mine.w && y >= 0 && y < mine.h && mine.build[y * mine.w + x] === v;

/** Contiguous run of free cells from (x,y) stepping (sx,sy), at most n cells. */
function run(mine, x, y, sx, sy, n) {
  const cells = [];
  for (let k = 0; k < n && free(mine, x, y); k++, x += sx, y += sy) cells.push(x, y);
  return cells;
}

/** Walk from a structure cell in direction (sx,sy) to its end; returns the first non-structure cell [x,y]. */
function past(mine, x, y, sx, sy, v) {
  while (isB(mine, x, y, v)) { x += sx; y += sy; }
  return [x, y];
}

/** Look from the aim along (sx,sy) through free cells (max n) for structure v; returns the hit cell or null. */
function seek(mine, x, y, sx, sy, v, n) {
  for (let k = 1; k <= n; k++) {
    const cx = x + sx * k, cy = y + sy * k;
    if (isB(mine, cx, cy, v)) return [cx, cy];
    if (!free(mine, cx, cy)) return null;
  }
  return null;
}

/** Ladder at (ax,ay). dir = -1 when aiming upward, +1 downward: which way to extend a ladder the aim sits on. */
function ladderSnap(mine, ax, ay, n, dir = -1) {
  if (isB(mine, ax, ay, B_LADDER)) {                // aim on a ladder: extend its end in the aimed direction, if that end is near
    const [ex, ey] = past(mine, ax, ay, 0, dir, B_LADDER);
    if (Math.abs(ey - ay) > n) return null;
    const c = run(mine, ex, ey, 0, dir, n); return c.length ? c : null;
  }
  if (!free(mine, ax, ay)) { if (free(mine, ax, ay - 1)) ay--; else return null; }   // aimed at the floor: snap onto it
  // 1) continue a ladder in this column that the aim can see through open cells
  const above = seek(mine, ax, ay, 0, -1, B_LADDER, n), below = seek(mine, ax, ay, 0, 1, B_LADDER, n);
  if (above && (!below || ay - above[1] <= below[1] - ay)) { const c = run(mine, ax, above[1] + 1, 0, 1, n); if (c.length) return c; }
  if (below) { const c = run(mine, ax, below[1] - 1, 0, -1, n); if (c.length) return c; }
  // 2) stand the ladder on the floor below the aim and build upward
  let y = ay; for (let k = 0; k < n && free(mine, ax, y + 1); k++) y++;
  if (!free(mine, ax, y + 1)) { const c = run(mine, ax, y, 0, -1, n); if (c.length >= 3) return c; }
  // 3) hanging in the air: grow downward from the aim
  const c = run(mine, ax, ay, 0, 1, n);
  return c.length >= 3 ? c : null;
}

function platformSnap(mine, ax, ay, n) {
  if (isB(mine, ax, ay, B_PLATFORM)) {              // aim on a platform: extend its nearer end, if near
    const [lx] = past(mine, ax, ay, -1, 0, B_PLATFORM), [rx] = past(mine, ax, ay, 1, 0, B_PLATFORM);
    const dir = ax - lx <= rx - ax ? -1 : 1, ex = dir < 0 ? lx : rx;
    if (Math.abs(ex - ax) > n / 2) return null;
    const c = run(mine, ex, ay, dir, 0, n); return c.length ? c : null;
  }
  if (!free(mine, ax, ay)) {                     // aimed at a ladder/wall: nearest free cell on the row, else the row above
    let k = 1; while (k <= 2 && !free(mine, ax + k, ay) && !free(mine, ax - k, ay)) k++;
    if (k <= 2) ax = free(mine, ax + k, ay) ? ax + k : ax - k;
    else if (free(mine, ax, ay - 1)) ay--;
    else return null;
  }
  // continue a platform on this row that the aim can see through open cells
  const l = seek(mine, ax, ay, -1, 0, B_PLATFORM, n), r = seek(mine, ax, ay, 1, 0, B_PLATFORM, n);
  if (l && (!r || ax - l[0] <= r[0] - ax)) { const c = run(mine, l[0] + 1, ay, 1, 0, n); if (c.length) return c; }
  if (r) { const c = run(mine, r[0] - 1, ay, -1, 0, n); if (c.length) return c; }
  // centred on the aim, clipped to the free run along the row
  let x0 = ax, x1 = ax;
  while (x1 - x0 + 1 < n && (free(mine, x0 - 1, ay) || free(mine, x1 + 1, ay))) {
    if (free(mine, x1 + 1, ay) && (x1 - ax <= ax - x0 || !free(mine, x0 - 1, ay))) x1++; else x0--;
  }
  if (x1 - x0 + 1 < 3) return null;
  const c = []; for (let x = x0; x <= x1; x++) c.push(x, ay); return c;
}

function ropeSnap(mine, ax, ay, n) {
  if (!free(mine, ax, ay)) return null;
  let y = ay; for (let k = 0; k < 4 && free(mine, ax, y - 1); k++) y--;    // hang from the ceiling just above the aim
  if (free(mine, ax, y - 1)) y = ay;                                       // no ceiling near: hang from the aim
  return run(mine, ax, y, 0, 1, n);
}

/**
 * Where `kind` would go for this aim, with snapping. No side effects: used for the ghost preview and for placing.
 * Returns { kind, cells:[x,y,...], cx, y?, ok, afford, ax, ay } or null when the aim is far out of reach.
 */
export function planAimed(mine, state, kind, aim) {
  const r = RECIPE_INDEX[kind];
  if (!r || !aim) return null;
  const pl = mine.player, ox = pl.x, oy = pl.y - 5;
  let dx = aim.x - ox, dy = aim.y - oy;
  const len = Math.hypot(dx, dy);
  if (len > BUILD_REACH + SNAP_SLACK) return null;
  if (len > BUILD_REACH) { dx *= BUILD_REACH / len; dy *= BUILD_REACH / len; }
  const ax = Math.floor(ox + dx), ay = Math.floor(oy + dy);
  const col = Math.floor(pl.x), up = dy < 0, vertical = Math.abs(dx) < 1.5 && Math.abs(dy) > Math.abs(dx);   // aim within the body column
  let cells = null, cx = ax, by;
  if (kind === 'ladder' && vertical) {             // straight up/down: the player's own column, from the feet
    const feet = Math.ceil(pl.y - 1e-6);
    cx = col;
    cells = up ? (isB(mine, col, feet - 1, B_LADDER) ? ladderSnap(mine, col, feet - 1, r.size.h, -1) : run(mine, col, feet - 1, 0, -1, r.size.h))
               : (isB(mine, col, feet, B_LADDER) ? ladderSnap(mine, col, feet, r.size.h, 1) : run(mine, col, feet, 0, 1, r.size.h));
    if (cells && cells.length < 3) cells = null;
  } else if (kind === 'ladder') cells = ladderSnap(mine, ax, ay, r.size.h, up ? -1 : 1);
  else if (kind === 'platform') cells = platformSnap(mine, ax, ay, r.size.w);
  else if (kind === 'rope') {
    if (vertical && !up) { cx = col; cells = ropeSnap(mine, col, Math.ceil(pl.y - 1e-6), r.size.h); }
    else cells = ropeSnap(mine, ax, ay, r.size.h);
  } else if (kind === 'beacon') {
    const p = plan(mine, 'beacon', ax, ay);
    if (p) { cells = p.cells; by = p.y; }
  }
  const ok = !!(cells && cells.length);
  let afford = true;
  if (kind === 'beacon') { const bc = state.player.beacons; afford = bc.owned > bc.placed.length && bc.placed.length < maxBeacons(state); }
  else afford = canAfford(state, costOf(state, kind), mine);
  const g = { kind, cells: ok ? cells : [], cx, y: by, ok, afford, ax, ay };
  return planSeen(mine, g) ? g : null;               // fog of reveal: nothing to build on unseen ground
}

/** Place relative to the player using the same snapped plan as the ghost preview. */
export function placeAimed(mine, state, kind, aim) {
  const g = planAimed(mine, state, kind, aim);
  if (!g || !g.ok) { toast('mine.cantPlace'); return false; }
  return commit(mine, state, kind, g.cx, { cells: g.cells, y: g.y });
}

// ---- removing wooden structures (axe) ----
const KIND_OF = { [B_LADDER]: 'ladder', [B_PLATFORM]: 'platform', [B_ROPE]: 'rope' };

/** The connected run (ladder/rope: column, platform: row) through (x,y): { v, kind, cells:[x,y,...] } or null. */
export function structureAt(mine, x, y) {
  if (x < 0 || y < 0 || x >= mine.w || y >= mine.h) return null;
  const v = mine.build[y * mine.w + x], kind = KIND_OF[v];
  if (!kind) return null;
  const sx = v === B_PLATFORM ? 1 : 0, sy = v === B_PLATFORM ? 0 : 1;
  let ax = x, ay = y; while (isB(mine, ax - sx, ay - sy, v)) { ax -= sx; ay -= sy; }
  const cells = [];
  for (let cx = ax, cy = ay; isB(mine, cx, cy, v); cx += sx, cy += sy) cells.push(cx, cy);
  return { v, kind, cells };
}

/** Remove the structure run at (x,y) and return its material to storage (pro rata by cells). Returns refunded amounts or null. */
export function removeStructure(mine, state, x, y) {
  const st = structureAt(mine, x, y);
  if (!st) return null;
  if (inLevel(mine)) {                                // old rotten timber falls apart: no wood comes back from a level (it would leak into the home storage)
    const near = [];                                  // the axe takes the hit cell and 2 cells either side of it, not the whole run
    for (let i = 0; i < st.cells.length; i += 2) if (Math.abs(st.cells[i] - x) <= 2 && Math.abs(st.cells[i + 1] - y) <= 2) near.push(st.cells[i], st.cells[i + 1]);
    fill(mine, near, B_NONE);
    bus.emit('dig', { x: x + 0.5, y: y + 0.5, mat: 'wood', s: 0.5, n: 1 });
    bus.emit('built', { kind: st.kind, removed: true });
    return {};
  }
  const r = RECIPE_INDEX[st.kind], per = r.size.w * r.size.h, n = st.cells.length / 2;
  const cost = costOf(state, st.kind), got = {};
  for (const k of Object.keys(cost)) {
    const amt = k === 'rope' ? Math.round(n / per) * cost[k] : r2(cost[k] * n / per);   // ropes come back whole or not at all
    if (amt > 0) { state.storage.items[k] = r2((state.storage.items[k] || 0) + amt); got[k] = amt; }
  }
  if (got.wood) state.mine.built = Math.max(0, r2((state.mine.built || 0) - got.wood));
  fill(mine, st.cells, B_NONE);
  bus.emit('dig', { x: x + 0.5, y: y + 0.5, mat: 'wood', s: 0.5, n: 1 });
  for (const k of Object.keys(got)) bus.emit('pickup', { mat: k, id: k, amount: got[k] });
  bus.emit('built', { kind: st.kind, removed: true });
  return got;
}
