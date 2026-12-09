// Dynamite throw (dynamiitti-hissiarkku.md B1): the flight of a stick as a pure, deterministic function of the terrain.
// A stick is { x, y, vx, vy } in cells (y grows down). One tick = semi-implicit Euler at 60 Hz with the player's gravity (a clean parabola, no drag), the step cut into
// sub-segments of at most 0.5 cell, each walked cell by cell (Amanatides-Woo grid DDA), so a stick can never tunnel through a thin wall, floor or diagonal gap.
// The same `flyTick` drives the real flight and the arc preview, so the preview is exact. DOM-free.
import { TOOLS } from '../data/tools.js';

const T = TOOLS.dynamite.blast.throw;
const STEP = 1 / 60;
export const THROW = T;

/** Throw speed (cells/s) for a hold of `ticks` sim ticks: a tap (< tapT) is the short lob vMin, then linear to vMax over chargeT, then full. */
export function powerOf(ticks) {
  const s = ticks / 60;
  return s < T.tapT ? T.vMin : T.vMin + (T.vMax - T.vMin) * Math.min(1, s / T.chargeT);
}

/** Solid for a stick: terrain, protected cells (all mat != 0) and the world sides / bottom. Above row 0 is open sky. */
function solidAt(mine, x, y) {
  if (x < 0 || x >= mine.w || y >= mine.h) return true;
  return y >= 0 && mine.mat[y * mine.w + x] !== 0;
}
/** A platform (build 2) holds a stick only from above. */
const platformAt = (mine, x, y) => y >= 0 && y < mine.h && x >= 0 && x < mine.w && mine.build[y * mine.w + x] === 2 && !mine.mat[y * mine.w + x];

/**
 * Walk the segment (x0,y0)->(x1,y1) cell by cell. Returns null, or the first obstacle: { x, y (exact hit point), cx, cy (the last air cell before it), nx, ny (face normal, pointing into the air) }.
 * `down` = the stick is falling (vy > 0): only then a platform counts, and only when entered through its top edge. On an exact corner crossing both side cells are tested.
 */
export function sweep(mine, x0, y0, x1, y1, down = false) {
  let cx = Math.floor(x0), cy = Math.floor(y0);
  const dx = x1 - x0, dy = y1 - y0, sx = Math.sign(dx), sy = Math.sign(dy);
  const tdx = sx ? Math.abs(1 / dx) : Infinity, tdy = sy ? Math.abs(1 / dy) : Infinity;
  let tx = sx > 0 ? (cx + 1 - x0) * tdx : sx < 0 ? (x0 - cx) * tdx : Infinity;
  let ty = sy > 0 ? (cy + 1 - y0) * tdy : sy < 0 ? (y0 - cy) * tdy : Infinity;
  const at = (t, hx, hy, nx, ny) => ({ x: x0 + dx * t, y: y0 + dy * t, cx: hx, cy: hy, nx, ny });
  for (let guard = 0; guard < 64; guard++) {
    const t = Math.min(tx, ty);
    if (t > 1) return null;
    if (Math.abs(tx - ty) < 1e-9) {                                         // exact corner: both neighbours count
      if (solidAt(mine, cx + sx, cy)) return at(t, cx, cy, -sx, 0);
      if (solidAt(mine, cx, cy + sy)) return at(t, cx, cy, 0, -sy);
      if (down && platformAt(mine, cx, cy + sy)) return at(t, cx, cy, 0, -1);
      cx += sx; cy += sy; tx += tdx; ty += tdy;
      if (solidAt(mine, cx, cy)) return at(t, cx - sx, cy - sy, 0, -sy);
      if (down && platformAt(mine, cx, cy)) return at(t, cx - sx, cy - sy, 0, -1);
    } else if (tx < ty) {
      cx += sx; tx += tdx;
      if (solidAt(mine, cx, cy)) return at(t, cx - sx, cy, -sx, 0);
    } else {
      cy += sy; ty += tdy;
      if (solidAt(mine, cx, cy)) return at(t, cx, cy - sy, 0, -sy);
      if (down && sy > 0 && platformAt(mine, cx, cy)) return at(t, cx, cy - sy, 0, -1);
    }
  }
  return null;
}

/**
 * One sim tick of a flying stick (mutates s). Returns null while it flies on, or the hit { x, y, cx, cy, nx, ny } where it sticks (s is left at the hit point).
 * A hit on an invisible side wall above the world (cy < 0) bounces the stick back instead (it cannot stick to the sky).
 */
export function flyTick(mine, s, dt = STEP) {
  s.vy += T.g * dt;
  const x1 = s.x + s.vx * dt, y1 = s.y + s.vy * dt, down = s.vy > 0;
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - s.x, y1 - s.y) / 0.5));
  let x = s.x, y = s.y;
  for (let k = 1; k <= n; k++) {
    const xa = s.x + (x1 - s.x) * k / n, ya = s.y + (y1 - s.y) * k / n;
    const hit = sweep(mine, x, y, xa, ya, down);
    if (hit) {
      if (hit.cy < 0) { s.vx = -s.vx; s.x = x; s.y = y; return null; }
      s.x = hit.x; s.y = hit.y; return hit;
    }
    x = xa; y = ya;
  }
  s.x = x1; s.y = y1;
  return null;
}

/** Where a stick leaves the hand: the chest, one cell in front; at the player's centre when that point is inside rock (hugging a wall). */
export function spawnPoint(mine) {
  const p = mine.player, f = p.facing || 1, oy = p.y - 5;
  const fx = p.x + f, ix = Math.floor(fx), iy = Math.floor(oy);
  return solidAt(mine, ix, iy) ? { x: p.x, y: oy } : { x: fx, y: oy };
}

/** Launch state for a throw of `ticks` held ticks toward the world point `aim`: { x, y, vx, vy }. Includes half of the player's own velocity. */
export function launchOf(mine, aim, ticks) {
  const p = mine.player, o = spawnPoint(mine), pw = powerOf(ticks);
  let dx = aim ? aim.x - o.x : p.facing || 1, dy = aim ? aim.y - o.y : 0;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) { dx = p.facing || 1; dy = 0; } else { dx /= d; dy /= d; }
  let vx = dx * pw + T.inherit * (p.vx || 0), vy = dy * pw + T.inherit * (p.vy || 0);
  const v = Math.hypot(vx, vy); if (v > T.vCap) { vx *= T.vCap / v; vy *= T.vCap / v; }
  return { x: o.x, y: o.y, vx, vy };
}

/** Arc preview: runs the real `flyTick` up to T.arcTicks ahead. Returns { pts: [x, y, ...] every arcEvery ticks, hit (or null), ticks, x, y (end point) }. */
export function predictArc(mine, aim, ticks) {
  const s = launchOf(mine, aim, ticks), pts = [];
  let hit = null, t = 0;
  for (; t < T.arcTicks; t++) {
    hit = flyTick(mine, s);
    if (t % T.arcEvery === T.arcEvery - 1 || hit) pts.push(s.x, s.y);
    if (hit) break;
  }
  return { pts, hit, ticks: t + 1, x: s.x, y: s.y };
}
