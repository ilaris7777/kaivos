// Prospector's scanner (plan-phase2 §4): a ping that marks the best mineral clusters within 12 m for 5 s, then a 10 s cooldown (the Kantama line: up to 20 m and 6 s, scanRangeOf / scanCooldownOf). Pure model, DOM-free.
// Runtime state is mine.scan = { cd, show, age, markers, ox, oy } (never saved; a loaded mine starts ready).
import { MATERIALS, MAT_INDEX, isFiller } from '../data/materials.js';
import { ownsGadget } from '../data/tools.js';
import { revealScan } from './fog.js';
import { bus } from '../../shared/bus.js';
import { mineLines } from './runtime6.js';
import { RULES } from '../../map/data/quality.js';
import { toolValue } from '../../shop/data/upgrades.js';
import { perkValue } from '../../shop/data/perks.js';
import { isLevelMine } from '../data/level.js';

export const SCAN = { range: 48, markers: 4, show: 5, cooldown: 10, minPrice: 4.5, bin: 8, dedupe: 8, price: 250 };
/** Range of the player's ping in cells (4 per metre): 12 m + 0.8 m per level of Kantama (20 m = 80 cells at level 10). SCAN.range is the base (level 0). */
export const scanRangeOf = (state) => toolValue('scanRange', (state && state.player && state.player.upgrades && state.player.upgrades.scanRange) || 0).range * 4;
/** Cooldown of the player's ping in seconds: 10 s - 0.4 s per level of Kantama (6 s at level 10). */
export const scanCooldownOf = (state) => toolValue('scanRange', (state && state.player && state.player.upgrades && state.player.upgrades.scanRange) || 0).cooldown;

/**
 * Markers around (x, y) in cells: every non-filler cell (price >= 4.5, soil / base never) within SCAN.range is binned into 8x8-cell clusters; clusters are ranked
 * by price x cells (the cluster's value) and the best 4 come back as { x, y, mat, n, value, rank } (x, y = the cluster cell nearest its centre, mat = its most
 * valuable mineral id). Same value: the nearer cluster first. A cluster whose marker is within 8 cells of a better one of the same mineral is the same vein and is skipped. Reads about 7 000 cells.
 */
/** Lisämerkit (scanRange perk): markers per ping, 4 base, +2 with the perk. */
export const markerCount = (state) => SCAN.markers + perkValue(state, 'scanRange');
export function scan(mine, x, y, range = SCAN.range, markers = SCAN.markers) {
  const R = range, B = SCAN.bin, w = mine.w, bw = Math.ceil(w / B), clusters = new Map();
  const y0 = Math.max(0, Math.floor(y - R)), y1 = Math.min(mine.h - 1, Math.ceil(y + R)), x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(w - 1, Math.ceil(x + R));
  for (let cy = y0; cy <= y1; cy++) {
    const dy = cy + 0.5 - y;
    for (let cx = x0; cx <= x1; cx++) {
      const dx = cx + 0.5 - x;
      if (dx * dx + dy * dy > R * R) continue;
      const m = mine.mat[cy * w + cx];
      if (!m) continue;
      const mt = MATERIALS[m];
      if (!mt || mt.cls === 'base' || mt.cls === 'soil' || isFiller(mt) || mt.price < SCAN.minPrice) continue;
      const key = Math.floor(cy / B) * bw + Math.floor(cx / B);
      let c = clusters.get(key);
      if (!c) { c = { key, n: 0, value: 0, sx: 0, sy: 0, byMat: {} }; clusters.set(key, c); }
      c.n++; c.value += mt.price; c.sx += cx + 0.5; c.sy += cy + 0.5;
      c.byMat[m] = (c.byMat[m] || 0) + mt.price;
    }
  }
  const list = [...clusters.values()];
  for (const c of list) c.dist = Math.hypot(c.sx / c.n - x, c.sy / c.n - y);
  list.sort((a, b) => b.value - a.value || a.dist - b.dist || a.key - b.key);
  const mark = (c) => {
    const mx = c.sx / c.n, my = c.sy / c.n;
    let mat = 0, best = -1; for (const k of Object.keys(c.byMat)) if (c.byMat[k] > best) { best = c.byMat[k]; mat = +k; }
    // the cluster's own cell of that mineral closest to the centre, so the marker sits on real ore
    const bx0 = (c.key % bw) * B, by0 = Math.floor(c.key / bw) * B;
    let px = mx, py = my, bd = Infinity;
    for (let cy = by0; cy < Math.min(mine.h, by0 + B); cy++) for (let cx = bx0; cx < Math.min(w, bx0 + B); cx++) {
      if (mine.mat[cy * w + cx] !== mat) continue;
      const dx = cx + 0.5 - x, dy = cy + 0.5 - y; if (dx * dx + dy * dy > R * R) continue;
      const d = (cx + 0.5 - mx) ** 2 + (cy + 0.5 - my) ** 2;
      if (d < bd) { bd = d; px = cx + 0.5; py = cy + 0.5; }
    }
    return { x: px, y: py, mat, n: c.n, value: Math.round(c.value * 10) / 10, rank: 0 };
  };
  // best first; a cluster of the same mineral within SCAN.dedupe cells of a better one is the same vein: skipped, the slot goes to the next cluster
  const out = [];
  for (const c of list) {
    if (out.length >= markers) break;
    const m = mark(c);
    if (out.some((o) => o.mat === m.mat && Math.hypot(o.x - m.x, o.y - m.y) < SCAN.dedupe)) continue;
    m.rank = out.length + 1; out.push(m);
  }
  // the treasure chamber's unopened chest (mine.chamber = state.mine.chamber, set by tryScan) is always marked first when it is within range
  const ch = mine.chamber, tr = mine.treasure;
  if (ch && !ch.opened && tr) {
    const cx = (tr.chest.x0 + tr.chest.x1) / 2, cy = (tr.chest.y0 + tr.chest.y1) / 2;
    if ((cx - x) ** 2 + (cy - y) ** 2 <= R * R) {
      out.unshift({ x: cx, y: cy, mat: MAT_INDEX.ancient, n: 1, value: 0, rank: 1, treasure: true });
      out.length = Math.min(out.length, markers);
      out.forEach((m, i) => { m.rank = i + 1; });
    }
  }
  return out;
}

export const KAIKU_MAX = 16;   // hard cap (bounds the markers drawn and the scan cost, whatever the vein count); at most this many extra echo markers per ping (nearest veins first)
/**
 * Kaiku (Mythic rule, chunk 6b): every vein (8-connected group of cells) of mineral `mat` within `range` cells of (x, y), as markers { x, y, mat, n, value, rank: 0, kaiku: true }
 * (x, y = the vein's cell nearest its centre). Markers only: the caller never reveals fog for them. A vein within SCAN.dedupe cells of a marker in `have` (same mineral) is skipped.
 */
export function scanVeins(mine, x, y, mat, range, have = []) {
  const { w, h } = mine, R2 = range * range, y0 = Math.max(0, Math.floor(y - range)), y1 = Math.min(h - 1, Math.ceil(y + range)), x0 = Math.max(0, Math.floor(x - range)), x1 = Math.min(w - 1, Math.ceil(x + range));
  const seen = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1)), bw = x1 - x0 + 1, veins = [], price = MATERIALS[mat] ? MATERIALS[mat].price : 0;
  const inR = (cx, cy) => (cx + 0.5 - x) ** 2 + (cy + 0.5 - y) ** 2 <= R2;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    if (mine.mat[cy * w + cx] !== mat || seen[(cy - y0) * bw + cx - x0] || !inR(cx, cy)) continue;
    const cells = [], stack = [cx, cy]; seen[(cy - y0) * bw + cx - x0] = 1;
    let sx = 0, sy = 0;
    while (stack.length) {
      const py = stack.pop(), px = stack.pop(); cells.push(px, py); sx += px + 0.5; sy += py + 0.5;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx, ny = py + dy;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1 || seen[(ny - y0) * bw + nx - x0] || mine.mat[ny * w + nx] !== mat || !inR(nx, ny)) continue;
        seen[(ny - y0) * bw + nx - x0] = 1; stack.push(nx, ny);
      }
    }
    const n = cells.length / 2, mx = sx / n, my = sy / n;
    let bx = cells[0] + 0.5, by = cells[1] + 0.5, bd = Infinity;
    for (let k = 0; k < cells.length; k += 2) { const d = (cells[k] + 0.5 - mx) ** 2 + (cells[k + 1] + 0.5 - my) ** 2; if (d < bd) { bd = d; bx = cells[k] + 0.5; by = cells[k + 1] + 0.5; } }
    veins.push({ x: bx, y: by, mat, n, value: Math.round(n * price * 10) / 10, rank: 0, kaiku: true, dist: Math.hypot(bx - x, by - y) });
  }
  veins.sort((a, b) => a.dist - b.dist || a.y - b.y || a.x - b.x);
  const out = [];
  for (const v of veins) {
    if (out.length >= KAIKU_MAX) break;
    if (have.some((o) => o.mat === mat && Math.hypot(o.x - v.x, o.y - v.y) < SCAN.dedupe)) continue;
    delete v.dist; out.push(v);
  }
  return out;
}

/** Scanner state of a mine (created on first use). */
export const scanState = (mine) => mine.scan || (mine.scan = { cd: 0, show: 0, age: 0, markers: [], ox: 0, oy: 0 });
/** Cooldown left in seconds (0 = ready). */
export const scanCooldown = (mine) => (mine.scan ? mine.scan.cd : 0);

/**
 * Ping from the player's chest. Needs the scanner (a gadget) and a finished cooldown. Returns { ok, markers } or { ok: false, reason: 'notOwned' | 'cooldown', left }.
 * The cooldown also runs when nothing valuable is near (the ping was spent).
 */
export function tryScan(mine, state) {
  if (!ownsGadget(state, 'scanner')) return { ok: false, reason: 'notOwned' };
  const s = scanState(mine);
  if (s.cd > 0) return { ok: false, reason: 'cooldown', left: s.cd };
  const p = mine.player, ox = p.x, oy = p.y - 5;
  mine.chamber = isLevelMine(mine) ? null : state.mine ? state.mine.chamber || null : null;   // the home mine's chamber is not in a level
  const range = scanRangeOf(state), base = scan(mine, ox, oy, range, markerCount(state)), kk = mineLines(mine, state).kaiku;
  s.markers = base; s.ox = ox; s.oy = oy; s.range = range;
  if (kk) {                                    // Kaiku (Mythic rule): every vein of that mineral within 30 m is marked too, after the normal markers
    const echo = scanVeins(mine, ox, oy, kk, RULES.kaikuM * 4, base);
    echo.forEach((m, i) => { m.rank = base.length + i + 1; });
    s.markers = base.concat(echo);
  }
  s.cd = s.cdMax = scanCooldownOf(state); s.show = s.markers.length ? SCAN.show : 0; s.age = 0;
  if (mine.fog) revealScan(mine, ox, oy, range, base, SCAN.bin);     // the ping becomes the cave map (model/fog.js); only the normal markers reveal, an echo never sets a fog bit
  bus.emit('scan', { x: ox, y: oy, n: s.markers.length });
  return { ok: true, markers: s.markers };
}

/** Advance the timers by dt (call once per sim step): the markers fade after 5 s, the next ping is ready after 10 s. */
export function tickScan(mine, dt) {
  const s = mine.scan; if (!s) return;
  s.age += dt;
  if (s.cd > 0) s.cd = Math.max(0, s.cd - dt);
  if (s.show > 0) { s.show = Math.max(0, s.show - dt); if (s.show <= 0) s.markers = []; }
}
