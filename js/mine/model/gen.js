// Pure, seeded mine generator (runs in the worker, on the main thread as fallback, and in node tests).
// Cells: 1 m = 4 cells. Depth is measured from the local surface line.
import { MATERIALS, MAT_INDEX, VEINS } from '../data/materials.js';
import { mulberry32, noise2 } from '../../shared/rng.js';
import { biomeOf, HOT_TOP } from '../data/biomes.js';
import { HEAT } from '../data/heat.js';
import { placeFeatures, placeChamber } from './features.js';
import { generate6 } from './gen6.js';   // (cycle: gen6 imports helpers from here; both use each other only inside functions)

export const SURFACE_ROW = 24;      // base ground level (cells from the top)
export const SHOP_W = 16;           // shop footprint width in cells
export const BEDROCK_ROWS = 6;
const BASALT = MAT_INDEX.basalt, BASALT_TOP_M = MATERIALS[BASALT].from;
const GRANULAR = new Uint8Array(MATERIALS.map(m => (m.granular ? 1 : 0)));

// base layers: soil and stone that are not generated as veins/pockets (soapstone, slate, chalk, schist are pockets)
// (phase-2 biome materials are never part of the home layers; a biome lists its own layers in data/biomes.js)
const BASE_ALL = MATERIALS.map((m, i) => (i && (m.cls === 'soil' || m.cls === 'stone') && !VEINS[m.id] && !m.biome ? i : 0)).filter(Boolean);
// Phase-4 stone / soil (`phase: 4`) joins the home layers only from genVersion 5 (and never when it comes from a structure: `struct`). Older mines keep the old list exactly.
const BASE_OLD = BASE_ALL.filter((i) => !MATERIALS[i].phase);
const BASE_V5 = BASE_ALL.filter((i) => !MATERIALS[i].struct);

/** Base-layer candidates at a depth in metres. layers = a biome's layer list ([{id, from, to}]); null = the home layers of that generator version. */
export function candidates(m, layers, gv = GEN_VERSION) {
  const out = [];
  if (layers) { for (const l of layers) if (m >= l.from && m < l.to) out.push(MAT_INDEX[l.id]); }
  else for (const i of (gv >= 5 ? BASE_V5 : BASE_OLD)) { const d = MATERIALS[i]; if (m >= d.from && m < d.to) out.push(i); }
  return out.length ? out : [MAT_INDEX.granite];
}

/** Top (m) of the base layer that contains depth m: latest `from` among its candidates. */
export function layerTop(m, gv = GEN_VERSION) {
  let top = 0;
  for (const i of candidates(m, null, gv)) top = Math.max(top, MATERIALS[i].from);
  return top;
}

export function boostOf(boosts, id) {
  const b = boosts && (boosts[MAT_INDEX[id]] || boosts[id]);
  return { freq: (b && b.freq) || 0, yield: (b && b.yield) || 0, depthShift: (b && b.depthShift) || 0 };
}

// FROZEN: genVersion 5 is pinned by golden checksums (tests/phase4c1.test.js). Any later change to what generate() produces must go behind a new GEN_VERSION
// or a pinned per-mine feature (a flag stored in the mine), never edit v5 output in place: saved mines would silently change.
export const GEN_VERSION = 7;       // current generator: the row-local gen6.js with sparse zones and deep variants (v7, frozen by tests/fixtures/gen7-golden.js; v6 by gen6-golden.js). Mines keep the version they were created with (state.mine.genVersion)
export const MIN_GEN_VERSION = 2;   // oldest version generate() still reproduces exactly; older mines start fresh
// Phase-1 minerals: their veins exist from genVersion 3 on (version 2 mines regenerate untouched chunks as before)
export const PHASE1 = new Set(['gold', 'garnet', 'soapstone', 'slate', 'malachite', 'chalk', 'schist']);
// Host rock a phase-1 pocket may replace: stone-class cells (chalk: gravel too). Anything else is left alone.
// Phase-2 minerals: veins exist from genVersion 4 on (home mines of version 4 get lead and zinc only; biome minerals need their biome).
export const PHASE2 = new Set(['bogiron', 'amber', 'bogoak', 'marble', 'lead', 'zinc', 'fluorite', 'fossil', 'opal']);
// Phase-4 minerals: veins exist from genVersion 5 on. Chalcedony and obsidian are biome veins (a biome needs a `veins` row for them, volcanic only); ember rock appears below the hot-zone top.
export const PHASE4 = new Set(['ember', 'chalcedony', 'obsidian']);
// Phase-5 minerals (fells zone chunk 8; river and crater chunk 9): they grow only inside their zone of a v6 / v7 mine (zoneVeins), never in the ordinary passes of any generator version.
export const PHASE5 = new Set(['glacierIce', 'scheelite', 'nickel', 'petrifiedWood', 'cobalt', 'jade', 'platinum', 'sapphire']);   // + chunk 9: river / crater zone veins (meteoric iron and breccia have no vein: a structure and a base layer)
export const hostOk = (id, cur) => cur.cls === 'stone' || (id === 'chalk' && cur.id === 'gravel');
/** Rows for a mine of depthM metres of diggable ground below the base surface. */
export const heightFor = (depthM) => SURFACE_ROW + Math.round(depthM * 4) + BEDROCK_ROWS;
export const BAND_M = 10;                // veins are generated per 10 m band with their own rng, so a deeper mine keeps the same upper part
/** Minerals that need an unlock from the hex map (everything that is not Common). */
export const needsUnlock = (i) => !!MATERIALS[i] && MATERIALS[i].rarity !== 'Common' && !MATERIALS[i].free;

/**
 * generate({ seed, w, h, boosts, unlocked, genVersion, biome, features, chamber }) - chamber = {x, y}: the pinned treasure chamber (model/features.js placeChamber); features = {geodes, pipes}: pinned structure counts of this mine (see model/features.js); unlocked: array of material indices whose veins may appear
 * (Common ores always appear). Omit unlocked to allow every mineral (tests, tools).
 * The upper rows do not depend on h (except granular settling right above the floor), so a mine can be deepened
 * by regenerating with a larger h and re-applying the saved delta.
 */
export function generate({ seed = 1, w = 160, h = 240, boosts = {}, unlocked, genVersion = GEN_VERSION, biome = 'home', features = null, chamber = null, dev6 = false, zones, deposits } = {}) {
  if (genVersion >= 6) {   // row-local generator (gen6.js); the old `dev6` flag no longer matters. features (pinned pipe count) null = every volcanic zone has its pipes (old dev6 mines)
    const f = generate6({ seed, w, h, boosts, unlocked, biome, zones, deposits, features, genVersion });
    if (chamber && Number.isFinite(chamber.x) && Number.isFinite(chamber.y)) f.treasure = placeChamber({ mat: f.mat, den: f.den, prot: f.prot, w, floor: h - BEDROCK_ROWS, chamber: { x: Math.round(chamber.x), y: Math.round(chamber.y) }, solidShell: true });   // after everything else, like v5
    return f;
  }
  seed = seed >>> 0;
  const bio = biomeOf(genVersion >= 4 && (biome !== 'volcanic' || genVersion >= 5) ? biome : 'home');     // older mines are always the home mine
  const mat = new Uint8Array(w * h), den = new Uint8Array(w * h), build = new Uint8Array(w * h), prot = new Uint8Array(w * h);
  const surface = new Int16Array(w);

  // --- shop + chest placement, flat ground around them
  const shopX0 = (w >> 1) - (SHOP_W >> 1), shopX1 = shopX0 + SHOP_W;
  const chestX = shopX1 + 6;
  const flat0 = shopX0 - 7, flat1 = chestX + 5;
  for (let x = 0; x < w; x++) {
    const dist = x < flat0 ? flat0 - x : x >= flat1 ? x - flat1 + 1 : 0;
    const f = Math.min(1, dist / 8);
    surface[x] = SURFACE_ROW + Math.round((noise2(seed, x, 0, 40) * 6 - 3) * f);
  }
  const shop = { x0: shopX0, x1: shopX1, y: SURFACE_ROW };
  const chest = { x: chestX, y: SURFACE_ROW };

  // --- base layers, bedrock
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = y - surface[x];
    if (d < 0) continue;
    const i = y * w + x;
    let id;
    if (y >= h - BEDROCK_ROWS || x < 2 || x >= w - 2) id = MAT_INDEX.bedrock;
    else {
      const m = d / 4 + (noise2(seed + 8, x, 0, 9) - 0.5) * 1.2;       // wavy layer borders
      const c = candidates(m < 0 ? 0 : m, bio.layers, genVersion);
      if (c.length === 1) id = c[0];
      else {
        const n = noise2(seed + 1 + c[0], x, y, c.includes(MAT_INDEX.granite) ? 40 : 14);
        id = c[Math.min(c.length - 1, Math.max(0, Math.floor((n - 0.25) / 0.5 * c.length)))];
      }
      if (id === BASALT && !bio.layers && d < BASALT_TOP_M * 4) id = MAT_INDEX.granite;   // home basalt starts at exactly 60 m (the layer border itself is wavy)
    }
    mat[i] = id; den[i] = 255;
  }

  // --- protected ground under shop and chest (top 4 rows)
  for (let x = flat0 + 3; x < flat1 - 2; x++) for (let y = SURFACE_ROW; y < SURFACE_ROW + 4; y++) prot[y * w + x] = 1;

  // --- ore veins (blobs); boosts raise count and pull the start depth up (never above the host layer top)
  const allow = unlocked ? new Set(unlocked.map(Number)) : null;
  const floor = h - BEDROCK_ROWS;
  for (const id of Object.keys(VEINS)) {
    const mi = MAT_INDEX[id], def = MATERIALS[mi], vein = VEINS[id], b = boostOf(boosts, id);
    if (genVersion < 3 && PHASE1.has(id)) continue;
    if (PHASE5.has(id)) continue;          // fells-zone minerals: v6 zones only
    const p2 = PHASE2.has(id), p4 = PHASE4.has(id);
    if (p4 && (genVersion < 5 || (id !== 'ember' && !bio.veins[id]))) continue;
    if (p2 && (genVersion < 4 || (def.biome && def.biome !== bio.id))) continue;
    if (allow && needsUnlock(mi) && !allow.has(mi)) continue;
    const p1 = PHASE1.has(id);
    const bv = ((p2 || p4) && bio.veins[id]) || {}, vTo = bv.to != null ? bv.to : def.to, vFrom = bv.from != null ? bv.from : id === 'ember' ? (bio.hot || HOT_TOP) : def.from;
    const top = p2 || (p4 && id !== 'ember') ? 0 : layerTop(vFrom, genVersion);
    const from = Math.max(top, vFrom * (1 - b.depthShift));
    const maxM = (floor - SURFACE_ROW) / 4 + 2;           // bands reaching below the floor are clipped
    const to = Math.min(vTo, maxM);
    if (to <= from) continue;
    const r0 = vein.size * 0.35, r1 = vein.size * 0.7;
    const blobArea = Math.PI * ((r0 + r1) / 2) ** 2 * 0.6;
    for (let band = Math.floor(from / BAND_M); band * BAND_M < to; band++) {
      const bf = Math.max(from, band * BAND_M), bt = Math.min(vTo, (band + 1) * BAND_M);   // full band (not clipped by h) for stable counts
      if (bt <= bf) continue;
      const rng = mulberry32((seed ^ Math.imul(mi + 1, 0x9E3779B1) ^ Math.imul(band + 1, 0x85EBCA6B)) >>> 0);
      const want = (w - 4) * (bt - bf) * 4 * vein.freq * (1 + b.freq) * (bv.mult || 1) / blobArea;
      const n = Math.floor(want) + (rng() < want - Math.floor(want) ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const cx = 3 + rng() * (w - 6), cy = SURFACE_ROW + (bf + rng() * (bt - bf)) * 4;
        let rx = r0 + rng() * (r1 - r0), ry = r0 + rng() * (r1 - r0);
        if (vein.aspect) { const a = Math.sqrt(vein.aspect); rx *= a; ry /= a; }       // same area, stretched sideways
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (q > 1) continue;
          const pass = rng() < 0.93 - q * 0.3;           // consumed before any clipping, so a deeper floor never shifts later blobs
          if (x < 2 || x >= w - 2 || y < 0 || y >= floor) continue;
          const i = y * w + x, cur = MATERIALS[mat[i]];
          if (!mat[i] || prot[i] || !cur) continue;
          if (p2 || (p4 && id !== 'ember') ? !(bio.hosts[id] ? bio.hosts[id].includes(cur.id) : cur.cls === 'stone') : p1 ? !hostOk(id, cur) : (cur.cls !== 'soil' && cur.cls !== 'stone')) continue;
          if ((y - surface[x]) / 4 < from * 0.999) continue;
          if (pass) mat[i] = mi;
        }
      }
    }
  }

  // --- caves (home: from 9 m; karst from 3 m and denser)
  for (let y = 0; y < h - BEDROCK_ROWS; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (!mat[i] || prot[i] || (y - surface[x]) / 4 <= bio.caves.from) continue;
    if (noise2(seed + 6, bio.caves.sx ? x / bio.caves.sx : x, y, 22) * 0.7 + noise2(seed + 7, bio.caves.sx ? x / bio.caves.sx : x, y, 7) * 0.3 > bio.caves.thr) { mat[i] = 0; den[i] = 0; }
  }

  // --- magma pockets (genVersion 5 only): small static blobs of non-diggable molten rock from 120 m (volcanic 90 m), generated per 10 m band with their own rng
  // (so a deeper mine keeps its upper part) and consumed identically whatever h is. They only replace solid rock: never a cave, never protected ground.
  if (genVersion >= 5) {
    const mg = MAT_INDEX.magma, from = bio.hot ? HEAT.magmaFromHot : HEAT.magmaFrom, maxM = (floor - SURFACE_ROW) / 4 + 2;
    for (let band = Math.floor(from / BAND_M); band * BAND_M < maxM; band++) {
      const bf = Math.max(from, band * BAND_M), bt = (band + 1) * BAND_M;
      const rng = mulberry32((seed ^ Math.imul(mg + 1, 0x9E3779B1) ^ Math.imul(band + 1, 0x85EBCA6B)) >>> 0);
      const want = (w - 4) * (bt - bf) * 4 * 0.009 / 28;       // about 2 pockets per 10 m band in a 160 cell mine
      const n = Math.floor(want) + (rng() < want - Math.floor(want) ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const cx = 8 + rng() * (w - 16), cy = SURFACE_ROW + (bf + rng() * (bt - bf)) * 4, r = 2 + rng() * 2, squash = 0.75 + rng() * 0.5;
        const rx = r * squash, ry = r / squash;
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (q > 1) continue;
          const pass = rng() < 0.98 - q * 0.25;
          if (x < 2 || x >= w - 2 || y < 0 || y >= floor || !pass || (y - surface[x]) / 4 < from) continue;
          const i = y * w + x, cur = MATERIALS[mat[i]];
          if (!mat[i] || prot[i] || !cur || (cur.cls !== 'stone' && cur.cls !== 'gem' && cur.cls !== 'ore')) continue;
          mat[i] = mg; den[i] = 255;
        }
      }
    }
  }

  // --- geodes and kimberlite pipes (pinned per-mine counts, genVersion 5): placed last so a geode's shell overwrites cave air. No features = nothing here, the mine is exactly the plain v5 mine.
  if (genVersion >= 5 && features && (features.geodes > 0 || features.pipes > 0)) placeFeatures({ mat, den, prot, w, h, seed, floor, features });

  // --- treasure chamber (genVersion 5, pinned per mine in state.mine.chamber = {x, y}): Ancient Stone shell, empty room, protected chest. After the features, before settling. No chamber = nothing here.
  let treasure = null;
  if (genVersion >= 5 && chamber && Number.isFinite(chamber.x) && Number.isFinite(chamber.y)) treasure = placeChamber({ mat, den, prot, w, floor, chamber: { x: Math.round(chamber.x), y: Math.round(chamber.y) } });

  // --- settle granular cells straight down so nothing collapses at start
  for (let y = h - 2; y >= 0; y--) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!GRANULAR[mat[i]] || mat[i + w]) continue;
    let j = i + w;
    while (j + w < w * h && !mat[j + w]) j += w;
    mat[j] = mat[i]; den[j] = den[i]; mat[i] = 0; den[i] = 0;
  }

  // --- loose sand (desert): keep settling with the sand simulation's own rules until nothing would move, so the first sand tick is quiet.
  // The surface line follows (a dune edge may slump by a cell).
  if (bio.stable) {
    settleAll(mat, den, prot, w, h);
    for (let x = 0; x < w; x++) { let y = 0; while (y < h - 1 && !mat[y * w + x]) y++; surface[x] = y; }
  }

  // --- trees: 3-5 on the surface, away from the shop area, spaced >= 10 cells (a wider mine gets proportionally more). The desert's
  // trees are plants (cactus / dead shrub, `kind`): the same slot, the axe fells them for nothing.
  const trees = [], trng = mulberry32(seed ^ 0x7ee5), wide = w / 160;
  let want = bio.trees[0] + Math.floor(trng() * bio.trees[1]);
  if (wide > 1) want = Math.round(want * wide);
  for (let tries = 0; tries < 80 * wide && trees.length < want; tries++) {
    const x = 8 + Math.floor(trng() * (w - 16));
    if (x > flat0 - 6 && x < flat1 + 6) continue;
    if (trees.some(t => Math.abs(t.x - x) < 10)) continue;
    const tr = { x, y: surface[x] };
    if (bio.plants) tr.kind = bio.plants[(x * 7 + (seed & 255)) % bio.plants.length];
    trees.push(tr);
  }
  trees.sort((a, b) => a.x - b.x);

  return { w, h, mat, den, build, prot, surface, trees, shop, chest, biome: bio.id, treasure };
}

/** Move granular cells exactly like sandStep (straight down, else diagonally past a free side cell) until none can move. */
function settleAll(mat, den, prot, w, h) {
  const gr = (m) => GRANULAR[m] === 1;
  for (let pass = 0; pass < 4000; pass++) {
    let moved = 0;
    for (let y = h - 2; y >= 0; y--) for (let x = 0; x < w; x++) {
      const i = y * w + x, m = mat[i];
      if (!m || !gr(m) || prot[i]) continue;
      let j = i + w;
      if (mat[j]) {
        if (x + 1 > 1 && x + 1 < w - 2 && !mat[j + 1] && !mat[i + 1]) j += 1;
        else if (x - 1 > 1 && x - 1 < w - 2 && !mat[j - 1] && !mat[i - 1]) j -= 1;
        else continue;
      }
      mat[j] = m; den[j] = den[i]; mat[i] = 0; den[i] = 0; moved++;
    }
    if (!moved) return;
  }
}

/** FNV-1a checksum for determinism tests. */
export function checksum(arr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < arr.length; i++) h = Math.imul(h ^ arr[i], 16777619) >>> 0;
  return h;
}

/** Count cells of material id (name) in a generated field. */
export function countMat(field, id) {
  const m = MAT_INDEX[id]; let n = 0;
  for (let i = 0; i < field.mat.length; i++) if (field.mat[i] === m) n++;
  return n;
}
