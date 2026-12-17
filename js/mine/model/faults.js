// Fault seams (siirrossaumat, phase 5 chunk 12 "Kiila ja lekka"). An OVERLAY on the terrain: the generator (mat / den) never reads it, so the v6 / v7 goldens are untouched.
// Only mines made after chunk 12 have them (state.mine.faults = true, pinned when the mine is made; older mines false) and only the home mine (the event, cache and
// abandoned levels have none).
// Geometry, per depth band of FAULT.band rows (absolute rows, deterministic from the mine seed, the band index and the mine width):
//   - fault ZONES: an ellipse crossed by two families of seams FAULT.spacing cells apart and 75-106 degrees to each other, so the rock inside is cut into blocks of
//     about 12-60 cells (q10 / q90; median ~35) (the wedge splits them, model/wedge.js);
//   - long single faults: steep seams 40-90 cells long (they bound blocks together with dug space).
// Every seam is a polyline of pieces of about FAULT.piece cells with a small sideways jitter. A cell is a fault cell when a seam passes through it (8-connected
// Bresenham, so a 4-connected flood fill never leaks across a seam) and it lies at least FAULT.from cells below the surface of its column.
// The per-chunk bitset (1 bit per cell, 128 bytes per 32x32 chunk) is computed in memory on first use only (the renderer: visible chunks; the wedge: chunks next to
// the player) and is never saved: it is derived again from the seed whenever it is needed.
import { hash32, mulberry32 } from '../../shared/rng.js';
import { CH } from './sand.js';

export const FAULT = { band: 96, from: 24, salt: 0xfa17, zonesPer: 160, zoneW: [40, 70], zoneH: [26, 44], spacing: [6, 10.5], piece: 5, jitter: 0.8, longPer: 320, longLen: [40, 90] };

/** Does this mine draw and use fault seams? The pinned flag (mine.faults, from state.mine.faults) and the home mine only. */
export const faultsOn = (mine) => !!(mine && mine.faults && (mine.kind || 'home') === 'home');

/**
 * The seams of depth band `b` as a flat Int32Array of segments [x0, y0, x1, y1, ...] (whole cells). Pure: (seed, width, band) -> the same segments every time.
 */
export function bandSegs(seed, w, b) {
  const r = mulberry32(hash32((seed >>> 0) ^ FAULT.salt, b, w));
  const R = (a, c) => a + (c - a) * r();
  const segs = [], top = b * FAULT.band;
  const line = (ax, ay, dx, dy, L) => {                 // a polyline from (ax, ay) along (dx, dy), L cells, jittered sideways between its ends
    const n = Math.max(1, Math.round(L / FAULT.piece));
    let qx = Math.round(ax), qy = Math.round(ay);
    for (let k = 1; k <= n; k++) {
      const t = L * k / n, j = k === n ? 0 : (r() * 2 - 1) * FAULT.jitter;
      const nx = Math.round(ax + dx * t - dy * j), ny = Math.round(ay + dy * t + dx * j);
      segs.push(qx, qy, nx, ny); qx = nx; qy = ny;
    }
  };
  const nz = Math.floor(w / FAULT.zonesPer * 0.9 + r());
  for (let z = 0; z < nz; z++) {
    const cx = R(0.06, 0.94) * w, cy = top + R(0.25, 0.75) * FAULT.band, a = R(FAULT.zoneW[0], FAULT.zoneW[1]) / 2, bb = R(FAULT.zoneH[0], FAULT.zoneH[1]) / 2;
    const th1 = (r() < 0.5 ? -1 : 1) * R(0.6, 1.15);                  // 34-66 degrees from the horizontal
    const th2 = th1 + (th1 > 0 ? -1 : 1) * R(1.3, 1.85);               // the second family, 75-106 degrees from the first
    for (const th of [th1, th2]) {
      const dx = Math.cos(th), dy = Math.sin(th), nx = -dy, ny = dx, sp = R(FAULT.spacing[0], FAULT.spacing[1]), reach = Math.max(a, bb);
      for (let o = -reach + R(0, sp); o < reach; o += sp + R(-0.6, 0.6)) {
        const px = cx + nx * o, py = cy + ny * o;
        const ex = (px - cx) / a, ey = (py - cy) / bb, fx = dx / a, fy = dy / bb;   // where the seam's line is inside the zone ellipse
        const A = fx * fx + fy * fy, B = 2 * (ex * fx + ey * fy), C = ex * ex + ey * ey - 1, D = B * B - 4 * A * C;
        if (D <= 0) continue;
        const s = Math.sqrt(D), t0 = (-B - s) / (2 * A), t1 = (-B + s) / (2 * A);
        if (t1 - t0 < 4) continue;
        line(px + dx * t0, py + dy * t0, dx, dy, t1 - t0);
      }
    }
  }
  const nl = Math.floor(w / FAULT.longPer * 0.7 + r());
  for (let k = 0; k < nl; k++) {
    const x = R(0, w), y = top + R(0, 0.3) * FAULT.band, th = (r() < 0.5 ? 1 : -1) * R(1.0, 1.35), L = R(FAULT.longLen[0], FAULT.longLen[1]);
    line(x, y, Math.cos(th) * Math.sign(th), Math.abs(Math.sin(th)), L);   // always downward, leaning left or right
  }
  return Int32Array.from(segs);
}

function bandOf(mine, b) {
  const c = mine.faultBands || (mine.faultBands = new Map());
  let s = c.get(b);
  if (!s) { s = bandSegs(mine.seed, mine.w, b); c.set(b, s); }
  return s;
}

/** The fault bitset of chunk k (CH*CH bits, bit (ly*CH + lx)), computed on first use and cached on the mine (mine.faultCache, memory only). Empty when the mine has no faults. */
export function faultBits(mine, k) {
  const cache = mine.faultCache || (mine.faultCache = new Map());
  let bits = cache.get(k);
  if (bits) return bits;
  bits = new Uint8Array(CH * CH / 8);
  cache.set(k, bits);
  if (!faultsOn(mine)) return bits;
  const X0 = (k % mine.cx) * CH, Y0 = ((k / mine.cx) | 0) * CH, X1 = X0 + CH - 1, Y1 = Y0 + CH - 1, B = FAULT.band;
  const { w, h, surface } = mine;
  const set = (x, y) => {
    if (x < X0 || x > X1 || y < Y0 || y > Y1 || x < 0 || x >= w || y >= h) return;
    if (y < surface[x] + FAULT.from) return;
    const o = (y - Y0) * CH + (x - X0); bits[o >> 3] |= 1 << (o & 7);
  };
  for (let b = Math.max(0, Math.floor(Y0 / B) - 1); b <= Math.floor(Y1 / B) + 1; b++) {
    const sg = bandOf(mine, b);
    for (let s = 0; s < sg.length; s += 4) {
      let x0 = sg[s], y0 = sg[s + 1];
      const x1 = sg[s + 2], y1 = sg[s + 3];
      if (Math.max(x0, x1) < X0 || Math.min(x0, x1) > X1 || Math.max(y0, y1) < Y0 || Math.min(y0, y1) > Y1) continue;
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (;;) {                                         // Bresenham (8-connected)
        set(x0, y0);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    }
  }
  return bits;
}

/** Is cell (x, y) on a fault seam? (Geometry only: the cell may be dug out already; callers check mat.) */
export function isFault(mine, x, y) {
  if (!faultsOn(mine) || x < 0 || y < 0 || x >= mine.w || y >= mine.h) return false;
  const bits = faultBits(mine, (y >> 5) * mine.cx + (x >> 5)), o = (y & 31) * CH + (x & 31);
  return (bits[o >> 3] & (1 << (o & 7))) !== 0;
}

/** Number of fault cells of chunk k (tests, debug). */
export function faultCount(mine, k) { const b = faultBits(mine, k); let n = 0; for (let i = 0; i < b.length; i++) for (let v = b[i]; v; v &= v - 1) n++; return n; }
