// Zoned mines (generator v6, dev flag for now): a mine is mostly home rock, and the claimed biomes appear as ZONES: noisy blobs 80-200 cells wide and 10-30 m
// tall that start 3 m or deeper. Pure and seeded, no DOM.
//  - planZones(seed, w, zones, band): the blobs whose centre lies in one 50 m band (200 rows). Own rng per band, depending ONLY on (seed, w, zones, band), so a deeper
//    mine keeps every upper zone exactly. A blob never reaches further than ~70 rows (17.25 m) from its centre, so a row only needs the blobs of the bands around it.
//  - createZonePlan(seed, w, zones) caches the bands; zoneAt(plan, x, y) / zoneMap(plan, y0, y1) answer per cell / per row range with the same function.
//  - The edge is blended: the blob outline is bent by noise and the last `blend` (2-4) cells dither between zone and home.
//  - A kind is picked by its depth affinity (data/biomes.js `zoneDepth`) at the blob's centre. Everything keyed per kind uses the kind's id (never its index in
//    BIOME_IDS), so adding a kind to the data changes nothing for a mine whose pinned list lacks it.
import { mulberry32, noise2, hash32 } from '../../shared/rng.js';
import { BIOMES, sanitizeZones, deepKindOf, DEEP_BLEND_M, DEEP_FROM_M } from '../data/biomes.js';

export const SURFACE_ROW = 24;                       // = gen.js SURFACE_ROW (kept local so this module has no imports from the generators)
export const BAND_ROWS = 200;                        // 50 m
export const ZONE_REACH_M = 18;                      // a blob reaches at most ~17.25 m (70 rows + 9 edge) from its centre: bands a zone-relative vein pass must replay
export const ZONE_MIN_M = 3;                         // no zone cell above 3 m (the surface line varies by up to 3 cells, so the limit is a fixed row)
export const ZONE_TOP_ROW = SURFACE_ROW + 3 + ZONE_MIN_M * 4;
const GRID = 8;                                      // coverage bookkeeping grid (cells)
const EDGE_NOISE = 0.34;                             // outline bend (fraction of the radius), low-frequency part

/** Share of the area (below 3 m) the zones cover: 22 % with one enabled biome, +4 points per extra biome, at most 35 %. 0 without any. */
export const coverageFor = (n) => (n <= 0 ? 0 : Math.min(0.35, 0.22 + 0.04 * (n - 1)));

/** The pinned zone list as the planner uses it (real kinds, canonical order). */
export const normZones = sanitizeZones;

export const strHash = (s) => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };
const hash01 = (seed, x, y) => hash32(seed, x, y) / 4294967296;

/** Depth affinity of a zone kind at a centre depth (m): 0 outside its range, `w0` at the top of it, climbing to 1 over `rise` metres (volcanic: more common deeper). */
export function zoneWeight(kind, m) {
  const zd = BIOMES[kind] && BIOMES[kind].zoneDepth;
  if (!zd || m < zd.from || m > zd.to) return 0;
  return zd.rise ? zd.w0 + (1 - zd.w0) * Math.min(1, (m - zd.from) / zd.rise) : zd.w0;
}

const bandOfRow = (y) => Math.max(0, Math.floor((y - SURFACE_ROW) / BAND_ROWS));

/**
 * The zone blobs of one 50 m band: [{ kind, cx, cy, rx, ry, blend, sn }] (cells; sn = the blob's noise seed). Pure in (seed, w, zones, band).
 */
export function planZones(seed, w, zones, band, ver = 6) {
  const list = normZones(zones);
  if (!list.length || band < 0) return [];
  seed >>>= 0;
  if (ver >= 7) return planZones7(seed, w, list, band);
  const rng = mulberry32((seed ^ Math.imul(w + 1, 0x9E3779B1) ^ Math.imul(strHash(list.join(',')) | 1, 0x85EBCA6B) ^ Math.imul(band + 1, 0xC2B2AE35)) >>> 0);
  const top = SURFACE_ROW + band * BAND_ROWS, bot = top + BAND_ROWS, lo = Math.max(top, ZONE_TOP_ROW + 6);
  if (bot - lo < 40) return [];
  const gx = Math.ceil(w / GRID), gy = Math.ceil(BAND_ROWS / GRID), occ = new Uint8Array(gx * gy);
  const target = coverageFor(list.length) * 0.88 * (w - 4) * (bot - lo);
  const blobs = []; let covered = 0;
  // one attempt: `force` = a kind that must be placed (its centre drawn inside its own depth range), else the kind is drawn by affinity; `budget` caps the blob area
  const place = (force, budget) => {
    let rx = 40 + rng() * 60, ry = (10 + rng() * 20) * 2;                          // 80-200 cells wide, 10-30 m tall
    const area = Math.PI * rx * ry;
    if (area > budget * 1.3) { const k = Math.sqrt(budget * 1.2 / area); rx = Math.max(40, rx * k); ry = Math.max(20, ry * k); }
    let m0 = 0, m1 = (bot - SURFACE_ROW) / 4;
    if (force) { const zd = BIOMES[force].zoneDepth; m0 = Math.max(m0, zd.from); m1 = Math.min(m1, zd.to); }
    const cyMin = Math.max(lo + ry, SURFACE_ROW + m0 * 4), cyMax = Math.min(bot - 1, SURFACE_ROW + m1 * 4);
    const cy = cyMin < cyMax ? cyMin + rng() * (cyMax - cyMin) : -1;
    const cxMin = rx * 0.55, cxMax = w - rx * 0.55, cx = cxMax > cxMin ? cxMin + rng() * (cxMax - cxMin) : w / 2;
    const blend = 2 + rng() * 2, sn = (rng() * 4294967296) >>> 0, pick = rng();
    if (cy < 0) return false;
    let kind = force;
    if (!kind) {
      const m = (cy - SURFACE_ROW) / 4; let tot = 0; const wt = list.map((k) => (tot += zoneWeight(k, m)));
      if (tot <= 0) return false;
      kind = list[wt.findIndex((v) => pick * tot < v)] || list[list.length - 1];
    }
    // coverage on the coarse grid: reject a blob that mostly lies on top of earlier ones
    let own = 0, add = 0; const hit = [];
    for (let j = Math.max(0, Math.floor((cy - ry - top) / GRID)); j <= Math.min(gy - 1, Math.floor((cy + ry - top) / GRID)); j++) for (let i = Math.max(0, Math.floor((cx - rx) / GRID)); i <= Math.min(gx - 1, Math.floor((cx + rx) / GRID)); i++) {
      const u = ((i + 0.5) * GRID - cx) / rx, v = (top + (j + 0.5) * GRID - cy) / ry;
      if (u * u + v * v >= 0.92 || top + (j + 0.5) * GRID < lo) continue;
      own++; if (!occ[j * gx + i]) { add++; hit.push(j * gx + i); }
    }
    if (!own || add < own * 0.6) return false;
    for (const k of hit) occ[k] = 1;
    covered += add * GRID * GRID;
    blobs.push({ kind, cx, cy, rx, ry, blend, sn });
    return true;
  };
  // every listed kind gets one zone in the first band of its depth range (so a claimed biome shows up even when others compete for the same depths)
  const firstBand = (k) => bandOfRow(SURFACE_ROW + BIOMES[k].zoneDepth.from * 4), mine = list.filter((k) => firstBand(k) === band);
  for (const k of mine) for (let t = 0; t < 14 && !place(k, target / list.length); t++);
  for (let tries = 0; tries < 90 && covered < target * 0.97; tries++) place(null, target - covered);
  return blobs;
}


// ---------- generator v7: sparse biomes, deep variants ----------
// Zones are rare: one enabled biome covers about 8 % of the area, +2 points per extra biome, at most 18 %. Each mine rolls a "richness" (x0.5-1.6, seeded by the mine seed) and each 50 m
// band a jitter on top, so some mines have plenty of zones and some only a pocket or two. Blobs are 80-200 wide and 10-30 m tall, 5 % are big (up to 300 wide, 45 m tall). Every enabled kind
// still gets one small guaranteed zone in its depth range. Zones whose top lies at 150 m or deeper are the kind's DEEP variant (blend 130-170 m), see data/biomes.js.
export const ZONE7 = { base: 0.08, per: 0.02, cap: 0.18, richLo: 0.5, richHi: 1.6, big: 0.05, areaE: 8600 };
export const ZONE_REACH7_M = 26;                     // a v7 blob reaches at most ry + 9 rows = 99 rows (24.75 m) from its centre
/** The per-mine richness roll (0.5 - 1.6): multiplies the zone coverage. */
export const richnessOf = (seed) => ZONE7.richLo + (ZONE7.richHi - ZONE7.richLo) * hash01((seed >>> 0) ^ 0x5bd1e995, 31, 7);
/** v7 target share of the area for n enabled kinds at a richness (default the average). */
export const coverageFor7 = (n, rich = 1) => (n <= 0 ? 0 : Math.min(ZONE7.cap, (ZONE7.base + ZONE7.per * (n - 1)) * rich));
/** Zone generator version of a mine's genVersion (6 = the old planner, 7 = sparse + deep). */
export const zoneVer = (genVersion) => (genVersion >= 7 ? 7 : 6);
/** Every zone kind a plan can contain: the pinned list, then (v7) the deep variants of its kinds. A cell's zone code is its index + 1. */
export const planKinds = (list, ver = 6) => (ver >= 7 ? list.concat(list.map(deepKindOf).filter(Boolean)) : list);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function planZones7(seed, w, list, band) {
  const rng = mulberry32((seed ^ Math.imul(w + 1, 0x9E3779B1) ^ Math.imul(strHash(list.join(',')) | 1, 0x85EBCA6B) ^ Math.imul(band + 1, 0xC2B2AE35) ^ 0x7a11e5) >>> 0);
  const top = SURFACE_ROW + band * BAND_ROWS, bot = top + BAND_ROWS, lo = Math.max(top, ZONE_TOP_ROW + 6);
  if (bot - lo < 40) return [];
  const gx = Math.ceil(w / GRID), gy = Math.ceil(BAND_ROWS / GRID), occ = new Uint8Array(gx * gy), blobs = []; let covered = 0;
  const cov = coverageFor7(list.length, richnessOf(seed)) * (0.55 + 0.9 * rng());      // per-band jitter
  const kw = (k) => 0.55 + 0.9 * hash01(seed ^ strHash(k), 5, 9);                      // per-mine liking of each kind
  // force: { kind, deep } a kind that must be placed (small blob, centre inside its range); null = drawn by affinity
  const place = (force, relax) => {
    let rx, ry;
    if (force) { rx = 40 + rng() * 25; ry = (relax ? 6 + rng() * 3 : 10 + rng() * 5) * 2; }                    // guaranteed zone: 80-130 wide, 10-15 m tall
    else if (rng() < ZONE7.big) { rx = 100 + rng() * 50; ry = (30 + rng() * 15) * 2; }  // an occasional big one: up to 300 wide, 45 m tall
    else { rx = 40 + rng() * 60; ry = (10 + rng() * 20) * 2; }                         // 80-200 wide, 10-30 m tall
    let m0 = 0, m1 = (bot - SURFACE_ROW) / 4;
    if (force) {
      if (force.deep) m0 = Math.max(m0, DEEP_FROM_M + ry / 4 + 0.5);
      else { const zd = BIOMES[force.kind].zoneDepth; m0 = Math.max(m0, zd.from); m1 = Math.min(m1, zd.to); }
    }
    const cyMin = Math.max(lo + ry, SURFACE_ROW + m0 * 4), cyMax = Math.min(bot - 1, SURFACE_ROW + m1 * 4);
    const cy = cyMin < cyMax ? cyMin + rng() * (cyMax - cyMin) : -1;
    const cxMin = rx * 0.55, cxMax = w - rx * 0.55, cx = cxMax > cxMin ? cxMin + rng() * (cxMax - cxMin) : w / 2;
    const blend = 2 + rng() * 2, sn = (rng() * 4294967296) >>> 0, pick = rng();
    if (cy < 0) return false;
    let kind;
    if (force) kind = force.deep ? deepKindOf(force.kind) : force.kind;
    else {
      const mc = (cy - SURFACE_ROW) / 4, mt = (cy - ry - SURFACE_ROW) / 4, ramp = clamp01((mt - DEEP_BLEND_M[0]) / (DEEP_BLEND_M[1] - DEEP_BLEND_M[0]));
      const cand = [], wts = []; let tot = 0;
      for (const k of list) {
        const dk = deepKindOf(k), f = dk ? 1 - ramp : 1, wb = zoneWeight(k, mc) * f * kw(k);
        if (wb > 0) { cand.push(k); wts.push(tot += wb); }
        if (dk && ramp > 0) { cand.push(dk); wts.push(tot += ramp * kw(k)); }
      }
      if (tot <= 0) return false;
      kind = cand[wts.findIndex((v) => pick * tot < v)] || cand[cand.length - 1];
    }
    let own = 0, add = 0; const hit = [];
    for (let j = Math.max(0, Math.floor((cy - ry - top) / GRID)); j <= Math.min(gy - 1, Math.floor((cy + ry - top) / GRID)); j++) for (let i = Math.max(0, Math.floor((cx - rx) / GRID)); i <= Math.min(gx - 1, Math.floor((cx + rx) / GRID)); i++) {
      const u = ((i + 0.5) * GRID - cx) / rx, v = (top + (j + 0.5) * GRID - cy) / ry;
      if (u * u + v * v >= 0.92 || top + (j + 0.5) * GRID < lo) continue;
      own++; if (!occ[j * gx + i]) { add++; hit.push(j * gx + i); }
    }
    if (!own || add < own * (relax ? 0.2 : 0.6)) return false;
    for (const k of hit) occ[k] = 1;
    covered += add * GRID * GRID;
    blobs.push({ kind, cx, cy, rx, ry, blend, sn });
    return true;
  };
  // guarantees: each kind gets one small zone in a band of its own (picked by seed) in the first ~110 m of its depth range; its deep variant in the 150-200 m band
  const gband = (k) => {
    const zd = BIOMES[k].zoneDepth, b0 = bandOfRow(SURFACE_ROW + zd.from * 4), b1 = Math.max(b0, bandOfRow(SURFACE_ROW + (Math.min(zd.to, zd.from + 110) - 8) * 4));
    return b0 + Math.floor(hash01(seed ^ strHash(k), w, 1) * (b1 - b0 + 1));
  };
  for (const k of list) {
    if (gband(k) === band) { let ok = false; for (let t = 0; t < 14 && !ok; t++) ok = place({ kind: k, deep: false }); for (let t = 0; t < 14 && !ok; t++) ok = place({ kind: k, deep: false }, true); }
    if (deepKindOf(k) && bandOfRow(SURFACE_ROW + (DEEP_FROM_M + 25) * 4) === band) for (let t = 0; t < 14 && !place({ kind: k, deep: true }); t++);
  }
  const lam = Math.max(0, cov * (w - 4) * (bot - lo) - covered) / ZONE7.areaE, n = Math.floor(lam) + (rng() < lam - Math.floor(lam) ? 1 : 0);
  for (let i = 0; i < n; i++) for (let t = 0; t < 8 && !place(null); t++);
  return blobs;
}

/** A zone plan for a mine: bands are planned on demand and cached. */
export function createZonePlan(seed, w, zones, ver = 6) {
  const list = normZones(zones), cache = new Map();
  return { seed: seed >>> 0, w, ver: ver >= 7 ? 7 : 6, zones: list, kinds: planKinds(list, ver), blobs(band) { if (band < 0 || !list.length) return []; let b = cache.get(band); if (!b) cache.set(band, b = planZones(seed, w, list, band, ver)); return b; } };
}

/** Rows below the blob's top row when cell (x, y) is inside the blob (noisy blended outline), else -1. */
function cellRel(b, x, y) {
  if (y < ZONE_TOP_ROW) return -1;
  const dx = x - b.cx, dy = y - b.cy;
  if (dx < -b.rx - 9 || dx > b.rx + 9 || dy < -b.ry - 9 || dy > b.ry + 9) return -1;
  const u = dx / b.rx, v = dy / b.ry, rho = Math.sqrt(u * u + v * v);
  if (rho > 1.6) return -1;
  const n = (noise2(b.sn, x, y, 18) - 0.5) * EDGE_NOISE + (noise2(b.sn + 1, x, y, 6) - 0.5) * 0.14;
  const g = rho > 1e-6 ? Math.sqrt(u * u / (b.rx * b.rx) + v * v / (b.ry * b.ry)) / rho : 1 / Math.min(b.rx, b.ry);
  const dcell = (1 - rho - n) / g;                                             // signed distance to the bent outline in cells (> 0 inside)
  if (dcell + (hash01(b.sn + 2, x, y) - 0.5) * b.blend <= 0) return -1;        // the last 2-4 cells dither between zone and home
  // depth is measured from the blob's overall top row (not the local ellipse edge) so the top layers (mud, sand) stay horizontal instead of running down the side walls
  return Math.min(255, Math.max(0, Math.round(y - (b.cy - b.ry))));
}

/** Zone kind at a cell (null = home rock). Same answer as zoneMap. */
export function zoneAt(plan, x, y) { const r = zoneRelAt(plan, x, y); return r ? r.kind : null; }

/** Zone kind and the rows below the blob's top row at a cell: { kind, rel } or null (home rock). Same answer as zoneMap's code / rel. */
export function zoneRelAt(plan, x, y) {
  if (y < ZONE_TOP_ROW || x < 2 || x >= plan.w - 2) return null;
  const b0 = bandOfRow(y);
  for (let band = Math.max(0, b0 - 1); band <= b0 + 1; band++) for (const b of plan.blobs(band)) { const r = cellRel(b, x, y); if (r >= 0) return { kind: b.kind, rel: r }; }
  return null;
}

/**
 * Zone codes of rows [y0, y1) for the generator: { code: Uint8Array((y1 - y0) * w) = 0 home, else index in plan.zones + 1; rel: Uint8Array = rows below the zone's
 * local top edge }. Optional x0..x1 only fills that column range (same indexing, other columns stay 0). The first blob in (band, placement) order wins where two overlap, whatever the row range asked for.
 */
export function zoneMap(plan, y0, y1, x0 = 0, x1 = plan.w) {
  const w = plan.w, n = Math.max(0, y1 - y0) * w, code = new Uint8Array(n), rel = new Uint8Array(n);
  if (!plan.zones.length) return { code, rel };
  for (let band = Math.max(0, bandOfRow(y0) - 1); band <= bandOfRow(Math.max(y0, y1 - 1)) + 1; band++) {
    for (const b of plan.blobs(band)) {
      const ya = Math.max(y0, Math.floor(b.cy - b.ry - 9), ZONE_TOP_ROW), yb = Math.min(y1, Math.ceil(b.cy + b.ry + 10));
      if (yb <= ya) continue;
      const xa = Math.max(2, x0, Math.floor(b.cx - b.rx - 9)), xb = Math.min(w - 2, x1, Math.ceil(b.cx + b.rx + 10)), c = plan.kinds.indexOf(b.kind) + 1;
      for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
        const i = (y - y0) * w + x;
        if (code[i]) continue;
        const r = cellRel(b, x, y);
        if (r >= 0) { code[i] = c; rel[i] = r; }
      }
    }
  }
  return { code, rel };
}

/**
 * Hook for the kimberlite pipes (chunk 4): the k-th volcanic zone of a mine in plan order, so a pipe can be placed under it. { cx, topRow, bottomRow } (centre
 * column of the zone, its top and bottom rows) or null when the mine has no volcanic zone within `maxBands` bands. Pure in (seed, w, zones).
 */
export function volcanicAnchor(seed, w, zones, k = 0, maxBands = 12, ver = 6) {
  const plan = createZonePlan(seed, w, zones, ver); let n = 0;
  if (!plan.zones.includes('volcanic')) return null;
  for (let band = 0; band < maxBands; band++) for (const b of plan.blobs(band)) if (b.kind === 'volcanic' && n++ === k) return { cx: Math.round(b.cx), topRow: Math.round(b.cy - b.ry), bottomRow: Math.round(b.cy + b.ry) };
  return null;
}
