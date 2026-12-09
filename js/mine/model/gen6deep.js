// Generator v6, phase 4.5 chunk 3: mother lodes, geodes and kimberlite pipes as ROW-LOCAL band passes. Every function here is a pure function of
// (seed, w, band / pinned zone list), so generateRows(opts, y0, y1) can place any row range and a deeper mine keeps every upper structure exactly.
//  - Lode of a 50 m band: one roll (35 %), a branching worm confined to its band, a mineral picked by that depth's rarity weights.
//  - Geodes per 100 m band, always inside their band, only in home rock (a margin of 5 cells to every zone keeps granular zone layers quiet).
//  - Pipes: placed under the k-th volcanic zone (zones.volcanicAnchor), unbounded below, with diamond pockets that get denser with depth.
import { MATERIALS, MAT_INDEX, VEINS } from '../data/materials.js';
import { LODE, DEEP6, diamondBands, lodeDeepMul, depth6At } from '../data/depth6.js';
import { SIGNATURE } from '../../map/data/quality.js';
import { mulberry32, noise2 } from '../../shared/rng.js';
import { zoneAt, zoneMap, volcanicAnchor, createZonePlan, SURFACE_ROW, BAND_ROWS } from './zones.js';
import { BIOMES } from '../data/biomes.js';
// (no top-level import from gen.js: gen.js imports gen6.js, which imports this module)
const needsUnlock = (i) => !!MATERIALS[i] && MATERIALS[i].rarity !== 'Common' && !MATERIALS[i].free;   // = gen.js needsUnlock

export const LODE_BAND_ROWS = LODE.bandM * 4;
/** Guaranteed lodes (Emäsuoni taattu) get an id of their own, GLODE_ID + mineral index, so they never collide with the 50 m band ids (state.mine.lodesSeen). */
export const GLODE_ID = 1000;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rngFor = (seed, salt, a, b = 0) => mulberry32((seed ^ Math.imul(salt, 0x9E3779B1) ^ Math.imul(a + 1, 0x85EBCA6B) ^ Math.imul(b + 1, 0xC2B2AE35)) >>> 0);
export const hash2 = (seed, x, y) => { let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const SALT_LODE = 0x1ade5, SALT_GEODE6 = 0x6e0d6, SALT_PIPE6 = 0x91be6, SALT_DIAM6 = 0xd1a36, SALT_GLODE = 0x9a10d, SALT_HUGE = 0x4a6e7, SALT_SEAM = 0x5ea3b;
const win = (R, d) => clamp((d - R.start) / (R.full - R.start), 0, 1);

/** Lode candidates by rarity: ordinary home-rock veins (no biome-bound minerals, no ember / volcanic phase-4 veins) + the Epic pool. */
const POOL = { Uncommon: [], Rare: [], Epic: LODE.epicPool.slice() };
for (const id of Object.keys(VEINS)) {
  const def = MATERIALS[MAT_INDEX[id]];
  if (!def || def.biome || def.veinBiome || def.phase === 4 || !POOL[def.rarity] || def.rarity === 'Epic') continue;
  POOL[def.rarity].push(id);
}

/**
 * The lode of 50 m band `band`, or null. { band, mat, rarity, x0, y0, x1, y1 (bounding box, cells, inclusive), n, idx: Int32Array of y * w + x }.
 * Pure in (seed, w, band, allow); allow = Set of unlocked mineral indices (null = all). Never Legendary.
 */
export function planLode(seed, w, band, allow, DEPTH) {
  seed >>>= 0;
  const rng = rngFor(seed, SALT_LODE, band);
  const roll = rng(), ux = rng(), uy = rng(), ur = rng(), um = rng(), us = rng(), ua = rng();
  const top = SURFACE_ROW + band * LODE_BAND_ROWS, bot = top + LODE_BAND_ROWS;
  const lo = Math.max(top + 10, SURFACE_ROW + LODE.minDepthM * 4 + 4), hi = bot - 10;
  if (roll >= LODE.chance || hi <= lo) return null;
  const cx0 = 12 + ux * (w - 24), cy0 = lo + uy * (hi - lo), d = (cy0 - SURFACE_ROW) / 4;
  const ok = (id) => { const def = MATERIALS[MAT_INDEX[id]]; return d >= def.from && (def.rarity === 'Epic' || d <= def.to) && !(allow && needsUnlock(MAT_INDEX[id]) && !allow.has(MAT_INDEX[id])); };
  const cand = { Uncommon: POOL.Uncommon.filter(ok), Rare: POOL.Rare.filter(ok), Epic: POOL.Epic.filter(ok) };
  const wt = { Uncommon: LODE.weight.Uncommon, Rare: LODE.weight.Rare * win(DEPTH.Rare, d), Epic: LODE.weight.Epic * win(DEPTH.Epic, d) };
  let tot = 0; for (const r of Object.keys(wt)) { if (!cand[r].length) wt[r] = 0; tot += wt[r]; }
  if (tot <= 0) return null;
  let rarity = 'Uncommon', acc = 0;
  for (const r of ['Uncommon', 'Rare', 'Epic']) { acc += wt[r]; if (ur * tot < acc) { rarity = r; break; } }
  const list = cand[rarity], id = list[Math.min(list.length - 1, Math.floor(um * list.length))], [cmin, cmax] = LODE.cells[rarity];
  const target = Math.round((cmin + us * (cmax - cmin)) * lodeDeepMul(d));
  const W = worm(rng, seed, w, top, bot, cx0, cy0, ua, target);
  return { band, mat: MAT_INDEX[id], rarity, x0: W.x0, y0: W.y0, x1: W.x1, y1: W.y1, n: W.cells.size, idx: Int32Array.from(W.cells) };
}

/** The branching worm of a lode: heads walk in turn inside the rows (top, bot) of its band, every head stamps a ragged disc per step. Consumes rng after the plan draws. */
function worm(rng, seed, w, top, bot, cx0, cy0, ua, target) {
  // the worm: heads walk in turn; every head stamps a ragged disc (radius 2-4) per step; branches fork off at random
  const cells = new Set(), heads = [{ x: cx0, y: cy0, a: ua * TAU, r: 3 }], yMin = top + 4, yMax = bot - 4, xMin = 6, xMax = w - 7;
  let steps = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  while (cells.size < target && steps < LODE.maxSteps) {
    const hd = heads[steps % heads.length]; steps++;
    hd.a += (rng() - 0.5) * 0.55; hd.r = clamp(hd.r + (rng() - 0.5) * 0.5, LODE.radius[0], LODE.radius[1]);
    hd.x += Math.cos(hd.a) * LODE.stepLen; hd.y += Math.sin(hd.a) * LODE.stepLen;
    if (hd.y < yMin || hd.y > yMax) { hd.a = -hd.a; hd.y = clamp(hd.y, yMin, yMax); }
    if (hd.x < xMin || hd.x > xMax) { hd.a = Math.PI - hd.a; hd.x = clamp(hd.x, xMin, xMax); }
    if (rng() < LODE.branchP && heads.length < LODE.maxHeads) heads.push({ x: hd.x, y: hd.y, a: hd.a + (rng() < 0.5 ? -1 : 1) * (0.7 + rng() * 0.7), r: clamp(hd.r * 0.9, 2, 4) });
    const r = hd.r;
    stamp: for (let y = Math.floor(hd.y - r); y <= Math.ceil(hd.y + r); y++) for (let x = Math.floor(hd.x - r); x <= Math.ceil(hd.x + r); x++) {
      if ((x - hd.x) ** 2 + (y - hd.y) ** 2 > r * r || hash2(seed ^ 0x1ade, x, y) >= 0.94) continue;
      const key = y * w + x;
      if (cells.has(key)) continue;
      if (cells.size >= target) break stamp;
      cells.add(key);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return { cells, x0, y0, x1, y1 };
}

/**
 * Emäsuoni taattu (Epic signature): one extra lode of mineral `mat` (index) in the first 50 m band where its window is at least half open (a Common mineral: from its own start;
 * 600-1 200 cells). Pure in (seed, w, mat); same shape as planLode's result, or null when the mineral has no home-rock window (zone-bound) or the mine is too shallow.
 * `maxBand` bounds the search. opts.salt separates it from the ordinary lode of the band.
 */
export function planGuaranteedLode(seed, w, mat, DEPTH, maxBand = 40) {
  seed >>>= 0;
  const def = MATERIALS[mat];
  if (!def || def.biome || def.veinBiome) return null;
  const id = def.id, common = def.rarity === 'Common';
  for (let band = 0; band < maxBand; band++) {
    const top = SURFACE_ROW + band * LODE_BAND_ROWS, bot = top + LODE_BAND_ROWS, dMid = (band + 0.5) * LODE.bandM;
    if (dMid < LODE.minDepthM || dMid + LODE.bandM / 2 < def.from) continue;
    const R = DEPTH[def.rarity], open = common || !R ? 1 : depth6At(id, dMid) / (R.scale || 1);
    if (def.rarity !== 'Epic' && dMid > def.to + LODE.bandM) break;
    if (open < SIGNATURE.lodeOpen || dMid < def.from) continue;
    const rng = rngFor(seed, SALT_GLODE, mat, band), lo = Math.max(top + 10, SURFACE_ROW + LODE.minDepthM * 4 + 4), hi = bot - 10;
    if (hi <= lo) continue;
    const ux = rng(), uy = rng(), us = rng(), ua = rng(), cx0 = 12 + ux * (w - 24), cy0 = lo + uy * (hi - lo), d = (cy0 - SURFACE_ROW) / 4;
    const [cmin, cmax] = common ? SIGNATURE.commonLode : LODE.cells[def.rarity];
    const target = Math.round((cmin + us * (cmax - cmin)) * lodeDeepMul(d));
    const W = worm(rng, seed, w, top, bot, cx0, cy0, ua, target);
    return { band: GLODE_ID + mat, at: band, mat, rarity: def.rarity, x0: W.x0, y0: W.y0, x1: W.x1, y1: W.y1, n: W.cells.size, idx: Int32Array.from(W.cells), guaranteed: true };   // band = the lode id, at = the 50 m band it lies in
  }
  return null;
}

/**
 * Epic signatures of a deposit (find quality), pure in (seed, mineral, 50 / 100 m band): the one huge vein per 50 m band inside the window [ws, we] (m) (Jättisuonet) or the one
 * horizontal seam per 100 m band (Kerrostuma). Returns { cx, cy (cells), rm (huge: radius multiplier) | len, thick, phase (seam), dm (centre depth m) } or null.
 * Only the 10 m band `band10` that holds the centre emits it, so the vein pass (which replays 10 m bands) stays row-local.
 */
export function signatureAt(seed, mi, kind, band10, ws, we, w) {
  seed >>>= 0;
  const huge = kind === 'jattisuonet', span = (huge ? SIGNATURE.bandM : SIGNATURE.seam.bandM) / 10, B = Math.floor(band10 / span), bm = B * span * 10;
  const rng = rngFor(seed, huge ? SALT_HUGE : SALT_SEAM, mi, B), u = rng(), ux = rng(), a = rng(), b = rng(), c = rng();
  const lo = Math.max(bm, ws), hi = Math.min(bm + span * 10, we);
  if (hi <= lo) return null;
  const dm = lo + u * (hi - lo);
  if (Math.floor(dm / 10) !== band10) return null;
  const cy = SURFACE_ROW + dm * 4;
  if (huge) return { cx: 3 + ux * (w - 6), cy, rm: SIGNATURE.hugeSize[0] + a * (SIGNATURE.hugeSize[1] - SIGNATURE.hugeSize[0]), dm, B };
  const S = SIGNATURE.seam;
  return { cx: ux * w, cy, len: Math.round(S.len[0] + a * (S.len[1] - S.len[0])), thick: Math.round(S.thick[0] + b * (S.thick[1] - S.thick[0])), phase: c * 6.28, dm, B };
}
const zsigCache = new WeakMap();
/**
 * The same signatures for a mineral that only grows inside a zone (a zone pass of runVein). The centre is drawn inside a blob of the owner zone: one of the blobs of kind `kind` whose
 * centre lies in the 50 m (Jättisuonet) / 100 m (Kerrostuma) band, at a depth inside the pass window [from, to] m (rel: below the zone's top edge, else below the surface), and the cell is
 * checked against the zone map. Pure in (seed, mineral, band, zone plan), so still row-local; returns the shape of signatureAt (or null) when this 10 m band `band10` holds the centre.
 */
export function zoneSignatureAt(seed, mi, sig, band10, plan, kind, rel, from, to, w) {
  seed >>>= 0;
  const huge = sig === 'jattisuonet', spanM = huge ? SIGNATURE.bandM : SIGNATURE.seam.bandM, B = Math.floor(band10 * 10 / spanM);
  let cache = zsigCache.get(plan); if (!cache) zsigCache.set(plan, cache = new Map());
  const ck = mi + '|' + sig + '|' + kind + '|' + B + '|' + rel + '|' + from + '|' + to;
  let res = cache.get(ck);
  if (res === undefined) {
    res = null;
    const rng = rngFor(seed, huge ? SALT_HUGE : SALT_SEAM, mi, B); rng(); rng(); const a = rng(), b = rng(), c = rng();
    const blobs = [];
    for (let pb = Math.floor(B * spanM / 50); pb < (B + 1) * spanM / 50; pb++) for (const z of plan.blobs(pb)) if (z.kind === kind) blobs.push(z);
    const code = plan.kinds.indexOf(kind) + 1, S = SIGNATURE.seam;
    for (let t = 0; t < 8 && blobs.length && !res; t++) {
      const z = blobs[Math.floor(rng() * blobs.length)], u = rng(), v0 = rng();
      const top = z.cy - z.ry, lo = rel ? from : Math.max(from, (top + z.ry * 0.2 - SURFACE_ROW) / 4), hi = rel ? Math.min(to, z.ry * 1.8 / 4) : Math.min(to, (z.cy + z.ry * 0.8 - SURFACE_ROW) / 4);
      if (hi <= lo) continue;
      const m = lo + u * (hi - lo), cy = rel ? top + m * 4 : SURFACE_ROW + m * 4, vv = (cy - z.cy) / z.ry, half = z.rx * Math.sqrt(Math.max(0, 1 - vv * vv)) * 0.7;
      const cx = z.cx + (v0 * 2 - 1) * half, ix = Math.round(cx), iy = Math.round(cy);
      if (ix < 3 || ix > w - 4) continue;
      const zm = zoneMap(plan, iy, iy + 1, ix, ix + 1);
      if (zm.code[ix] !== code) continue;
      const dm = (cy - SURFACE_ROW) / 4;
      res = huge ? { cx, cy, rm: SIGNATURE.hugeSize[0] + a * (SIGNATURE.hugeSize[1] - SIGNATURE.hugeSize[0]), dm, B }
        : { cx, cy, len: Math.round(S.len[0] + a * (S.len[1] - S.len[0])), thick: Math.round(S.thick[0] + b * (S.thick[1] - S.thick[0])), phase: c * 6.28, dm, B };
    }
    cache.set(ck, res);
  }
  return res && Math.floor(res.dm / 10) === band10 ? res : null;
}
/** The guaranteed lodes of a deposit plan ({ [mat]: { tier, affixes } }): [planGuaranteedLode, ...] for every Emäsuoni taattu, by mineral index. */
export function guaranteedLodes(seed, w, deposits, DEPTH, allow) {
  const out = [];
  for (const m of Object.keys(deposits || {}).map(Number).sort((a, b) => a - b)) {
    if (!(deposits[m].affixes || []).includes('emasuoni') || (deposits[m].tier | 0) < 4 || (allow && needsUnlock(m) && !allow.has(m))) continue;
    const L = planGuaranteedLode(seed, w, m, DEPTH);
    if (L) out.push(L);
  }
  return out;
}

/** Lode list of a mine (bounding boxes, no cell lists): every lode with a cell above the floor row. [{ band, mat, rarity, x0, y0, x1, y1, n }] in band order. */
export function lodesFor(seed, w, h, floor, allow, DEPTH, extra) {
  const out = [];
  for (let band = 0; SURFACE_ROW + band * LODE_BAND_ROWS < floor; band++) {
    const L = planLode(seed, w, band, allow, DEPTH);
    if (L && L.y0 < floor) { const { idx, ...meta } = L; out.push(meta); }
  }
  for (const L of extra || []) if (L.y0 < floor) { const { idx, ...meta } = L; out.push(meta); }   // guaranteed lodes (find affix Emäsuoni taattu)
  if (extra && extra.length) out.sort((a, b) => a.band - b.band);
  return out;
}

// ---------- pipes ----------
/** The pipes of a mine: one under each of the first volcanic zones (volcanicAnchor), at most DEEP6.pipe.max. [] without a volcanic zone. */
export function pipeSpecs6(seed, w, zones, ver = 6) {
  const out = [];
  if (!zones || !zones.includes('volcanic')) return out;
  const P = DEEP6.pipe;
  for (let k = 0; k < P.max + 2 && out.length < P.max; k++) {
    const a = volcanicAnchor(seed, w, zones, k, 12, ver);
    if (!a) break;
    const rng = rngFor(seed, SALT_PIPE6, k);
    const wid = P.width[0] + Math.floor(rng() * (P.width[1] - P.width[0] + 1)), topM = P.minTopM[0] + rng() * (P.minTopM[1] - P.minTopM[0]);
    const cx = clamp(a.cx, 16 + wid, w - 16 - wid);
    if (out.some((p) => Math.abs(p.cx - cx) <= P.minGap)) continue;
    out.push({ k, cx, wid, topRow: Math.max(a.bottomRow + 4, SURFACE_ROW + 3 + Math.round(topM * 4)), seedN: (seed + 7 * k + 31) >>> 0 });
  }
  // v7: a mine that pinned two pipes but has only one volcanic anchor gets the second pipe under the same zone, shifted sideways by at least 24 cells (and more than minGap); no room = one pipe
  if (ver >= 7 && out.length === 1 && P.max >= 2) {
    const p0 = out[0], k = p0.k === 1 ? 0 : 1, rng = rngFor(seed, SALT_PIPE6, 7 + k);
    const wid = P.width[0] + Math.floor(rng() * (P.width[1] - P.width[0] + 1)), off = Math.max(24, P.minGap + 1) + Math.floor(rng() * 12), pref = rng() < 0.5 ? 1 : -1;
    const lo = 16 + wid, hi = w - 16 - wid;
    for (const dir of [pref, -pref]) {
      const cxc = p0.cx + dir * off;
      if (cxc >= lo && cxc <= hi) { out.push({ k, cx: cxc, wid, topRow: p0.topRow + Math.round(rng() * 12), seedN: (seed + 7 * k + 31) >>> 0 }); break; }
    }
  }
  return out;
}
export const pipeCenter = (p, y) => p.cx + (hashNoise(p.seedN, 3, y, 36) - 0.5) * 8;
export const pipeHalf = (p, y) => p.wid / 2 + (hashNoise(p.seedN + 1, 5, y, 7) - 0.5) * 3;
const hashNoise = noise2;

const KIMB = MAT_INDEX.kimberlite, CHAL = MAT_INDEX.chalcedony, DIAMOND = MAT_INDEX.diamond, BEDROCK = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma;
const solid = (mat, prot, i) => !prot[i] && mat[i] !== BEDROCK && mat[i] !== MAGMA;

/** Pipes and their diamond pockets into rows [y0, y1) (y1 <= floor). Only writes solid cells. */
export function placePipes(pipes, { mat, prot, w, y0, y1 }) {
  for (const p of pipes) {
    for (let y = Math.max(y0, p.topRow - 3); y < y1; y++) {
      const c = pipeCenter(p, y), hf = pipeHalf(p, y);
      for (let x = Math.floor(c - hf - 2); x <= Math.ceil(c + hf + 2); x++) {
        if (x < 3 || x >= w - 3) continue;
        if (Math.abs(x - c) > hf + (hash2(p.seedN, x, y) - 0.5) * 1.6) continue;
        if (y < p.topRow + Math.round((hash2(p.seedN + 9, x, 0) - 0.5) * 5)) continue;          // ragged top
        const i = y * w + x;
        if (mat[i] && solid(mat, prot, i)) mat[i] = KIMB;                // caves stay open
      }
    }
    // diamond pockets: variable step bands (denser with depth), an own rng per (pipe, band), consumed whatever the row range
    const bands = diamondBands((y1 - SURFACE_ROW) / 4 + 2);
    for (let b = 0; b < bands.length; b++) {
      const by0 = SURFACE_ROW + 3 + Math.ceil(bands[b][0] * 4) + 1, span = Math.round((bands[b][1] - bands[b][0]) * 4);
      if (by0 >= y1 + 4) break;
      if (by0 + span < y0 - 4) continue;
      const rng = rngFor(seed6(p), SALT_DIAM6, p.k, b);
      const n = 1 + (rng() < Math.min(0.5, b * 0.18) ? 1 : 0);
      for (let j = 0; j < n; j++) {
        const py = Math.floor(by0 + rng() * (span - 3)), px = Math.round(pipeCenter(p, py) + (rng() - 0.5) * pipeHalf(p, py) * 1.1);
        const shape = rng(), vert = rng() < 0.5, cells = [[px, py], vert ? [px, py + 1] : [px + 1, py]];
        if (shape < 0.5) cells.push(vert ? [px + 1, py + 1] : [px + 1, py + 1 - (rng() < 0.5 ? 0 : 1)]); else rng();
        for (const [x, y] of cells) { const i = y * w + x; if (y >= y0 && y < y1 && x > 2 && x < w - 3 && mat[i] === KIMB) mat[i] = DIAMOND; }
      }
    }
  }
}
const seed6 = (p) => p.seedN;

// ---------- geodes ----------
/** Geodes per 100 m band per 160 columns for `geodes` pinned geode finds (0 = the base rate): base + step per find. */
export const geodeDensity = (geodes) => DEEP6.geode.base + DEEP6.geode.perFind * Math.max(0, Math.min(8, geodes | 0));
/** Geodes of one 100 m band (all inside the band's rows), [] when none. Pure in (seed, w, band, zone plan, pipes, pinned geode count). */
export function geodesOfBand(seed, w, band, zplan, pipes, geodes = 0) {
  const G = DEEP6.geode, rows = G.bandM * 4, top = SURFACE_ROW + band * rows, bot = top + rows, out = [];
  const rng = rngFor(seed, SALT_GEODE6, band), expect = geodeDensity(geodes) * (w / G.per) * (band === 0 ? 0.8 : 1);
  const n = Math.floor(expect) + (rng() < expect - Math.floor(expect) ? 1 : 0), yLo = Math.max(top, SURFACE_ROW + G.minM * 4 + 4);
  for (let k = 0; k < n; k++) {
    for (let tries = 0; tries < 24; tries++) {
      const r = G.r[0] + rng() * (G.r[1] - G.r[0]), rx = r * (1 + rng() * 0.15), ry = r * (1 + rng() * 0.15);
      const cx = 10 + rx + rng() * (w - 20 - 2 * rx), ph = rng() * 6.283, ph2 = rng() * 6.283, pick = rng(), uy = rng();
      const R = Math.max(rx, ry) + 2, cyLo = yLo + ry * 1.2 + 2, cyHi = bot - ry * 1.2 - 2;
      if (cyHi <= cyLo) continue;
      const cy = cyLo + uy * (cyHi - cyLo), depthM = (cy - SURFACE_ROW) / 4;
      const cand = G.lining.filter((l) => depthM >= l.from && depthM <= l.to), lining = (cand.length ? cand[Math.min(cand.length - 1, Math.floor(pick * cand.length))] : G.lining[0]).id;
      if (out.some((g) => Math.hypot(g.cx - cx, g.cy - cy) < Math.max(g.rx, g.ry) + R + 4)) continue;
      if (pipes.some((p) => cy + R > p.topRow - 4 && Math.abs(pipeCenter(p, Math.round(cy)) - cx) < pipeHalf(p, Math.round(cy)) + R + 4)) continue;
      if (zplan) {
        let inZone = false;
        for (let yy = Math.floor(cy - ry * 1.2) - 5; yy <= cy + ry * 1.2 + 5 && !inZone; yy += 2) for (let xx = Math.floor(cx - rx * 1.2) - 5; xx <= cx + rx * 1.2 + 5; xx += 2) if (zoneAt(zplan, xx, yy)) { inZone = true; break; }
        if (inZone) continue;
      }
      out.push({ band, k, cx, cy, rx, ry, depthM, lining, ph, ph2 });
      break;
    }
  }
  return out;
}

/** Carve one geode (v5 look: chalcedony shell, crystal lining, hollow) into rows [y0, y1). */
export function carveGeode(g, seed, { mat, den, prot, w, y0, y1, keep }) {
  const rmin = Math.min(g.rx, g.ry), t1 = 1 - 1.25 / rmin, t2 = 1 - 2.4 / rmin, t3 = 1 - 3.3 / rmin, lin = MAT_INDEX[g.lining];
  const xa = Math.floor(g.cx - g.rx * 1.2), xb = Math.ceil(g.cx + g.rx * 1.2), ya = Math.max(y0, Math.floor(g.cy - g.ry * 1.2)), yb = Math.min(y1 - 1, Math.ceil(g.cy + g.ry * 1.2));
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    if (x < 3 || x >= w - 3) continue;
    const dx = (x - g.cx) / g.rx, dy = (y - g.cy) / g.ry, a = Math.atan2(dy, dx);
    const rho = Math.hypot(dx, dy) / (1 + 0.06 * Math.sin(3 * a + g.ph) + 0.04 * Math.sin(5 * a + g.ph2));
    if (rho > 1) continue;
    const i = y * w + x;
    if (prot[i] || mat[i] === BEDROCK || (keep && keep.has(i))) continue;   // keep: the cells of a meteorite core and its shell (a geode never carves them)
    if (rho > t1) { mat[i] = CHAL; den[i] = 255; }
    else if (rho > t2) { mat[i] = lin; den[i] = 255; }
    else if (rho > t3 && hash2(seed ^ 0x3c3c, x, y) < 0.22) { mat[i] = lin; den[i] = 255; }
    else { mat[i] = 0; den[i] = 0; }
  }
}

// ---------- meteorite cores (chunk 9) ----------
// Every crater zone (kind `crater` or `craterDeep`: BIOMES[kind].core) holds exactly ONE meteorite core: a ragged ball of meteoric iron (radius ~2.6 cells) inside a shell of dark basalt (to ~4.7 cells; never
// Ancient stone, which belongs to the treasure chambers). Pure in (zone plan, blob): the centre is drawn from the blob's own noise seed inside the blob and checked against the zone map (the zone's own code on
// the centre and on four points 5 cells around it), so a core never sits in a neighbouring zone. Placed after the caves like pipes and geodes, so a cave never cuts it. Not gated by an unlock (a structure, like the pipes).
const SALT_CORE = 0xc07e5, CORE_R = 2.6, SHELL_R = 4.7, CORE_LODE_ID = 1200, CORE_LODE_SLOTS = 56;   // lode ids 1200-1255 (migrate.js accepts lodesSeen ids below 1256)
const coreCache = new WeakMap();
/** The core of a crater blob: { cx, cy (cells), cells: [[x, y, mat]], iron: Int32Array of y * w + x of the meteoric iron cells }, or null when no zone cell is within reach of the blob. Pure in (plan, blob). */
export function coreOfBlob(plan, b) {
  if (coreCache.has(b)) return coreCache.get(b);
  let c;
  const w = plan.w, code = plan.kinds.indexOf(b.kind) + 1, rng = rngFor(b.sn >>> 0, SALT_CORE, 1);
  const inZone = (x, y) => { if (x < 4 || x > w - 5) return false; const zm = zoneMap(plan, y, y + 1, x, x + 1); return zm.code[x] === code; };
  const strict = (x, y) => inZone(x, y) && inZone(x - 5, y) && inZone(x + 5, y) && inZone(x, y - 5) && inZone(x, y + 5);
  let px = 0, py = 0, found = false;
  for (let t = 0; t < 14 && !found; t++) {
    const u = rng(), v = rng(), x = Math.round(b.cx + (u - 0.5) * b.rx * 0.8), y = Math.round(b.cy + (v - 0.4) * b.ry * 0.8);
    if (strict(x, y)) { px = x; py = y; found = true; }
  }
  if (!found) {   // fallback (rare): the zone cell nearest to the blob centre (well inside the zone first, else any zone cell); none in reach = this blob has no core
    const R = Math.ceil(Math.max(b.rx, b.ry)) + 2, cx0 = Math.round(b.cx), cy0 = Math.round(b.cy), cand = [];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) cand.push([dx * dx + dy * dy, cx0 + dx, cy0 + dy]);
    cand.sort((p, q) => p[0] - q[0] || p[2] - q[2] || p[1] - q[1]);
    for (const test of [strict, inZone]) { const hit = cand.find((e) => test(e[1], e[2])); if (hit) { px = hit[1]; py = hit[2]; found = true; break; } }
  }
  if (!found) { coreCache.set(b, null); return null; }
  const ph = rng() * 6.283, ph2 = rng() * 6.283, cells = [], iron = [], IRON = MAT_INDEX.meteoricIron, SHELL = MAT_INDEX.basalt;
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    const a = Math.atan2(dy, dx), rho = Math.hypot(dx, dy) / (1 + 0.1 * Math.sin(3 * a + ph) + 0.07 * Math.sin(5 * a + ph2));
    if (rho <= CORE_R) { cells.push([px + dx, py + dy, IRON]); iron.push((py + dy) * w + px + dx); }
    else if (rho <= SHELL_R) cells.push([px + dx, py + dy, SHELL]);
  }
  c = { cx: px, cy: py, cells, iron: Int32Array.from(iron) };
  coreCache.set(b, c);
  return c;
}
/** The crater blobs (in plan order) whose core can have a cell inside rows [y0, y1): [{ blob, core }]. */
export function coresIn(plan, y0, y1) {
  const out = [];
  if (!plan || !plan.kinds.some((k) => BIOMES[k] && BIOMES[k].core)) return out;
  for (let band = Math.max(0, Math.floor((y0 - 8 - SURFACE_ROW) / BAND_ROWS) - 1); band <= Math.floor((y1 + 8 - SURFACE_ROW) / BAND_ROWS) + 1; band++) {
    for (const b of plan.blobs(band)) {
      if (!(BIOMES[b.kind] && BIOMES[b.kind].core)) continue;
      if (b.cy + b.ry * 0.5 < y0 - 8 || b.cy - b.ry * 0.5 > y1 + 8) continue;     // a core lies within 0.4 ry of the centre (+ 0.4 ry slack for the draw)
      const core = coreOfBlob(plan, b);
      if (core && core.cy + 6 >= y0 && core.cy - 6 < y1) out.push({ blob: b, core });
    }
  }
  return out;
}
/** Stamp the cores into rows [y0, y1) (solid, den 255); protected ground and bedrock are left alone. */
export function placeCores(cores, { mat, den, prot, w, y0, y1 }) {
  for (const { core } of cores) for (const [x, y, m] of core.cells) {
    if (y < y0 || y >= y1 || x < 3 || x >= w - 3) continue;
    const i = y * w + x;
    if (prot[i] || mat[i] === BEDROCK || mat[i] === MAGMA) continue;
    mat[i] = m; den[i] = 255;
  }
}
/** The cores of a mine as lode entries (the big toast on first contact: dig.js lodeContact -> 'lode' event with core: true): [{ band: id, mat, rarity: 'Legendary', core: true, cells: Set-able Int32Array, x0, y0, x1, y1, n }].
 *  Ids 1200 + k in plan order (k < 56; no more entries past 56, so ids never repeat), so they never collide with the 50 m band ids or the guaranteed lodes (1000 + mineral index). Only cores with a cell above the floor row. */
export function coreLodes(seed, w, zones, ver, floor) {
  const list = (zones || []).filter((k) => BIOMES[k] && BIOMES[k].zoneLayers);
  if (!list.includes('crater')) return [];
  const plan = createZonePlan(seed, w, list, ver), out = [];
  for (let band = 0; SURFACE_ROW + band * BAND_ROWS < floor; band++) for (const b of plan.blobs(band)) {
    if (!(BIOMES[b.kind] && BIOMES[b.kind].core)) continue;
    const c = coreOfBlob(plan, b);
    if (!c) continue;
    if (out.length >= CORE_LODE_SLOTS) return out;   // ids 1200-1255 only: further cores of a very deep mine are still placed but get no lode entry (never a duplicate id)
    const ys = c.iron.map((i) => (i / w) | 0), xs = c.iron.map((i) => i % w);
    if (Math.min(...ys) >= floor) continue;
    out.push({ band: CORE_LODE_ID + out.length, mat: MAT_INDEX.meteoricIron, rarity: 'Legendary', core: true, cells: c.iron, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), n: c.iron.length });
  }
  return out;
}
