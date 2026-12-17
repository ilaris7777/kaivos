// Event level generator (phase 5, chunk 11). Pure and seeded; runs on top of generate() (generator v5, pinned here, so no home mine changes) like the abandoned mine:
// a flat surface with a small event shop, the base rock of the event's host biome (glacier melt paints a snow cap and glacier ice over it), the theme minerals as
// extra blobs (rarer = deeper) and one prize chest in a small granite-walled room near the floor. Frozen per EVENT_GEN_VERSION: the same (seed, theme, tier, scale) always
// gives the same level. No storage chest, museum, beacons, elevator or trees exist in the result.
import { generate, heightFor, SURFACE_ROW, BEDROCK_ROWS, SHOP_W } from './gen.js';
import { settle } from './genAbandoned.js';
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { CHAMBER } from '../data/features.js';
import { EVENT_LEVEL, EVENT_GEN_VERSION } from '../data/eventLevel.js';
import { EVENT_KINDS, eventScale } from '../../map/data/events.js';
import { mulberry32, noise2 } from '../../shared/rng.js';

export { EVENT_GEN_VERSION };
const T = SURFACE_ROW;
const GRANITE = MAT_INDEX.granite, BEDROCK = MAT_INDEX.bedrock;

export { eventScale };   // map/data/events.js (EVENT.RAMP, 0.42 balance)
const cleanScale = (x) => (Number.isFinite(x) && x > 0 ? Math.min(1, x) : 1);
/** The planned cells of each theme mineral for a theme, tier and scale: { [matIndex]: cells } (value x scale x share / (price x yield), at least 1). */
export function themeCells(theme, tier, scale = 1) {
  const K = EVENT_KINDS[theme] || EVENT_KINDS.goldRush, V = (EVENT_LEVEL.VALUE[Math.max(0, Math.min(EVENT_LEVEL.VALUE.length - 1, tier | 0))] || 0) * cleanScale(scale), out = {};
  for (const m of K.mats) { const i = MAT_INDEX[m.id], d = MATERIALS[i]; out[i] = Math.max(1, Math.round(V * m.share / (d.price * d.yield))); }
  return out;
}

/**
 * generateEvent({ seed, theme, tier, scale = 1 }) -> the generate() field plus { kind: 'event', event, vault, entrance }.
 *   event    { version, theme, tier, cells: { [mat]: placed cells }, blobs: [{ mat, x, y, n }] } for tests and the debug tools
 *   vault    { chest: {x0,x1,y0,y1}, room: {x0,x1,y0,y1}, tier } the prize chest (its footprint and the floor strip under it are protected)
 *   entrance { x, y } where the player lands (beside the shop)
 */
export function generateEvent({ seed = 1, theme = 'goldRush', tier, scale = 1 } = {}) {
  seed = seed >>> 0; scale = cleanScale(scale);
  const K = EVENT_KINDS[theme] || EVENT_KINDS.goldRush;
  tier = Number.isFinite(tier) && tier > 0 ? Math.floor(tier) : K.tier;
  const w = EVENT_LEVEL.W, h = heightFor(EVENT_LEVEL.DEPTH_M), floor = h - BEDROCK_ROWS;
  const rng = mulberry32((seed ^ 0xe7e70001) >>> 0);
  const f = generate({ seed, w, h, boosts: {}, unlocked: [], genVersion: 5, biome: K.host });
  const { mat, den, build } = f, prot = new Uint8Array(w * h), surface = new Int16Array(w).fill(T);
  build.fill(0);

  // --- flat ground (the shop stands level; caves of the base generator stay: they are the fun part of a small level)
  for (let x = 0; x < w; x++) {
    const s = f.surface[x];
    if (s < T) for (let y = s; y < T; y++) { mat[y * w + x] = 0; den[y * w + x] = 0; }
    else if (s > T) { const top = mat[s * w + x] || MAT_INDEX.soil; for (let y = T; y < s; y++) { mat[y * w + x] = top; den[y * w + x] = 255; } }
  }
  const rockLike = (m) => { const d = MATERIALS[m]; return !!m && !!d && (d.cls === 'stone' || d.cls === 'soil') && m !== BEDROCK && !d.struct; };

  // --- glacier melt: a snow cap and glacier ice over the host rock (caves stay open)
  if (K.layer === 'glacier') {
    const SNOW = MAT_INDEX.snow, ICE = MAT_INDEX.glacierIce, snowRows = Math.round(EVENT_LEVEL.SNOW_M * 4);
    for (let x = 2; x < w - 2; x++) {
      const iceM = EVENT_LEVEL.ICE_M[0] + noise2(seed + 31, x, 0, 18) * (EVENT_LEVEL.ICE_M[1] - EVENT_LEVEL.ICE_M[0]), iceRows = Math.round(iceM * 4);
      for (let y = T; y < Math.min(floor, T + iceRows); y++) {
        const i = y * w + x;
        if (!mat[i] || !rockLike(mat[i])) continue;
        mat[i] = y < T + snowRows ? SNOW : ICE; den[i] = 255;
      }
    }
  }

  // --- the event shop on the surface, protected ground under it; the player lands beside it
  const shop = { x0: (w >> 1) - (SHOP_W >> 1), x1: (w >> 1) - (SHOP_W >> 1) + SHOP_W, y: T };
  for (let x = shop.x0 - 2; x < shop.x1 + 2; x++) for (let y = T; y < T + EVENT_LEVEL.SHOP_GROUND_ROWS; y++) {
    const i = y * w + x;
    if (!mat[i] || MATERIALS[mat[i]].granular) { mat[i] = MAT_INDEX.soil; den[i] = 255; }
    prot[i] = 1;
  }
  const entrance = { x: shop.x1 + EVENT_LEVEL.ENTRANCE_DX, y: T };

  // --- the prize room: an air room (the chamber size) in a 2-cell granite shell near the floor, the chest on a protected strip
  const hx = CHAMBER.ROOM_W / 2, hy = CHAMBER.ROOM_H / 2, WALL = CHAMBER.WALL;
  const cx = 16 + Math.floor(rng() * (w - 32)), cy = floor - 8;
  for (let y = cy - hy - WALL; y < cy + hy + WALL; y++) for (let x = cx - hx - WALL; x < cx + hx + WALL; x++) {
    const i = y * w + x, room = x >= cx - hx && x < cx + hx && y >= cy - hy && y < cy + hy;
    if (mat[i] === BEDROCK) continue;
    if (room) { mat[i] = 0; den[i] = 0; } else { mat[i] = GRANITE; den[i] = 255; }
  }
  const chx0 = Math.round(cx - CHAMBER.CHEST_W / 2), chy1 = cy + hy;
  for (let y = chy1 - CHAMBER.CHEST_H; y <= chy1; y++) for (let x = chx0; x < chx0 + CHAMBER.CHEST_W; x++) prot[y * w + x] = 1;
  const vault = { chest: { x0: chx0, x1: chx0 + CHAMBER.CHEST_W, y0: chy1 - CHAMBER.CHEST_H, y1: chy1 }, room: { x0: cx - hx, x1: cx + hx, y0: cy - hy, y1: cy + hy }, tier };
  const shell = { x0: cx - hx - WALL, x1: cx + hx + WALL, y0: cy - hy - WALL, y1: cy + hy + WALL };
  const inShell = (x, y) => x >= shell.x0 - 1 && x <= shell.x1 && y >= shell.y0 - 1 && y <= shell.y1;

  // --- theme blobs: each mineral's planned cells in blobs of about BLOB_CELLS, grown cell by cell through host rock (rarer minerals sit deeper).
  // Crystal cave: a blob centre prefers a spot next to cave air (crystals line the caves).
  const plan = themeCells(theme, tier, scale), placed = {}, blobs = [];
  const host = (x, y) => { if (x < 3 || x >= w - 3 || y <= T + 1 || y >= floor || inShell(x, y)) return false; const i = y * w + x; return !prot[i] && rockLike(mat[i]); };
  const nearAir = (x, y) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const yy = y + dy, xx = x + dx; if (yy > T && yy < floor && xx > 2 && xx < w - 3 && !mat[yy * w + xx]) return true; } return false; };
  for (const m of K.mats) {
    const mi = MAT_INDEX[m.id], want = plan[mi], band = EVENT_LEVEL.BAND[MATERIALS[mi].rarity] || EVENT_LEVEL.BAND.Rare;
    const nB = Math.max(1, Math.min(EVENT_LEVEL.MAX_BLOBS, Math.ceil(want / EVENT_LEVEL.BLOB_CELLS)));
    const y0 = T + 2 + Math.floor((floor - T - 4) * band[0]), y1 = T + 2 + Math.floor((floor - T - 4) * band[1]) - 1;
    let left = want;
    placed[mi] = 0;
    for (let b = 0; b < nB && left > 0; b++) {
      const size = Math.ceil(left / (nB - b));
      let px = 0, py = 0, ok = false;
      for (let tries = 0; tries < 40 && !ok; tries++) {
        px = 4 + Math.floor(rng() * (w - 8)); py = y0 + Math.floor(rng() * Math.max(1, y1 - y0 + 1));
        ok = host(px, py) && (theme !== 'crystalCave' || tries >= 30 || nearAir(px, py));
      }
      if (!ok) continue;
      // grow: a frontier of host cells around the blob, picked at random (compact, irregular blobs)
      const seen = new Set([py * w + px]), front = [py * w + px];
      let n = 0;
      while (front.length && n < size) {
        const k = Math.floor(rng() * front.length), i = front[k];
        front[k] = front[front.length - 1]; front.pop();
        const x = i % w, y = (i / w) | 0;
        if (!host(x, y)) continue;
        mat[i] = mi; den[i] = 255; n++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (y + dy) * w + x + dx; if (!seen.has(j)) { seen.add(j); front.push(j); } }
      }
      placed[mi] += n; left -= n;
      blobs.push({ mat: mi, x: px, y: py, n });
    }
  }
  settle(mat, den, build, prot, w, h);                       // the first sand tick must be quiet (snow, gravel and sand of the host rock)

  const event = { version: EVENT_GEN_VERSION, theme: K.id, tier, scale, cells: placed, plan, blobs, depthM: EVENT_LEVEL.DEPTH_M };
  return { w, h, mat, den, build, prot, surface, trees: [], shop, chest: null, biome: f.biome, treasure: null, kind: 'event', event, vault, entrance };
}
