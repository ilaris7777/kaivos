// Fog of reveal (v6 home mines; plan phase 4.5 chunk 5). Pure model, DOM-free.
// mine.fog = { fw, fh, m, cnt, ver, ... }: one byte per 2x2-cell block (1 = seen, and stays seen), 16x16 blocks per 32x32-cell chunk (the chunk index is the mine's own
// cy*cx+cx). Everything above the surface + 2 m is always seen (computed in createFog / growFog, never saved). Mines without a fog (older generators, the level) have mine.fog == null.
import { b64enc, b64dec } from './b64.js';

export const FOG = { ray: { n: 48, len: 28, every: 6, skin: 2 }, body: 5, dig: 2, surfaceM: 2 };
const FC = 16;                                    // mask blocks per chunk side
const SURFACE_CELLS = FOG.surfaceM * 4;
export const hasFog = (mine) => !!mine.fog;

/** Is this mine one that has a fog? */
export const wantsFog = (mine) => mine.kind === 'home' && mine.genVersion >= 6;

function surfaceRows(mine, bx) {                  // mask rows (exclusive) of column block bx that are always seen
  const s = mine.surface, x0 = bx * 2, x1 = Math.min(mine.w - 1, x0 + 1);
  const top = Math.min(s[x0] == null ? 0 : s[x0], s[x1] == null ? 0 : s[x1]);
  return Math.max(0, Math.min(mine.fog.fh, Math.ceil((top + SURFACE_CELLS) / 2)));
}
/** Cells (blocks) of chunk k that lie inside the mask. */
export function chunkCells(f, k) {
  const cx = k % f.cx, cy = (k / f.cx) | 0;
  return Math.min(FC, f.fw - cx * FC) * Math.min(FC, f.fh - cy * FC);
}
function alloc(mine, f) {
  f.fw = Math.ceil(mine.w / 2); f.fh = Math.ceil(mine.h / 2);
  f.cx = Math.ceil(mine.w / 32); f.cy = Math.ceil(mine.h / 32);
}
function applySurface(mine) {
  const f = mine.fog;
  for (let bx = 0; bx < f.fw; bx++) { const r = surfaceRows(mine, bx); for (let by = 0; by < r; by++) setBlock(f, bx, by); }
}

export function createFog(mine) {
  const f = mine.fog = { fw: 0, fh: 0, cx: 0, cy: 0, m: null, cnt: null, ver: null, lcx: -9, lcy: -9, t: 0, last: -99, pend: false, phase: 0, rays: 0 };
  alloc(mine, f);
  f.m = new Uint8Array(f.fw * f.fh); f.cnt = new Uint16Array(f.cx * f.cy); f.ver = new Uint32Array(f.cx * f.cy);
  applySurface(mine);
  return f;
}
/** The mine got deeper (deepen): grow the mask, the seen blocks stay. */
export function growFog(mine) {
  const f = mine.fog; if (!f) return;
  const oldN = f.cnt.length;
  alloc(mine, f);
  if (f.m.length < f.fw * f.fh) { const m = new Uint8Array(f.fw * f.fh); m.set(f.m); f.m = m; }
  const n = f.cx * f.cy;
  if (n > oldN) { const c = new Uint16Array(n), v = new Uint32Array(n); c.set(f.cnt); v.set(f.ver); f.cnt = c; f.ver = v; }
  for (let k = Math.max(0, oldN - f.cx); k < n; k++) f.ver[k]++;   // the old last chunk row may have been partial
  applySurface(mine);
}

function setBlock(f, bx, by) {
  if (bx < 0 || by < 0 || bx >= f.fw || by >= f.fh) return false;
  const i = by * f.fw + bx;
  if (f.m[i]) return false;
  f.m[i] = 1;
  const cx = bx >> 4, cy = by >> 4, k = cy * f.cx + cx; f.cnt[k]++; f.ver[k]++;
  const lx = bx & 15, ly = by & 15;                    // a border block is the apron of the neighbouring chunks' fog tiles (render.js): they redraw too
  const x0 = lx === 0 ? -1 : 0, x1 = lx === 15 ? 1 : 0, y0 = ly === 0 ? -1 : 0, y1 = ly === 15 ? 1 : 0;
  if (x0 | x1 | y0 | y1) for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) {
    const nx = cx + dx, ny = cy + dy;
    if ((dx || dy) && nx >= 0 && ny >= 0 && nx < f.cx && ny < f.cy) f.ver[ny * f.cx + nx]++;
  }
  return true;
}
/** Has the cell been seen? Always true without a fog. Out-of-range cells count as seen (nothing to hide). */
export function isSeen(mine, x, y) {
  const f = mine.fog; if (!f) return true;
  const bx = Math.floor(x) >> 1, by = Math.floor(y) >> 1;
  if (bx < 0 || by < 0 || bx >= f.fw || by >= f.fh) return true;
  return f.m[by * f.fw + bx] === 1;
}
export function seenCount(mine) { const f = mine.fog; if (!f) return 0; let n = 0; for (let k = 0; k < f.cnt.length; k++) n += f.cnt[k]; return n; }

/** Fog of reveal for build plans: a plan { ax, ay, cells:[x,y,...] } over any unseen cell is no plan (no ghost, no placing; nothing is told about the dark). */
export function planSeen(mine, g) {
  if (!mine.fog || !g) return true;
  if (!isSeen(mine, g.ax, g.ay)) return false;
  for (let i = 0; i < g.cells.length; i += 2) if (!isSeen(mine, g.cells[i], g.cells[i + 1])) return false;
  return true;
}
/** Reveal every block whose cells are within r cells of (x, y). */
export function revealCircle(mine, x, y, r) {
  const f = mine.fog; if (!f) return 0;
  let n = 0;
  const bx0 = Math.floor((x - r) / 2), bx1 = Math.floor((x + r) / 2), by0 = Math.floor((y - r) / 2), by1 = Math.floor((y + r) / 2), rr = (r + 0.8) * (r + 0.8);
  for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
    const dx = bx * 2 + 1 - x, dy = by * 2 + 1 - y;
    if (dx * dx + dy * dy <= rr && setBlock(f, bx, by)) n++;
  }
  return n;
}
/** Reveal the cells of a rectangle (inclusive cell coordinates), padded by pad cells. */
export function revealRect(mine, x0, y0, x1, y1, pad = 0) {
  const f = mine.fog; if (!f) return 0;
  let n = 0;
  for (let by = Math.floor((y0 - pad) / 2); by <= Math.floor((y1 + pad) / 2); by++) for (let bx = Math.floor((x0 - pad) / 2); bx <= Math.floor((x1 + pad) / 2); bx++) if (setBlock(f, bx, by)) n++;
  return n;
}
export function revealChunk(mine, k) {
  const f = mine.fog; if (!f || k < 0 || k >= f.cnt.length) return;
  const cx = k % f.cx, cy = (k / f.cx) | 0;
  for (let by = cy * FC; by < Math.min(f.fh, cy * FC + FC); by++) for (let bx = cx * FC; bx < Math.min(f.fw, cx * FC + FC); bx++) setBlock(f, bx, by);
}

/**
 * Lamp sight: n rays from (ox, oy) (the chest, in cells), walking the grid cell by cell (exact DDA) through air up to `len` cells. Air is revealed (wider with
 * distance, so rays 3 cells apart still leave no holes; the widening only touches air cells reached through air), then the first wall for `skin` cells.
 * A ray ends at the first solid cell after which air follows, and at `skin` solid cells in total, so nothing behind a wall shows. A diagonal step between
 * two solid side cells is solid too. The ray fan alternates by half a step each call, so a few calls fill the gaps.
 */
export function revealRays(mine, ox, oy, n = FOG.ray.n, len = FOG.ray.len) {
  const f = mine.fog; if (!f) return 0;
  const { w, h, mat } = mine, maxSolid = FOG.ray.skin;
  let got = 0;
  const see = (x, y) => { if (setBlock(f, x >> 1, y >> 1)) got++; };
  const air = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mat[y * w + x] === 0;
  f.phase = f.phase ? 0 : 0.5; f.rays++;
  for (let i = 0; i < n; i++) {
    const a = (i + f.phase) / n * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    let x = Math.floor(ox), y = Math.floor(oy), solid = 0;
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    const tdx = Math.abs(dx) < 1e-9 ? Infinity : 1 / Math.abs(dx), tdy = Math.abs(dy) < 1e-9 ? Infinity : 1 / Math.abs(dy);
    let tmx = tdx === Infinity ? Infinity : (dx > 0 ? x + 1 - ox : ox - x) * tdx, tmy = tdy === Infinity ? Infinity : (dy > 0 ? y + 1 - oy : oy - y) * tdy, t = 0;
    for (let g = 0; g < 256; g++) {
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      if (mat[y * w + x] === 0) {
        if (solid) break;                                      // air behind a wall: not seen
        const hw = Math.min(2, (t / 8) | 0);
        see(x, y);
        if (hw) for (let k = 0; k < 4; k++) {                  // widen only over air that is reached through air along the diagonal
          const ux = k & 1 ? 1 : -1, uy = k & 2 ? 1 : -1;
          let ok = true; for (let j = 1; j <= hw && ok; j++) ok = air(x + ux * j, y + uy * j) && (air(x + ux * (j - 1), y + uy * j) || air(x + ux * j, y + uy * (j - 1)));
          if (ok) see(x + ux * hw, y + uy * hw);
        }
      } else {
        see(x, y);
        if (++solid >= maxSolid) break;
      }
      let nx = x, ny = y;
      if (Math.abs(tmx - tmy) < 1e-9) {                       // through a corner: both side cells solid = a closed diagonal
        t = tmx; nx += sx; ny += sy; tmx += tdx; tmy += tdy;
        if (!air(x + sx, y) && !air(x, y + sy)) { if (x + sx >= 0 && x + sx < w && y + sy >= 0 && y + sy < h) { see(x + sx, y + sy); } break; }
      } else if (tmx < tmy) { t = tmx; nx += sx; tmx += tdx; } else { t = tmy; ny += sy; tmy += tdy; }
      if (t > len) break;
      x = nx; y = ny;
    }
  }
  return got;
}

/** Scanner ping: all cave air within `range` cells with a 1-cell wall border becomes seen for good, plus the 8x8-cell bins of the markers. */
export function revealScan(mine, ox, oy, range, markers = [], bin = 8) {
  const f = mine.fog; if (!f) return 0;
  const { w, h, mat } = mine;
  let got = 0;
  const y0 = Math.max(0, Math.floor(oy - range)), y1 = Math.min(h - 1, Math.ceil(oy + range)), x0 = Math.max(0, Math.floor(ox - range)), x1 = Math.min(w - 1, Math.ceil(ox + range)), R2 = range * range;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - oy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - ox;
      if (dx * dx + dy * dy > R2 || mat[y * w + x] !== 0) continue;
      if (setBlock(f, (x - 1) >> 1, (y - 1) >> 1)) got++; if (setBlock(f, (x + 1) >> 1, (y - 1) >> 1)) got++; if (setBlock(f, (x - 1) >> 1, (y + 1) >> 1)) got++; if (setBlock(f, (x + 1) >> 1, (y + 1) >> 1)) got++;
    }
  }
  for (const m of markers) { const bx = Math.floor(m.x / bin) * bin, by = Math.floor(m.y / bin) * bin; got += revealRect(mine, bx, by, bx + bin - 1, by + bin - 1); }
  return got;
}

/** A hit dug at (x, y): reveal around it and ask for a ray fan. */
export function fogDug(mine, x, y) {
  const f = mine.fog; if (!f) return;
  revealCircle(mine, x + 0.5, y + 0.5, FOG.dig); f.pend = true;
}
/** Rays of a fan of length `len`: the base fan's angular density kept (48 rays at 28 cells, more for a longer Valokeila beam) so the far end leaves no wider gaps. */
export const raysFor = (len) => Math.max(FOG.ray.n, Math.round(FOG.ray.n * len / FOG.ray.len));
/** Per sim tick: the body radius when the player has moved a cell, and the lamp's ray fan every 6 ticks while moving or digging. len = the lamp's reach (Valokeila, chunk 10: 28-40 cells). */
export function fogTick(mine, len = FOG.ray.len, p = mine.player, count = true) {
  const f = mine.fog; if (!f) return;
  if (count) f.t++;                     // multiplayer: called once per player in that player's context (lcx / lcy / pend / last are swapped per player, model/players.js); the clock counts once
  const cx = Math.floor(p.x), cy = Math.floor(p.y);
  if (cx !== f.lcx || cy !== f.lcy) { f.lcx = cx; f.lcy = cy; f.pend = true; revealCircle(mine, p.x, p.y - 5, FOG.body); }
  if (f.pend && f.t - f.last >= FOG.ray.every) { f.pend = false; f.last = f.t; revealRays(mine, p.x, p.y - 5, raysFor(len), len); }
}

// ---- save: { chunks: { k: '1' | base64(32 bytes) } }. The surface band is not saved; a chunk with nothing but it is omitted.
export function encodeFog(mine) {
  const f = mine.fog; if (!f) return null;
  const chunks = {}, buf = new Uint8Array(32), sr = new Uint16Array(f.fw);
  for (let bx = 0; bx < f.fw; bx++) sr[bx] = surfaceRows(mine, bx);
  for (let k = 0; k < f.cnt.length; k++) {
    if (!f.cnt[k]) continue;
    const cx = k % f.cx, cy = (k / f.cx) | 0;
    buf.fill(0); let any = false;
    for (let ly = 0; ly < FC; ly++) { const by = cy * FC + ly; if (by >= f.fh) break; for (let lx = 0; lx < FC; lx++) { const bx = cx * FC + lx; if (bx >= f.fw) break; if (f.m[by * f.fw + bx] && by >= sr[bx]) { const o = ly * FC + lx; buf[o >> 3] |= 1 << (o & 7); any = true; } } }
    if (!any) continue;
    chunks[k] = f.cnt[k] >= chunkCells(f, k) ? '1' : b64enc(buf);
  }
  return { chunks };
}
export function decodeFog(mine, data) {
  const f = mine.fog; if (!f || !data || !data.chunks) return;
  for (const key of Object.keys(data.chunks)) {
    const k = Number(key), s = data.chunks[key];
    if (!(k >= 0 && k < f.cnt.length) || typeof s !== 'string') continue;
    if (s === '1') { revealChunk(mine, k); continue; }
    if (s.length !== 44) continue;
    const buf = b64dec(s), cx = k % f.cx, cy = (k / f.cx) | 0;
    for (let o = 0; o < 256; o++) if (buf[o >> 3] & (1 << (o & 7))) setBlock(f, cx * FC + (o & 15), cy * FC + (o >> 4));
  }
}
