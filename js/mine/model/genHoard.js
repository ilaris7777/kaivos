// Mineraalikätkö level generator (phase 5, chunk 11b). Pure and seeded; it does NOT call generate(): the level is a flat surface strip with a start ledge, soft host rock
// (kätkökivi = clay, no value, never collected) with 2-3 open galleries and a few air pockets, and the loadout's minerals as blobs placed by rarity band (Common / Uncommon
// in the top half, Rare 25-75 % of the depth, Epic the lower half, Legendary in a nest in the bottom 20 % inside a 1-cell granite ring). No granular cells, water or magma;
// the only protected cells are the side walls and the bedrock floor. Frozen per HOARD_GEN_VERSION: the same (seed, loadout) always gives the same level.
import { heightFor, SURFACE_ROW, BEDROCK_ROWS } from './gen.js';
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { HOARD_LEVEL, HOARD_GEN_VERSION } from '../data/hoard.js';
import { hoardOf } from '../../map/data/quality.js';
import { mulberry32, hash32 } from '../../shared/rng.js';

export { HOARD_GEN_VERSION };
const T = SURFACE_ROW;
const HOST = MAT_INDEX[HOARD_LEVEL.HOST], RING = MAT_INDEX[HOARD_LEVEL.NEST_RING], BEDROCK = MAT_INDEX.bedrock;
const L = HOARD_LEVEL;

/** A stable 32-bit hash of the canonical plan (mat:portions:cells, sorted by mat). */
export function planHash(plan) {
  let hsh = 0x811c9dc5;
  const s = (plan || []).slice().sort((a, b) => a.mat - b.mat).map((p) => p.mat + ':' + p.portions + ':' + p.cells).join(',');
  for (let i = 0; i < s.length; i++) { hsh ^= s.charCodeAt(i); hsh = Math.imul(hsh, 0x01000193) >>> 0; }
  return hsh >>> 0;
}
/** Blobs of one portion: clamp(round(cells / 30), 1, 4). */
export const blobsOfPortion = (cells) => Math.max(1, Math.min(L.MAX_BLOBS_PER_PORTION, Math.round(cells / L.CELLS_PER_BLOB)));

/**
 * generateHoard({ seed, tier, plan: [{ mat, portions, cells (per portion) }] }) -> a mine field { w, h, mat, den, build, prot, surface, trees, shop: null, chest: null, biome, treasure: null,
 *   kind: 'hoard', entrance, hoard: { version, tier, cells: { [mat]: placed cells }, want: { [mat]: planned cells }, blobs: [{ mat, x, y, n, nest }], bands: { [mat]: [y0, y1] }, depthM, rockTop, floor } }.
 */
export function generateHoard({ seed = 1, tier = 1, plan = [] } = {}) {
  seed = seed >>> 0;
  const TT = hoardOf(tier), w = TT.w, h = heightFor(TT.depthM), floor = h - BEDROCK_ROWS;
  const rng = mulberry32((hash32(seed, planHash(plan) & 0xffff, planHash(plan) >>> 16) ^ 0x4b0a0001) >>> 0);
  const N = w * h, mat = new Uint8Array(N), den = new Uint8Array(N), build = new Uint8Array(N), prot = new Uint8Array(N), surface = new Int16Array(w).fill(T);
  // --- host rock, side walls and the bedrock floor (the only protected cells)
  for (let y = T; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (y >= floor || x < 2 || x >= w - 2) { mat[i] = BEDROCK; den[i] = 255; prot[i] = 1; } else { mat[i] = HOST; den[i] = 255; }
  }
  for (let y = 0; y < T; y++) for (const x of [0, 1, w - 2, w - 1]) { const i = y * w + x; mat[i] = BEDROCK; den[i] = 255; prot[i] = 1; }   // the side walls go up past the sky line (no walking off the level)
  const depth = floor - T, rows = (a, b) => [T + 2 + Math.floor((depth - 4) * a), T + 2 + Math.floor((depth - 4) * b) - 1];
  const host = (x, y) => x >= 3 && x < w - 3 && y > T + 1 && y < floor - 1 && mat[y * w + x] === HOST;
  const carve = (x, y) => { if (x >= 2 && x < w - 2 && y > T && y < floor) { const i = y * w + x; mat[i] = 0; den[i] = 0; } };

  // --- 2-3 open galleries (9 rows high, the player walks them) spread over the depth, and a few air pockets
  const nG = L.GALLERIES[0] + Math.floor(rng() * (L.GALLERIES[1] - L.GALLERIES[0] + 1)), galleries = [];
  for (let g = 0; g < nG; g++) {
    const f = (g + 0.5 + (rng() - 0.5) * 0.5) / nG, yb = Math.min(floor - 3, Math.max(T + L.GALLERY_H + 4, T + 2 + Math.round((depth - 6) * f)));
    const len = Math.round(w * (0.35 + rng() * 0.3)), x0 = 4 + Math.floor(rng() * Math.max(1, w - 8 - len));
    for (let x = x0; x < x0 + len; x++) {
      const hgt = L.GALLERY_H - (x - x0 < 3 || x0 + len - x <= 3 ? 2 : 0);   // rounded ends
      for (let y = yb - hgt + 1; y <= yb; y++) carve(x, y);
    }
    galleries.push({ x0, x1: x0 + len, y0: yb - L.GALLERY_H + 1, y1: yb });
  }
  const nP = L.POCKETS[0] + Math.floor(rng() * (L.POCKETS[1] - L.POCKETS[0] + 1));
  for (let p = 0; p < nP; p++) {
    const cx = 6 + Math.floor(rng() * (w - 12)), cy = T + 8 + Math.floor(rng() * (depth - 14)), rx = 3 + rng() * 3, ry = 2 + rng() * 2;
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) carve(x, y);
  }

  // --- the minerals: each portion becomes clamp(round(cells / 30), 1, 4) blobs grown cell by cell through host rock; a blob that gets stuck hands its rest to the next one,
  // so every mineral gets exactly its planned cells (while host rock is left in its band). Legendary blobs are nests: a 1-cell granite ring round them.
  const placed = {}, want = {}, blobs = [], bands = {};
  const order = (plan || []).slice().sort((a, b) => MATERIALS[b.mat].price * MATERIALS[b.mat].yield - MATERIALS[a.mat].price * MATERIALS[a.mat].yield || a.mat - b.mat);   // the deepest (rarest) first: nests get their room
  for (const p of order) {
    const mi = p.mat, d = MATERIALS[mi], nest = d.rarity === 'Legendary', [y0, y1] = rows(...(L.BAND[d.rarity] || L.BAND.Rare));
    bands[mi] = [y0, y1];
    const sizes = [];
    for (let k = 0; k < p.portions; k++) { const nb = blobsOfPortion(p.cells); for (let b = 0; b < nb; b++) sizes.push(Math.floor(p.cells / nb) + (b < p.cells % nb ? 1 : 0)); }
    want[mi] = p.cells * p.portions; placed[mi] = 0;
    let carry = 0;
    for (let b = 0, tries = 0; (b < sizes.length || carry > 0) && tries < sizes.length + 40; tries++) {
      const size = (b < sizes.length ? sizes[b++] : 0) + carry;
      carry = 0;
      let px = 0, py = 0, ok = false;
      for (let t = 0; t < 60 && !ok; t++) { px = 4 + Math.floor(rng() * (w - 8)); py = y0 + Math.floor(rng() * Math.max(1, y1 - y0 + 1)); ok = host(px, py) && (!nest || ringFree(px, py)); }
      if (!ok) { carry = size; continue; }
      const cells = [], seen = new Set([py * w + px]), front = [py * w + px];
      while (front.length && cells.length < size) {
        const k = Math.floor(rng() * front.length), i = front[k];
        front[k] = front[front.length - 1]; front.pop();
        const x = i % w, y = (i / w) | 0;
        if (!host(x, y) || y < y0 - 6 || y > y1 + 6) continue;          // stay near the band (a blob may bulge a little past it)
        mat[i] = mi; den[i] = 255; cells.push(i);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (y + dy) * w + x + dx; if (!seen.has(j)) { seen.add(j); front.push(j); } }
      }
      placed[mi] += cells.length; carry = size - cells.length;
      if (nest) for (const i of cells) {                                    // the nest's ring: host cells around the blob become granite
        const x = i % w, y = (i / w) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = (y + dy) * w + x + dx; if (mat[j] === HOST) { mat[j] = RING; den[j] = 255; } }
      }
      if (cells.length) blobs.push({ mat: mi, x: px, y: py, n: cells.length, nest });
    }
  }
  function ringFree(x, y) { for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (!host(x + dx, y + dy)) return false; return true; }

  const hoard = { version: HOARD_GEN_VERSION, tier, cells: placed, want, blobs, bands, galleries, depthM: TT.depthM, rockTop: T, floor };
  return { w, h, mat, den, build, prot, surface, trees: [], shop: null, chest: null, biome: 'home', treasure: null, kind: 'hoard', entrance: { x: 8, y: T }, hoard };
}
