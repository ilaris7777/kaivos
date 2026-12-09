// Generator v6 (GEN_VERSION 6 since chunk 4).
// The v5 passes made ROW-LOCAL: every pass is a pure function of (seed, pinned options, x, y) or of per-band specs. No pass reads `h` except to clip at the
// floor (bedrock rows), so generateRows(opts, y0, y1) can fill any row range into existing arrays and a mine can be deepened in place: copy the old rows,
// generate only the new ones (mine.js deepen). Rows above the floor are byte-identical whatever h is.
//  - base layers / caves: per cell.   - veins / magma: per 10 m band, each blob replays its band rng in full (also its clipped cells), only writes inside [y0, y1).
//  - granular settling: straight down inside the fixed window rows 0..SETTLE_END (granular layers end at 15 m), the window's bottom edge counts as support.
//  - zones (chunk 2): opts.zones = the pinned list of zone kinds ([] = all home, undefined = the old single-biome mine). model/zones.js plans blobs per 50 m band
//    (a function of (seed, w, zones, band)); base layers, biome veins (only inside their zone), caves and magma follow the zone of each cell. Granular zone layers
//    (red sand, ash, wet gravel) stay quiet: a cave is never carved in or right next to / below a granular cell, so no sand can fall on the first tick.
// Find quality (chunk 3b): opts.deposits = the pinned deposit plan { [mineral index]: { tier, affixes } } of a new mine. Affix passes use their own salts and only multiply counts / shift
// ranges, so an empty plan is byte-identical to before: Runsas (amount), Paksu (size draw), Pinnallinen (window start), Syvä (deep bonus), Jättisuonet / Kerrostuma (extra blobs of an own
// rng per 50 / 100 m band), Emäsuoni taattu (an extra lode), Rajaton (extra pass in home rock / past the zone override), Alkemia (opts.halo: a 1-cell halo of the mineral id).
// Not in this skeleton (later chunks): rarity windows, geodes / pipes, treasure chamber, desert diagonal settling.
import { MATERIALS, MAT_INDEX, VEINS } from '../data/materials.js';
import { mulberry32, noise2, hash32 } from '../../shared/rng.js';
import { biomeOf, BIOMES, HOT_TOP } from '../data/biomes.js';
import { HEAT } from '../data/heat.js';
import { createZonePlan, zoneMap, normZones, strHash, ZONE_REACH_M, ZONE_REACH7_M, zoneVer } from './zones.js';
import { DEPTH6, SIZE_MAX, SIZE_ES2, drawSizeP, sizeEs2, depth6Band, deepOreBand, magmaMul, LODE, windowStart } from '../data/depth6.js';
import { planLode, lodesFor, LODE_BAND_ROWS, pipeSpecs6, placePipes, geodesOfBand, carveGeode, signatureAt, zoneSignatureAt, guaranteedLodes, coresIn, placeCores, coreLodes } from './gen6deep.js';
import { affixValues, pinnallinenShift, amountMul, RAJATON_DENSITY, SIGNATURE } from '../../map/data/quality.js';
import { SURFACE_ROW, SHOP_W, BEDROCK_ROWS, candidates, layerTop, boostOf, needsUnlock, PHASE1, PHASE2, PHASE4, PHASE5, hostOk, BAND_M } from './gen.js';

export const SETTLE_END = 160;       // rows 0..159: where granular cells may fall (sand / gravel exist above ~100 rows)
const GV = 6;
const GRAN = new Uint8Array(MATERIALS.map((m) => (m.granular ? 1 : 0)));
const RANK = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4 };
const MAX_BLOB = 16;                 // generous bound (rows) for how far a magma blob reaches from its centre (vein blobs: r1 * SIZE_MAX, per vein)

/** Surface line, shop and chest of a mine: a function of (seed, w) only. */
export function layout6(seed, w) {
  const shopX0 = (w >> 1) - (SHOP_W >> 1), shopX1 = shopX0 + SHOP_W, chestX = shopX1 + 6, flat0 = shopX0 - 7, flat1 = chestX + 5;
  const surface = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const dist = x < flat0 ? flat0 - x : x >= flat1 ? x - flat1 + 1 : 0;
    surface[x] = SURFACE_ROW + Math.round((noise2(seed, x, 0, 40) * 6 - 3) * Math.min(1, dist / 8));
  }
  return { surface, shop: { x0: shopX0, x1: shopX1, y: SURFACE_ROW }, chest: { x: chestX, y: SURFACE_ROW }, flat0, flat1 };
}

/**
 * Fill rows [y0, y1) of the arrays in opts: { seed, w, h, boosts, unlocked, biome, mat, den, prot, surface }. The rows are cleared first, so this can also
 * overwrite old floor rows. y1 is clipped to h. To get the settle pass, the call must cover rows up to SETTLE_END (the initial full generation does).
 */
export function generateRows(opts, y0, y1) {
  const { w, h, mat, den, prot, surface } = opts, seed = opts.seed >>> 0;
  y0 = Math.max(0, y0); y1 = Math.min(h, y1);
  if (y1 <= y0) return;
  const zoned = Array.isArray(opts.zones), zones = zoned ? normZones(opts.zones) : [];
  const bio = zoned ? BIOMES.home : biomeOf(opts.biome || 'home'), boosts = opts.boosts || {}, floor = h - BEDROCK_ROWS;
  mat.fill(0, y0 * w, y1 * w); den.fill(0, y0 * w, y1 * w); prot.fill(0, y0 * w, y1 * w);
  const { flat0, flat1 } = layout6(seed, w);
  const ver = zoneVer(opts.genVersion), reachM = ver >= 7 ? ZONE_REACH7_M : ZONE_REACH_M;      // generator v7: sparse zones with deep variants (the rest of this file is shared with v6)
  const plan = zones.length ? createZonePlan(seed, w, zones, ver) : null, zm = plan ? zoneMap(plan, y0, y1) : null;   // zone code and depth below the zone's top edge per cell
  const kinds = plan ? plan.kinds : [];                                               // zone kinds by zone code - 1: the pinned list, then (v7) the deep variants
  const zbio = [bio].concat(kinds.map((k) => BIOMES[k]));                             // by zone code
  const DV = {};                                                                      // find affixes by mineral id string (only minerals with a deposit in the plan)
  for (const m of Object.keys(opts.deposits || {})) if (MATERIALS[m]) DV[MATERIALS[m].id] = affixValues(opts.deposits[m].tier, opts.deposits[m].affixes);

  // --- base layers, bedrock
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
    const d = y - surface[x];
    if (d < 0) continue;
    const i = y * w + x;
    let id;
    if (y >= floor || x < 2 || x >= w - 2) id = MAT_INDEX.bedrock;
    else {
      const zc = zm ? zm.code[(y - y0) * w + x] : 0;
      const m = (zc ? zm.rel[(y - y0) * w + x] : d) / 4 + (noise2(seed + 8, x, 0, 9) - 0.5) * 1.2;       // inside a zone depth is measured from the zone's top edge
      const c = candidates(m < 0 ? 0 : m, zc ? zbio[zc].zoneLayers : bio.layers, GV);
      if (c.length === 1) id = c[0];
      else {
        const n = noise2(seed + 1 + c[0], x, y, c.includes(MAT_INDEX.granite) ? 40 : 14);
        id = c[Math.min(c.length - 1, Math.max(0, Math.floor((n - 0.25) / 0.5 * c.length)))];
      }
      if (id === MAT_INDEX.basalt && !zc && !bio.layers && d < MATERIALS[id].from * 4) id = MAT_INDEX.granite;
    }
    mat[i] = id; den[i] = 255;
  }

  // --- protected ground under shop and chest (top 4 rows)
  for (let y = Math.max(y0, SURFACE_ROW); y < Math.min(y1, SURFACE_ROW + 4); y++) for (let x = flat0 + 3; x < flat1 - 2; x++) prot[y * w + x] = 1;

  // --- ore veins (blobs). Pass 1 = the ordinary minerals (and, in a one-biome mine, that biome's); in a zoned mine each zone kind then runs a pass of its own minerals
  // (zoneVeins) that only write inside that zone. Every pass replays its blobs per band whatever the row range, so the rows stay row-local.
  const allow = opts.unlocked ? new Set(opts.unlocked.map(Number)) : null, yv1 = Math.min(y1, floor);
  const zoneOverride = {};                       // mineral id -> zone codes whose own pass replaces the ordinary pass there (lead / zinc in karst, ember in volcanic)
  for (let c = 1; c < zbio.length; c++) for (const id of Object.keys(zbio[c].zoneVeins || {}).concat(zbio[c].noVeins || [])) (zoneOverride[id] || (zoneOverride[id] = new Set())).add(c);   // noVeins: an ordinary vein that skips the zone (ember in the permafrost core)
  // spec: { id, bio (host rules), from, to (m, band range / window), rel (window measured from the zone top), code (zone code to write in, 0 = anywhere), mult, salt }
  const runVein = (sp) => {
    const { id, bio: vb, code } = sp, mi = MAT_INDEX[id], def = MATERIALS[mi], vein = VEINS[id], b = boostOf(boosts, id);
    const p2 = PHASE2.has(id), p4 = PHASE4.has(id), p1 = PHASE1.has(id), hostRule = p2 || (p4 && id !== 'ember') || PHASE5.has(id);
    const dv = DV[id], shift = sp.shape && dv && dv.pinnallinen && def.rarity !== 'Common' ? pinnallinenShift(dv.pinnallinen, windowStart(id)) : 0;   // Pinnallinen: the window (and the depth cut and the bands it needs) start `shift` m earlier
    const from = Math.max(0, sp.from - shift), vTo = sp.to, bFrom = (sp.bandFrom != null ? sp.bandFrom : sp.from) - shift, bTo = sp.bandTo != null ? sp.bandTo : vTo, ovr = !code && !(DV[id] && DV[id].mechanic === 'rajaton') && zoneOverride[id];
    if (vTo <= from) return;
    const paksu = dv ? dv.paksu : 1, runsas = dv ? dv.runsas : 0, syva = dv ? dv.syva : 1;
    const r0 = vein.size * 0.35, r1 = vein.size * 0.7, reach = Math.ceil(r1 * SIZE_MAX) + 1, noSize = !!opts.noSizeDraw;
    const blobArea = Math.PI * ((r0 + r1) / 2) ** 2 * 0.6 * (noSize ? 1 : paksu === 1 ? SIZE_ES2 : sizeEs2(paksu));   // the size draw makes the mean blob area x E[s^2]: fewer blobs, the same amount
    const sig = sp.sigOk && dv && (dv.signature === 'jattisuonet' || dv.signature === 'kerrostuma') ? dv.signature : null;
    // one cell of a blob / seam: the host rules, the zone rules and the depth start (shared by the ordinary blobs and the signature shapes)
    const place = (x, y) => {
      if (x < 2 || x >= w - 2 || y < y0 || y >= yv1) return;
      const i = y * w + x, cur = MATERIALS[mat[i]];
      if (!mat[i] || prot[i] || !cur) return;
      if (hostRule ? !(vb.hosts[id] ? vb.hosts[id].includes(cur.id) : cur.cls === 'stone') : p1 ? !hostOk(id, cur) : (cur.cls !== 'soil' && cur.cls !== 'stone')) return;
      if (zm) {
        const zc = zm.code[(y - y0) * w + x];
        if (code ? zc !== code : ovr && ovr.has(zc)) return;
        if (sp.homeOnly && zc) return;
        if (code && sp.rel && (zm.rel[(y - y0) * w + x] / 4 < from * 0.999 || zm.rel[(y - y0) * w + x] / 4 >= vTo)) return;
      }
      if ((!code || !sp.rel) && (y - surface[x]) / 4 < from * 0.999) return;
      mat[i] = mi;
    };
    for (let band = Math.floor(bFrom / BAND_M); band * BAND_M < bTo; band++) {
      const rowTop = SURFACE_ROW + band * BAND_M * 4;
      if (rowTop - reach >= yv1) break;                            // this and every later band lies below the rows being made
      if (rowTop + BAND_M * 4 + reach < y0) continue;               // blobs of this band cannot reach the rows being made
      const bf = Math.max(bFrom, band * BAND_M), bt = Math.min(bTo, (band + 1) * BAND_M);
      if (bt <= bf) continue;
      const fm = sp.shape ? depth6Band(id, bf, bt, shift, syva) * (def.filler ? 1 : deepOreBand(bf, bt, syva)) : 1;   // rarity window x deep bonus x scale x deep ore density (ordinary pass only)
      const sg = sig ? (code ? zoneSignatureAt(seed, mi, sig, band, plan, zoneKindOf(code), sp.rel, from, vTo, w) : signatureAt(seed, mi, sig, band, Math.max(0, windowStart(id) - shift), vTo, w)) : null;     // Jättisuonet / Kerrostuma of this 10 m band
      if (fm <= 0 && !sg) continue;
      const rng = mulberry32((seed ^ Math.imul(mi + 1, 0x9E3779B1) ^ Math.imul(band + 1, 0x85EBCA6B) ^ sp.salt) >>> 0);
      const want = (w - 4) * (bt - bf) * 4 * vein.freq * amountMul(b.freq, runsas) * sp.mult * fm / blobArea;
      const n = fm > 0 ? Math.floor(want) + (rng() < want - Math.floor(want) ? 1 : 0) : 0;
      for (let k = 0; k < n; k++) {
        const cx = 3 + rng() * (w - 6), cy = SURFACE_ROW + (bf + rng() * (bt - bf)) * 4;
        let rx = r0 + rng() * (r1 - r0), ry = r0 + rng() * (r1 - r0);
        if (vein.aspect) { const a = Math.sqrt(vein.aspect); rx *= a; ry /= a; }
        if (!noSize) { const sz = drawSizeP(rng(), rng(), paksu); rx *= sz; ry *= sz; }     // size draw per blob (decision 3)
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (q > 1) continue;
          const pass = rng() < 0.93 - q * 0.3;                       // always consumed: the stream never depends on the row range
          if (pass) place(x, y);
        }
      }
      if (sg) {                                                       // find signature: own rng (salt per mineral and band), consumed per cell whatever the row range
        const prng = mulberry32((seed ^ Math.imul(mi + 1, 0x7F4A7C15) ^ Math.imul(sg.B + 1, 0x9E3779B1) ^ (sig === 'jattisuonet' ? 0x4a6e7 : 0x5ea3b)) >>> 0);
        if (sig === 'jattisuonet') {
          let rx = r0 + prng() * (r1 - r0), ry = r0 + prng() * (r1 - r0);
          if (vein.aspect) { const a = Math.sqrt(vein.aspect); rx *= a; ry /= a; }
          rx *= sg.rm; ry *= sg.rm;
          for (let y = Math.floor(sg.cy - ry); y <= Math.ceil(sg.cy + ry); y++) for (let x = Math.floor(sg.cx - rx); x <= Math.ceil(sg.cx + rx); x++) {
            const q = ((x - sg.cx) / rx) ** 2 + ((y - sg.cy) / ry) ** 2;
            if (q > 1) continue;
            if (prng() < 0.93 - q * 0.3) place(x, y);
          }
        } else {
          for (let x = Math.floor(sg.cx - sg.len / 2); x <= Math.ceil(sg.cx + sg.len / 2); x++) {
            const wob = Math.round(Math.sin(x * 0.11 + sg.phase) * 1.2);
            for (let t = 0; t < sg.thick; t++) { const y = Math.round(sg.cy) + wob + t; if (prng() < 0.96) place(x, y); }
          }
        }
      }
    }
  };
  const ordinaryRan = new Set(), zoneKindOf = (c) => kinds[c - 1];
  for (const id of Object.keys(VEINS)) {
    const mi = MAT_INDEX[id], def = MATERIALS[mi], vein = VEINS[id], b = boostOf(boosts, id);
    const p2 = PHASE2.has(id), p4 = PHASE4.has(id), p1 = PHASE1.has(id);
    if (PHASE5.has(id)) continue;                  // fells-zone minerals only run in their zone pass below
    if (p4 && id !== 'ember' && !bio.veins[id]) continue;
    if (p2 && def.biome && def.biome !== bio.id) continue;
    if (allow && needsUnlock(mi) && !allow.has(mi)) continue;
    const bv = ((p2 || p4) && bio.veins[id]) || {}, vTo = bv.to != null ? bv.to : def.to, vFrom = bv.from != null ? bv.from : id === 'ember' ? (bio.hot || HOT_TOP) : def.from;
    const top = p2 || (p4 && id !== 'ember') ? 0 : layerTop(vFrom, GV);
    const from = Math.max(top, vFrom * (1 - b.depthShift));
    ordinaryRan.add(id);
    runVein({ id, bio, from, to: vTo, code: 0, rel: false, mult: bv.mult || 1, salt: 0, shape: true, sigOk: true });
  }
  for (let c = 1; c < zbio.length; c++) {
    const zb = zbio[c], zd = zb.zoneDepth, salt = Math.imul(strHash(zb.id) | 1, 0x27D4EB2F);
    for (const id of Object.keys(zb.zoneVeins || {})) {
      const mi = MAT_INDEX[id], def = MATERIALS[mi], zv = { ...zb.zoneVeins[id], ...(!zb.deepOf && DEPTH6.override[id] && DEPTH6.override[id].zone) }, b = boostOf(boosts, id);
      if (allow && needsUnlock(mi) && !allow.has(mi)) continue;
      const rel = !zv.abs, from = Math.max(0, (zv.from != null ? zv.from : def.from) * (1 - b.depthShift)), to = zv.to != null ? zv.to : rel ? 999 : def.to;
      // a zone blob has its centre between zoneDepth.from and .to and reaches up to ~17.25 m (ZONE_REACH_M = 18) either way: that bounds the bands a zone-relative pass has to replay
      runVein({ id, bio: zb, from, to, bandFrom: rel ? Math.max(0, zd.from - reachM) : from, bandTo: rel ? zd.to + reachM : to, code: c, rel, mult: zv.mult || 1, salt, sigOk: !ordinaryRan.has(id) });
    }
  }

  // --- mother lodes (emäsuoni, chunk 3): a branching worm of one unlocked Uncommon / Rare / Epic mineral per 50 m band (35 %). The worm is a pure function of its band
  // (confined to the band's rows); only home rock takes it (zone borders clip it), protected ground and non-host cells are skipped like in a vein.
  // Find affix Emäsuoni taattu adds one lode of the deposit's mineral (planGuaranteedLode) after the ordinary ones.
  const paintLode = (L) => {
    if (!L || L.y1 < y0 || L.y0 >= yv1) return;
    for (let n = 0; n < L.idx.length; n++) {
      const key = L.idx[n], y = (key / w) | 0, x = key - y * w;
      if (y < y0 || y >= yv1 || (zm && zm.code[(y - y0) * w + x])) continue;
      const cur = MATERIALS[mat[key]];
      if (!mat[key] || prot[key] || !cur || cur.cls === 'base' || cur.granular || (RANK[cur.rarity] > RANK[L.rarity] && (cur.cls === 'ore' || cur.cls === 'gem'))) continue;   // a lode never overwrites a rarer vein cell
      mat[key] = L.mat;
    }
  };
  {
    const b0 = Math.max(0, Math.floor((y0 - SURFACE_ROW) / LODE_BAND_ROWS)), b1 = Math.floor((yv1 - 1 - SURFACE_ROW) / LODE_BAND_ROWS);
    for (let band = b0; band <= b1; band++) paintLode(planLode(seed, w, band, allow, DEPTH6));
    for (const L of guaranteedLodes(seed, w, opts.deposits, DEPTH6, allow)) paintLode(L);
  }

  // --- Rajaton (find affix, Legendary mechanic): a zone mineral also grows in home rock at 35 % density (an own pass with its own salt, home cells only in a zoned mine)
  for (const id of Object.keys(DV)) {
    if (DV[id].mechanic !== 'rajaton') continue;
    const mi = MAT_INDEX[id], def = MATERIALS[mi], ownerId = def.biome || def.veinBiome;
    if (!ownerId || !VEINS[id] || (allow && needsUnlock(mi) && !allow.has(mi)) || (!zoned && bio.id === ownerId)) continue;       // a mine of that very biome already has it everywhere
    const bv = (BIOMES[ownerId] && BIOMES[ownerId].veins[id]) || {}, ok = PHASE2.has(id) || PHASE4.has(id) || PHASE5.has(id);
    if (!ok) continue;
    runVein({ id, bio: BIOMES.home, from: bv.from != null ? bv.from : def.from, to: bv.to != null ? bv.to : def.to, code: 0, rel: false, mult: RAJATON_DENSITY, salt: 0x2aa1b, shape: false, homeOnly: true });
  }

  if (opts._preCave) return;

  // --- caves (home: from 9 m; a zone has its own style from its top edge: karst denser, volcanic stretched sideways)
  // In a zoned mine nothing is carved in, beside or below a granular cell (red sand, ash, wet gravel), so granular layers stay quiet on the first sand tick.
  const guard = !!zm;
  // row y0-1 is not ours: its granularity comes from the generator (base layers + veins, scratch arrays), never from the live array. Granular cells are never carved, so pre- and post-cave agree.
  let g0 = null;
  if (guard && y0 > 0 && !opts._preCave) {
    const sm = new Uint8Array(w * y0), sd = new Uint8Array(w * y0), sp = new Uint8Array(w * y0);
    generateRows({ ...opts, mat: sm, den: sd, prot: sp, _preCave: true }, y0 - 1, y0);
    g0 = new Uint8Array(w); for (let x = 0; x < w; x++) g0[x] = GRAN[sm[(y0 - 1) * w + x]];
  }
  for (let y = y0; y < Math.min(y1, floor); y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (!mat[i] || prot[i]) continue;
    const zc = zm ? zm.code[(y - y0) * w + x] : 0, cv = zc ? zbio[zc].zoneCaves : bio.caves;
    if ((zc ? zm.rel[(y - y0) * w + x] : y - surface[x]) / 4 <= cv.from) continue;
    const cn = noise2(seed + 6, cv.sx ? x / cv.sx : x, y, 22) * 0.7 + noise2(seed + 7, cv.sx ? x / cv.sx : x, y, 7) * 0.3;
    if (cn > cv.thr) {
      if (guard && (GRAN[mat[i]] || GRAN[mat[i - 1]] || GRAN[mat[i + 1]] || (y === y0 ? g0 && (g0[x - 1] || g0[x] || g0[x + 1]) : GRAN[mat[i - w - 1]] || GRAN[mat[i - w]] || GRAN[mat[i - w + 1]]))) continue;
      mat[i] = 0; den[i] = 0;
    } else if (cv.lining && cn > cv.thr - cv.lining.band && MATERIALS[mat[i]].cls === 'stone' && !MATERIALS[mat[i]].granular) {
      // crystal lining (deep karst): the rim of a cave, the noise band just under its threshold, turns into quartz / fluorite / amethyst / marble (unlocked ones only). Per-cell noise and hash only, so it stays row-local.
      const li = cv.lining;
      if (hash32(seed + 0x3c71, x, y) / 4294967296 < li.chance) {
        const ok = li.kinds.filter((k) => !(allow && needsUnlock(MAT_INDEX[k.id]) && !allow.has(MAT_INDEX[k.id])));
        let tot = 0; for (const k of ok) tot += k.w;
        const r = noise2(seed + 9, x, y, 5) * tot;                                    // clusters of one crystal kind
        let acc = 0; for (const k of ok) { acc += k.w; if (r < acc || k === ok[ok.length - 1]) { mat[i] = MAT_INDEX[k.id]; break; } }
      }
    }
  }

  // --- magma pockets (from 120 m, volcanic 90 m): replace solid rock only
  {
    const mg = MAT_INDEX.magma, hotC = zones.indexOf('volcanic') + 1, from = bio.hot || hotC ? HEAT.magmaFromHot : HEAT.magmaFrom;   // a volcanic zone is hot ground: its pockets start earlier
    for (let band = Math.floor(from / BAND_M); ; band++) {
      const rowTop = SURFACE_ROW + band * BAND_M * 4;
      if (rowTop - MAX_BLOB >= yv1) break;
      if (rowTop + BAND_M * 4 + MAX_BLOB < y0) continue;
      const bf = Math.max(from, band * BAND_M), bt = (band + 1) * BAND_M;
      const rng = mulberry32((seed ^ Math.imul(mg + 1, 0x9E3779B1) ^ Math.imul(band + 1, 0x85EBCA6B)) >>> 0);
      const want = (w - 4) * (bt - bf) * 4 * 0.009 / 28 * magmaMul((bf + bt) / 2);     // more pockets with depth: x(1 + (d - 120) / 200)
      const n = Math.floor(want) + (rng() < want - Math.floor(want) ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const cx = 8 + rng() * (w - 16), cy = SURFACE_ROW + (bf + rng() * (bt - bf)) * 4, r = 2 + rng() * 2, squash = 0.75 + rng() * 0.5;
        const rx = r * squash, ry = r / squash;
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (q > 1) continue;
          const pass = rng() < 0.98 - q * 0.25;
          if (x < 2 || x >= w - 2 || y < y0 || y >= yv1 || !pass || (y - surface[x]) / 4 < from) continue;
          if (hotC && !bio.hot && zm.code[(y - y0) * w + x] !== hotC && (y - surface[x]) / 4 < HEAT.magmaFrom) continue;
          if (zm && zbio[zm.code[(y - y0) * w + x]].noMagma) continue;                   // the permafrost core of a deep fells zone has no magma
          const i = y * w + x, cur = MATERIALS[mat[i]];
          if (!mat[i] || prot[i] || !cur || (cur.cls !== 'stone' && cur.cls !== 'gem' && cur.cls !== 'ore')) continue;
          mat[i] = mg; den[i] = 255;
        }
      }
    }
  }

  // --- deep structures (chunk 3): pipes under volcanic zones (kimberlite, diamond pockets) and geodes per 100 m band, unbounded in depth. Placed after the caves and magma
  // like v5. opts.structures === false skips both (tests that compare mineral amounts).
  if (opts.structures !== false) {
    let pipes = pipeSpecs6(seed, w, zones, ver);
    if (opts.features) pipes = pipes.slice(0, Math.max(0, Math.min(2, opts.features.pipes | 0)));   // a new v6 mine pins how many of its volcanic pipes exist (the 35 % roll per pipe claim); null = all (old dev6 mines)
    const geodeCount = opts.features ? opts.features.geodes | 0 : 0;   // pinned geode finds (old dev6 mines without features: 0)
    placePipes(pipes, { mat, prot, w, y0, y1: yv1 });
    const cores = plan ? coresIn(plan, y0, yv1) : [];
    if (cores.length) placeCores(cores, { mat, den, prot, w, y0, y1: yv1 });   // chunk 9: the meteorite core of every crater zone (after the caves, so they never cut it)
    const G0 = Math.max(0, Math.floor((y0 - 14 - SURFACE_ROW) / 400)), G1 = Math.floor((yv1 + 14 - SURFACE_ROW) / 400);
    let keep = null;   // the cells of the cores and their shells: a geode never carves them
    if (cores.length) { keep = new Set(); for (const { core } of cores) for (const [x, y] of core.cells) keep.add(y * w + x); }
    for (let band = G0; band <= G1; band++) for (const g of geodesOfBand(seed, w, band, plan, pipes, geodeCount)) carveGeode(g, seed, { mat, den, prot, w, y0, y1: yv1, keep });
  }

  // --- settle granular cells straight down inside the fixed window (only when this call covers its bottom)
  const end = Math.min(SETTLE_END, floor);
  if (y0 < end && y1 >= end) {
    for (let y = end - 2; y >= y0; y--) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!MATERIALS[mat[i]] || !MATERIALS[mat[i]].granular || mat[i + w]) continue;
      let j = i + w;
      while (j + w < end * w && !mat[j + w]) j += w;
      mat[j] = mat[i]; den[j] = den[i]; mat[i] = 0; den[i] = 0;
    }
  }

  // --- Alkemia (find affix, Mythic rule): opts.halo (Uint8Array w * h) gets the mineral index on every ordinary rock cell next to a cell of the mineral; the poor ore it drops is a runtime line (chunk 6b)
  if (opts.halo) {
    const hl = opts.halo, h0 = Math.max(0, y0 - 1); hl.fill(0, h0 * w, y1 * w);   // row y0 - 1 looks at row y0: recompute it too, so a split / deepened generation matches a whole one
    const alk = Object.keys(DV).filter((id) => DV[id].rule === 'alkemia').map((id) => MAT_INDEX[id]);
    if (alk.length) for (let y = h0; y < y1; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, cur = MATERIALS[mat[i]];
      if (!mat[i] || !cur || (cur.cls !== 'stone' && cur.cls !== 'soil') || cur.granular || prot[i]) continue;   // granular cells (sand, gravel) refill by falling: no halo (runtime only)
      for (const m of alk) if (mat[i - 1] === m || mat[i + 1] === m || (y > 0 && mat[i - w] === m) || (y + 1 < h && mat[i + w] === m)) { hl[i] = m; break; }
    }
  }
}

/** Trees of a mine: a function of (seed, w, surface) only (same rules as v5). */
function plantTrees(seed, w, surface, bio, flat0, flat1) {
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
  return trees.sort((a, b) => a.x - b.x);
}

/** Full v6 (dev) mine, same result shape as generate(). */
export function generate6({ seed = 1, w = 160, h = 240, boosts = {}, unlocked, biome = 'home', zones, noSizeDraw, structures, deposits, features, genVersion = 6 } = {}) {
  seed = seed >>> 0;
  const zoned = Array.isArray(zones), list = zoned ? normZones(zones) : null, bio = zoned ? BIOMES.home : biomeOf(biome);   // a zoned mine is home rock with zones in it
  const mat = new Uint8Array(w * h), den = new Uint8Array(w * h), build = new Uint8Array(w * h), prot = new Uint8Array(w * h);
  const { surface, shop, chest, flat0, flat1 } = layout6(seed, w);
  const wantHalo = Object.keys(deposits || {}).some((m) => (deposits[m].affixes || []).includes('alkemia')), halo = wantHalo ? new Uint8Array(w * h) : null;
  generateRows({ seed, w, h, boosts, unlocked, biome: bio.id, zones: list || undefined, genVersion, mat, den, prot, surface, noSizeDraw, structures, deposits, features, halo }, 0, h);
  const allow = unlocked ? new Set(unlocked.map(Number)) : null, lodes = lodesFor(seed, w, h, h - BEDROCK_ROWS, allow, DEPTH6, guaranteedLodes(seed, w, deposits, DEPTH6, allow).concat(list && list.length && structures !== false ? coreLodes(seed, w, list, zoneVer(genVersion), h - BEDROCK_ROWS) : []));
  return { w, h, mat, den, build, prot, surface, trees: plantTrees(seed, w, surface, bio, flat0, flat1), shop, chest, biome: bio.id, zones: list, treasure: null, lodes, halo };
}
