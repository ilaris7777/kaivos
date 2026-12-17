// Abandoned mine generator (phase 4, chunk 6). Pure and seeded; runs on top of generate() (the rock follows the hex's biome) and carves a mined-out level into it:
// a flat surface with an entrance, 2-3 shafts (bores) with worn ladders, 3-5 drifts at fixed levels, collapsed gravel plugs, remnant ore pockets and a small Ancient
// Stone vault with a protected treasure chest at the bottom. Frozen per LEVEL_GEN_VERSION: the same (seed, biome) always gives the same level, and generate()'s own
// output (genVersion 5, pinned here) is never touched, so no home mine changes. No shop, storage chest, museum, beacons or elevator exist in the result.
import { generate, heightFor, SURFACE_ROW, BEDROCK_ROWS } from './gen.js';
import { placeChamber } from './features.js';
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { CHAMBER } from '../data/features.js';
import { LEVEL, LEVEL_GEN_VERSION } from '../data/level.js';
import { mulberry32 } from '../../shared/rng.js';

export { LEVEL_GEN_VERSION };
const T = SURFACE_ROW;
const GRAVEL = MAT_INDEX.gravel, CLAY = MAT_INDEX.clay, GRANITE = MAT_INDEX.granite, BEDROCK = MAT_INDEX.bedrock;
const GRANULAR = new Uint8Array(MATERIALS.map((m) => (m.granular ? 1 : 0)));
const B_LADDER = 1, B_PLATFORM = 2;
const DECO_POST = 1, DECO_BEAM = 2, DECO_STUB = 3;
export const DECO = { POST: DECO_POST, BEAM: DECO_BEAM, STUB: DECO_STUB };

/** Move granular cells exactly like sandStep (straight down, else diagonally past a free side cell; ladders, platforms and protected cells are obstacles) until nothing moves. */
export function settle(mat, den, build, prot, w, h) {
  for (let pass = 0; pass < 4000; pass++) {
    let moved = 0;
    for (let y = h - 2; y >= 0; y--) for (let x = 0; x < w; x++) {
      const i = y * w + x, m = mat[i];
      if (!m || !GRANULAR[m] || prot[i]) continue;
      let j = i + w;
      if (mat[j] || build[j] || prot[j]) {
        if (x + 1 > 1 && x + 1 < w - 2 && !mat[j + 1] && !mat[i + 1] && !build[j + 1] && !prot[j + 1]) j += 1;
        else if (x - 1 > 1 && x - 1 < w - 2 && !mat[j - 1] && !mat[i - 1] && !build[j - 1] && !prot[j - 1]) j -= 1;
        else continue;
      }
      mat[j] = m; den[j] = den[i]; mat[i] = 0; den[i] = 0; moved++;
    }
    if (!moved) return;
  }
}

/**
 * generateAbandoned({ seed, biome }) -> the generate() field plus { level, vault, entrance, deco }.
 *   level    layout facts (depth, drifts, shafts, plugs, pockets) for tests and the debug tools
 *   vault    { chest: {x0,x1,y0,y1}, room: {x0,x1,y0,y1}, ladderX, doorX0, doorX1 } (the chest footprint is protected ground)
 *   entrance { x, y } where the player spawns (feet) and where "Takaisin kartalle" works
 *   deco     Uint8Array w*h: render-only timber supports (DECO.*) on air cells; never read by the simulation
 */
export function generateAbandoned({ seed = 1, biome = 'home' } = {}) {
  seed = seed >>> 0;
  const w = LEVEL.W, rng = mulberry32((seed ^ 0xab4d0001) >>> 0);
  const DH = LEVEL.DRIFT_H, SW = LEVEL.SHAFT_W, half = SW >> 1;
  const D = LEVEL.DEPTH_M[0] + Math.floor(rng() * (LEVEL.DEPTH_M[1] - LEVEL.DEPTH_M[0] + 1));
  const h = heightFor(D), floor = h - BEDROCK_ROWS;
  const f = generate({ seed, w, h, boosts: {}, unlocked: [], genVersion: 5, biome });
  const { mat, den, build } = f, prot = new Uint8Array(w * h), surface = new Int16Array(w).fill(T), deco = new Uint8Array(w * h);
  const inside = (x, y) => x >= 3 && x < w - 3 && y >= 0 && y < floor;
  const air = (x, y) => { if (!inside(x, y)) return; const i = y * w + x; mat[i] = 0; den[i] = 0; build[i] = 0; };

  // --- clean the base: flat ground, no caves, no loose layers (the old workings are packed and settled), no shop ground
  for (let x = 0; x < w; x++) {
    const s = f.surface[x];
    if (s < T) for (let y = s; y < T; y++) { mat[y * w + x] = 0; den[y * w + x] = 0; }
    else if (s > T) { const top = mat[s * w + x]; for (let y = T; y < s; y++) { mat[y * w + x] = top; den[y * w + x] = 255; } }
  }
  const rockLike = (m) => { const d = MATERIALS[m]; return m && d && (d.cls === 'stone' || d.cls === 'soil') && !d.granular; };
  for (let y = T + 1; y < floor; y++) for (let x = 2; x < w - 2; x++) {          // caves of the base generator: refilled from the nearest plain rock above / below
    const i = y * w + x; if (mat[i]) continue;
    let m = 0;
    for (let k = 1; k <= 40 && !m; k++) {
      if (y - k > T && rockLike(mat[(y - k) * w + x])) m = mat[(y - k) * w + x];
      else if (y + k < floor && rockLike(mat[(y + k) * w + x])) m = mat[(y + k) * w + x];
    }
    mat[i] = m || GRANITE; den[i] = 255;
  }
  for (let i = 0; i < mat.length; i++) if (GRANULAR[mat[i]]) mat[i] = CLAY;           // sand / gravel / ash / red sand layers: packed clay (only the plugs are loose)
  build.fill(0);

  // --- the vault comes first: it fixes where the last drift must reach
  const cx = 16 + Math.floor(rng() * (w - 32)), chamber = { x: cx, y: floor - 8 };
  const doorX0 = cx - 7, doorX1 = cx - 4, ladderV = cx - 5;                           // door columns doorX0..doorX1 (4 wide), ladder in the second column
  const vaultTop = chamber.y - CHAMBER.ROOM_H / 2 - CHAMBER.WALL;                      // first row of the shell roof

  // --- drifts: floor rows by depth, evenly spread from FIRST_DRIFT_M to depth - 6.5 m
  const n = LEVEL.DRIFTS[0] + Math.floor(rng() * (LEVEL.DRIFTS[1] - LEVEL.DRIFTS[0] + 1));
  const dmax = D - LEVEL.VAULT_CLEAR_M - 0.5, yF = [];
  for (let j = 0; j < n; j++) {
    const jit = j > 0 && j < n - 1 ? (rng() - 0.5) * 0.8 : 0, dj = LEVEL.FIRST_DRIFT_M + (dmax - LEVEL.FIRST_DRIFT_M) * j / (n - 1) + jit;
    yF.push(T + Math.round(dj * 4));
  }
  // --- bores: 2-3 vertical shafts chained surface -> drift ... -> last drift (a bore ends where the next one starts)
  const m = n >= 4 && rng() < 0.6 ? 3 : 2, bnd = [];
  { const pool = []; for (let j = 0; j <= n - 2; j++) pool.push(j); for (let k = 0; k < m - 1; k++) bnd.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]); bnd.sort((a, b) => a - b); bnd.push(n - 1); }
  const bores = [];
  let bx = 24 + Math.floor(rng() * (w - 48));
  for (let i = 0; i < m; i++) {
    if (i > 0) { let dx = 40 + Math.floor(rng() * 50); if (rng() < 0.5) dx = -dx; if (bx + dx < 16 || bx + dx > w - 17) dx = -dx; bx = Math.max(16, Math.min(w - 17, bx + dx)); }
    const a = i === 0 ? -1 : bnd[i - 1], b = bnd[i];
    bores.push({ x: bx, a, b, y0: a < 0 ? T : yF[a], y1: yF[b], ladderTop: (a < 0 ? T : yF[a]) - 5 });
  }
  // --- drift extents: they reach every bore that touches them (and the vault shaft on the last level), then a random run-out
  const drifts = [];
  for (let j = 0; j < n; j++) {
    const xs = bores.filter((b) => b.a <= j && j <= b.b).map((b) => b.x);
    if (j === n - 1) xs.push(ladderV);
    let x0 = Math.min(...xs) - 8 - Math.floor(rng() * 28), x1 = Math.max(...xs) + 8 + Math.floor(rng() * 28);
    x0 = Math.max(6, x0); x1 = Math.min(w - 7, x1);
    drifts.push({ y: yF[j], x0, x1, points: [...new Set(xs)].sort((p, q) => p - q) });
  }
  for (const d of drifts) for (let y = d.y - DH; y < d.y; y++) for (let x = d.x0; x <= d.x1; x++) air(x, y);
  for (const b of bores) for (let y = b.y0; y < b.y1; y++) for (let x = b.x - half; x <= b.x + half; x++) air(x, y);

  // --- remnant ore pockets: a few anchored under drift floors (so the first drift shows ore), the rest anywhere in solid rock
  const pockets = [], nP = LEVEL.POCKETS[0] + Math.floor(rng() * (LEVEL.POCKETS[1] - LEVEL.POCKETS[0] + 1));
  for (let k = 0; k < nP; k++) {
    const id = LEVEL.ORE_WEIGHTS[Math.floor(rng() * LEVEL.ORE_WEIGHTS.length)], mi = MAT_INDEX[id], r0 = 2 + rng() * 1.6, sq = 0.7 + rng() * 0.6;
    let px, py;
    if (k < 3) { const d = drifts[Math.floor(rng() * n)]; px = d.x0 + 4 + rng() * (d.x1 - d.x0 - 8); py = d.y + 2 + r0 * 0.6 + rng() * 2; }
    else { px = 10 + rng() * (w - 20); py = T + 14 + rng() * (floor - T - 44); }
    const rx = r0 * sq, ry = r0 / sq; let cells = 0;
    for (let y = Math.floor(py - ry); y <= Math.ceil(py + ry); y++) for (let x = Math.floor(px - rx); x <= Math.ceil(px + rx); x++) {
      const q = ((x - px) / rx) ** 2 + ((y - py) / ry) ** 2, pass = rng() < 0.92 - q * 0.3;
      if (q > 1 || !pass || !inside(x, y) || y <= T + 2) continue;
      const i = y * w + x, cur = MATERIALS[mat[i]];
      if (mat[i] && cur && (cur.cls === 'stone' || cur.cls === 'soil') && x > 2 && x < w - 3) { mat[i] = mi; cells++; }
    }
    pockets.push({ id, x: Math.round(px), y: Math.round(py), cells });
  }

  // --- the vault: reuse the treasure chamber builder (Ancient Stone shell, empty room, protected chest on a protected floor strip), then open its roof with a door and dig the shaft to it
  const tr = placeChamber({ mat, den, prot, w, floor, chamber });
  const vaultShaft = { x0: doorX0, x1: doorX1, ladderX: ladderV, y0: yF[n - 1], y1: vaultTop + CHAMBER.WALL };   // air rows [y0, y1): drift floor down to the shell's last roof row
  for (let y = vaultShaft.y0; y < vaultShaft.y1; y++) for (let x = doorX0; x <= doorX1; x++) air(x, y);
  const roomFloorRow = chamber.y + CHAMBER.ROOM_H / 2 - 1;                             // last air row of the room

  // --- worn ladders (build layer 1): every bore from above its start to the last air row, the vault shaft down to the room floor
  const ladders = [];
  const ladder = (x, ya, yb) => { for (let y = ya; y <= yb; y++) if (y >= 0 && y < h) build[y * w + x] = B_LADDER; ladders.push({ x, y0: ya, y1: yb }); };
  for (const b of bores) ladder(b.x, b.ladderTop, b.y1 - 1);
  ladder(ladderV, yF[n - 1] - 5, roomFloorRow);

  // --- collapsed gravel plugs. Shaft plug: gravel filling the whole shaft cross-section over a rotten platform (so it stays until someone digs the platform out from under it);
  // the ladder cells stay under the gravel and reappear when it is dug. Drift plug: a block of gravel dropped on the floor, settled into a mound that fills the tunnel.
  const plugs = [];
  const shaftPlug = (kind, x0, x1, lx, segTop, segBot) => {
    const L = segBot - segTop;
    plugs.push({ kind, x0, x1, y0: 0, y1: 0, segTop, segBot, plugged: false });
    const rec = plugs[plugs.length - 1];
    if (L < 10 || rng() >= LEVEL.PLUG_CHANCE) return;
    const len = 5 + Math.floor(rng() * 3), top = segTop + 1 + Math.floor(rng() * (L - len - 3)), pf = top + len;
    for (let y = top; y < pf; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; mat[i] = GRAVEL; den[i] = 255; }
    for (let x = x0; x <= x1; x++) build[pf * w + x] = B_PLATFORM;
    rec.plugged = true; rec.y0 = top; rec.y1 = pf + 1; rec.platformRow = pf;
  };
  for (const b of bores) {
    let segTop = b.y0;
    for (let j = b.a + 1; j <= b.b; j++) { shaftPlug('shaft', b.x - half, b.x + half, b.x, segTop, yF[j] - DH); segTop = yF[j]; }
  }
  shaftPlug('vault', doorX0, doorX1, ladderV, yF[n - 1], vaultTop);
  for (const d of drifts) {
    const pts = [d.x0, ...d.points, d.x1].sort((p, q) => p - q);
    for (let k = 0; k + 1 < pts.length; k++) {
      const p = pts[k], q = pts[k + 1];
      if (q - p < 30) continue;
      const rec = { kind: 'drift', x0: 0, x1: 0, y0: 0, y1: 0, plugged: false };
      plugs.push(rec);
      if (rng() >= LEVEL.PLUG_CHANCE) continue;
      const c = p + 14 + Math.floor(rng() * (q - p - 27)), pw = 6 + Math.floor(rng() * 4), a = c - (pw >> 1);
      for (let y = d.y - DH + 1; y < d.y; y++) for (let x = a; x < a + pw; x++) { const i = y * w + x; if (!mat[i]) { mat[i] = GRAVEL; den[i] = 255; } }
      rec.plugged = true; rec.x0 = a; rec.x1 = a + pw - 1; rec.y0 = d.y - DH + 1; rec.y1 = d.y;
    }
  }
  settle(mat, den, build, prot, w, h);                                               // the first sand tick must be quiet

  // --- render-only timber supports: a post + cap beam about every 14-20 cells of drift (a quarter of them rotted away), a stub where only the beam is left
  for (const d of drifts) {
    for (let x = d.x0 + 6; x < d.x1 - 4;) {
      x += 14 + Math.floor(rng() * 7);
      if (x >= d.x1 - 4) break;
      if (d.points.some((p) => Math.abs(p - x) <= half + 2) || (d.y === yF[n - 1] && x >= doorX0 - 3 && x <= doorX1 + 3)) continue;
      const rot = rng();
      for (let xx = x - 2; xx <= x + 2; xx++) { const i = (d.y - DH) * w + xx; if (!mat[i] && !build[i]) deco[i] = DECO_BEAM; }
      if (rot < 0.75) for (let y = d.y - DH + 1; y < d.y; y++) { const i = y * w + x; if (!mat[i] && !build[i]) deco[i] = DECO_POST; }
      else for (let y = d.y - DH + 1; y < d.y - DH + 4; y++) { const i = y * w + x; if (!mat[i] && !build[i]) deco[i] = DECO_STUB; }
    }
  }

  // --- the entrance: a spot on the flat ground beside the first bore, on the side with more room
  const b0 = bores[0], ex = b0.x - 10 >= 12 ? b0.x - 10 : b0.x + 10;
  const level = { version: LEVEL_GEN_VERSION, depthM: D, drifts, shafts: bores, vaultShaft, plugs, pockets, ladders, headframe: { x: b0.x } };
  const vault = { chest: tr ? tr.chest : null, room: tr ? { x0: chamber.x - CHAMBER.ROOM_W / 2, x1: chamber.x + CHAMBER.ROOM_W / 2, y0: chamber.y - CHAMBER.ROOM_H / 2, y1: chamber.y + CHAMBER.ROOM_H / 2 } : null, ladderX: ladderV, doorX0, doorX1, chamber };
  return { w, h, mat, den, build, prot, surface, trees: [], shop: null, chest: null, biome: f.biome, treasure: null, level, vault, entrance: { x: ex, y: T }, deco };
}
