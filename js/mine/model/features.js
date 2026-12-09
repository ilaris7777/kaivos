// Geodes and kimberlite pipes (generator v5 + pinned per-mine `features`). Pure and seeded. Every placement is derived from (seed, index) with its
// own rng and clipped at the mine floor, so the same features in a deeper mine keep their upper part exactly (deepening reveals more of them).
import { MAT_INDEX } from '../data/materials.js';
import { FEATURES, CHAMBER } from '../data/features.js';
import { DEEP6 } from '../data/depth6.js';
import { mulberry32, noise2 } from '../../shared/rng.js';
import { pipeSpecs6, geodesOfBand, coresIn } from './gen6deep.js';
import { createZonePlan, normZones, zoneVer } from './zones.js';

const SURFACE_ROW = 24;             // = gen.js SURFACE_ROW (kept local: gen.js imports this module)
const KIMB = MAT_INDEX.kimberlite, CHAL = MAT_INDEX.chalcedony, DIAMOND = MAT_INDEX.diamond, BEDROCK = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma;
const rngFor = (seed, salt, a, b = 0) => mulberry32((seed ^ Math.imul(salt, 0x9E3779B1) ^ Math.imul(a + 1, 0x85EBCA6B) ^ Math.imul(b + 1, 0xC2B2AE35)) >>> 0);
const hash2 = (seed, x, y) => { let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const SALT_GEODE = 0x6e0d, SALT_PIPE = 0x91be, SALT_DIAM = 0xd1a3, SALT_CHAMBER = 0xa9c1;
const ANCIENT = MAT_INDEX.ancient;

/** Pipe k: { k, cx, wid, topM, topRow }. Pure in (seed, w, k, earlier pipes). */
export function pipeSpec(seed, w, k, earlier = []) {
  const rng = rngFor(seed, SALT_PIPE, k);
  let out = null;
  for (let tries = 0; tries < 16; tries++) {
    const wid = FEATURES.PIPE_WIDTH[0] + Math.floor(rng() * (FEATURES.PIPE_WIDTH[1] - FEATURES.PIPE_WIDTH[0] + 1));
    const topM = FEATURES.PIPE_TOP[0] + rng() * (FEATURES.PIPE_TOP[1] - FEATURES.PIPE_TOP[0]);
    const cx = Math.floor(16 + wid + rng() * (w - 32 - 2 * wid));
    out = { k, cx, wid, topM, topRow: SURFACE_ROW + 3 + Math.round(topM * 4), seedN: (seed + 7 * k + 31) >>> 0 };
    if (earlier.every((p) => Math.abs(p.cx - cx) > 28)) break;
  }
  return out;
}
export function pipeSpecs(seed, w, n) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(pipeSpec(seed, w, k, out));
  return out;
}
/** Centre column and half width of a pipe at row y (smooth noise of (seed, k, y) only). */
const pipeCenter = (p, y) => p.cx + (noise2(p.seedN, 3, y, 36) - 0.5) * 8;
const pipeHalf = (p, y) => p.wid / 2 + (noise2(p.seedN + 1, 5, y, 7) - 0.5) * 3;

/** Geode k: { k, cx, cy, rx, ry, depthM, lining, ph }. Depth band by index; avoids earlier geodes and the pipes. */
export function geodeSpec(seed, w, k, earlier = [], pipes = []) {
  const rng = rngFor(seed, SALT_GEODE, k);
  const band = FEATURES.GEODE_BANDS[k % FEATURES.GEODE_BANDS.length];
  let out = null;
  for (let tries = 0; tries < 24; tries++) {
    const depthM = band[0] + rng() * (band[1] - band[0]), r = FEATURES.GEODE_R[0] + rng() * (FEATURES.GEODE_R[1] - FEATURES.GEODE_R[0]);
    const rx = r * (1 + rng() * 0.15), ry = r * (1 + rng() * 0.15);
    const cx = 10 + rx + rng() * (w - 20 - 2 * rx), cy = SURFACE_ROW + depthM * 4;
    const ph = rng() * 6.283, ph2 = rng() * 6.283, pick = rng();
    const cand = FEATURES.LINING.filter((l) => depthM >= l.from && depthM <= l.to);
    const lining = (cand.length ? cand[Math.min(cand.length - 1, Math.floor(pick * cand.length))] : FEATURES.LINING[0]).id;
    out = { k, cx, cy, rx, ry, depthM, lining, ph, ph2 };
    const R = Math.max(rx, ry) + 2;
    const clash = earlier.some((g) => Math.hypot(g.cx - cx, g.cy - cy) < Math.max(g.rx, g.ry) + R + 4)
      || pipes.some((p) => cy + R > p.topRow - 4 && Math.abs(pipeCenter(p, Math.round(cy)) - cx) < pipeHalf(p, Math.round(cy)) + R + 4);
    if (!clash) break;
  }
  return out;
}
export function geodeSpecs(seed, w, n, pipes = []) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(geodeSpec(seed, w, k, out, pipes));
  return out;
}

/** Cell may be overwritten by a structure: solid or cave air inside the mine, never bedrock, magma or protected ground. */
const free = (mat, prot, i) => !prot[i] && mat[i] !== BEDROCK && mat[i] !== MAGMA;

/**
 * Place the pinned features into the generated field (after the caves and the magma). features = {geodes, pipes}; h only clips (floor = h - bedrock rows).
 * Returns the placement lists (also used by tests and the debug tools).
 */
export function placeFeatures({ mat, den, prot, w, h, seed, floor, features }) {
  const ng = Math.max(0, Math.min(FEATURES.MAX_GEODES, (features && features.geodes) | 0)), np = Math.max(0, Math.min(FEATURES.MAX_PIPES, (features && features.pipes) | 0));
  const pipes = pipeSpecs(seed, w, np), geodes = geodeSpecs(seed, w, ng, pipes);
  for (const p of pipes) {
    const half = (y) => pipeHalf(p, y);
    for (let y = p.topRow - 3; y < floor; y++) {
      const c = pipeCenter(p, y), hf = half(y);
      for (let x = Math.floor(c - hf - 2); x <= Math.ceil(c + hf + 2); x++) {
        if (x < 3 || x >= w - 3) continue;
        const edge = (hash2(p.seedN, x, y) - 0.5) * 1.6;
        if (Math.abs(x - c) > hf + edge) continue;
        if (y < p.topRow + Math.round((hash2(p.seedN + 9, x, 0) - 0.5) * 5)) continue;          // ragged top
        const i = y * w + x;
        if (mat[i] && free(mat, prot, i)) mat[i] = KIMB;                // caves stay open
      }
    }
    // diamond pockets: per DIAMOND_STEP band below DIAMOND_FROM, own rng per band; consumed the same whatever h is
    for (let b = 0; ; b++) {
      const m0 = FEATURES.DIAMOND_FROM + b * FEATURES.DIAMOND_STEP, y0 = SURFACE_ROW + 3 + Math.ceil(m0 * 4) + 1, span = FEATURES.DIAMOND_STEP * 4;
      if (y0 >= floor) break;
      const rng = rngFor(seed, SALT_DIAM, p.k, b);
      const n = 1 + (rng() < Math.min(0.5, b * 0.18) ? 1 : 0);
      for (let j = 0; j < n; j++) {
        const py = Math.floor(y0 + rng() * (span - 3)), px = Math.round(pipeCenter(p, py) + (rng() - 0.5) * pipeHalf(p, py) * 1.1);
        const shape = rng(), vert = rng() < 0.5;
        const cells = [[px, py], vert ? [px, py + 1] : [px + 1, py]];
        if (shape < 0.5) cells.push(vert ? [px + 1, py + 1] : [px + 1, py + 1 - (rng() < 0.5 ? 0 : 1)]); else rng();
        for (const [x, y] of cells) { const i = y * w + x; if (y < floor && x > 2 && x < w - 3 && mat[i] === KIMB) mat[i] = DIAMOND; }
      }
    }
  }
  for (const g of geodes) {
    const rmin = Math.min(g.rx, g.ry), t1 = 1 - 1.25 / rmin, t2 = 1 - 2.4 / rmin, t3 = 1 - 3.3 / rmin, lin = MAT_INDEX[g.lining];
    const x0 = Math.floor(g.cx - g.rx * 1.2), x1 = Math.ceil(g.cx + g.rx * 1.2), y0 = Math.floor(g.cy - g.ry * 1.2), y1 = Math.ceil(g.cy + g.ry * 1.2);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (x < 3 || x >= w - 3 || y < 0 || y >= floor) continue;
      const dx = (x - g.cx) / g.rx, dy = (y - g.cy) / g.ry, a = Math.atan2(dy, dx);
      const rho = Math.hypot(dx, dy) / (1 + 0.06 * Math.sin(3 * a + g.ph) + 0.04 * Math.sin(5 * a + g.ph2));
      if (rho > 1) continue;
      const i = y * w + x;
      if (prot[i] || mat[i] === BEDROCK) continue;                      // magma is carved too: hollow becomes air, shell chalcedony
      if (rho > t1) { mat[i] = CHAL; den[i] = 255; }
      else if (rho > t2) { mat[i] = lin; den[i] = 255; }
      else if (rho > t3 && hash2(seed ^ 0x3c3c, x, y) < 0.22) { mat[i] = lin; den[i] = 255; }       // crystal points growing into the hollow
      else { mat[i] = 0; den[i] = 0; }
    }
  }
  return { pipes, geodes };
}

// ---------- phase 4, chunk 5: the treasure chamber ----------
/**
 * Where the chamber of a new mine goes: { x, y } = the room's centre cell. Depth 55-85 % of the mine depth (never below depth - 6 m), a column away from the
 * edges; it avoids the pinned geodes and pipes when it can. Pure in (seed, w, depthM, features): stored in state.mine.chamber when the mine is created.
 */
export function chamberSpot(seed, w, depthM, features = null, gv = 5, zones = null) {
  if (gv >= 6) depthM = Math.min(depthM, DEEP6.chamberCapM);   // v6: 55-85 % of min(depth, 250 m), so an ancient map never points into unreachable heat
  const rng = rngFor(seed, SALT_CHAMBER, 0), hx = CHAMBER.ROOM_W / 2 + CHAMBER.WALL, hy = CHAMBER.ROOM_H / 2 + CHAMBER.WALL;
  const np = Math.max(0, Math.min(FEATURES.MAX_PIPES, (features && features.pipes) | 0)), ng = Math.max(0, Math.min(FEATURES.MAX_GEODES, (features && features.geodes) | 0));
  let pipes, geodes = [], geodesAt = null, coresAt = null;
  if (gv >= 6) {   // v6: the same pipes / geodes the generator places (zones plan, pinned counts), so the shell has no gaps
    const zl = Array.isArray(zones) ? normZones(zones) : [], plan = zl.length ? createZonePlan(seed, w, zl, zoneVer(gv)) : null, all = pipeSpecs6(seed, w, zl, zoneVer(gv));
    pipes = features ? all.slice(0, np) : all;
    coresAt = plan ? (y) => coresIn(plan, y - hy - 8, y + hy + 8) : null;   // chunk 9: the chamber keeps clear of a meteorite core and its shell (radius 6 box)
    const cache = new Map(), gc = features ? ng : 0;
    geodesAt = (y) => {   // geodes of the 100 m bands the room (plus margin) touches
      const rows = DEEP6.geode.bandM * 4, out = [];
      for (let b = Math.max(0, Math.floor((y - hy - 16 - SURFACE_ROW) / rows)); b <= Math.floor((y + hy + 16 - SURFACE_ROW) / rows); b++) {
        if (!cache.has(b)) cache.set(b, geodesOfBand(seed, w, b, plan, pipes, gc));
        out.push(...cache.get(b));
      }
      return out;
    };
  } else { pipes = pipeSpecs(seed, w, np); geodes = geodeSpecs(seed, w, ng, pipes); }
  let out = null;
  for (let tries = 0; tries < 30; tries++) {
    const frac = CHAMBER.DEPTH_FRAC[0] + rng() * (CHAMBER.DEPTH_FRAC[1] - CHAMBER.DEPTH_FRAC[0]);
    const m = Math.max(CHAMBER.FLOOR_CLEAR_M / 2, Math.min(frac * depthM, depthM - CHAMBER.FLOOR_CLEAR_M));
    const y = SURFACE_ROW + Math.round(m * 4), x = Math.floor(hx + 4 + rng() * (w - 2 * (hx + 4)));
    out = { x, y };
    const gl = geodesAt ? geodesAt(y) : geodes, k = geodesAt ? 1.2 : 1;
    const clash = gl.some((g) => Math.abs(g.cx - x) < Math.max(g.rx, g.ry) * k + hx + 2 && Math.abs(g.cy - y) < Math.max(g.rx, g.ry) * k + hy + 2)
      || (coresAt && coresAt(y).some(({ core }) => Math.abs(core.cx - x) < 7 + hx && Math.abs(core.cy - y) < 7 + hy))
      || pipes.some((p) => y + hy > p.topRow - 3 && Math.abs(pipeCenter(p, y) - x) < pipeHalf(p, y) + hx + 3);
    if (!clash) break;
  }
  return out;
}

/**
 * Build the chamber into the field: an Ancient Stone shell (WALL thick) around an empty room with a protected chest footprint (air, prot) standing on a protected
 * floor strip. Overwrites caves and ore, never bedrock. Skipped (null) when it would not fit above the floor. Returns the geometry the renderer / model use.
 */
export function placeChamber({ mat, den, prot, w, floor, chamber, solidShell = false }) {
  const hx = CHAMBER.ROOM_W / 2, hy = CHAMBER.ROOM_H / 2, W = CHAMBER.WALL;
  const x0 = chamber.x - hx - W, x1 = chamber.x + hx + W, y0 = chamber.y - hy - W, y1 = chamber.y + hy + W;       // shell rect [x0, x1) x [y0, y1)
  if (x0 < 3 || x1 > w - 3 || y0 < SURFACE_ROW + 8 || y1 > floor) return null;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    if (mat[i] === BEDROCK || prot[i]) continue;
    const room = x >= x0 + W && x < x1 - W && y >= y0 + W && y < y1 - W;
    if (room) { mat[i] = 0; den[i] = 0; }
    else if (!solidShell && (mat[i] === KIMB || mat[i] === CHAL || mat[i] === DIAMOND)) continue;   // v6 (solidShell): the spot already avoids the pipes / geodes, so the shell is always whole (zone veins of chalcedony included). Before: a pipe / geode the spot could not avoid keeps its own cells: the shell has a gap there
    else { mat[i] = ANCIENT; den[i] = 255; }
  }
  const cx0 = Math.round(chamber.x - CHAMBER.CHEST_W / 2), cy1 = chamber.y + hy;
  for (let y = cy1 - CHAMBER.CHEST_H; y <= cy1; y++) for (let x = cx0; x < cx0 + CHAMBER.CHEST_W; x++) prot[y * w + x] = 1;   // the footprint and the floor strip under it (row cy1) never change
  return { x0, x1, y0, y1, chest: { x0: cx0, x1: cx0 + CHAMBER.CHEST_W, y0: cy1 - CHAMBER.CHEST_H, y1: cy1 } };
}
