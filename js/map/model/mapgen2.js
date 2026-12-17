// Kartta 2 (K3): the continent generator of map code 3 ("Manner", v2). Pure and deterministic per seed; one pass, not layers.
// What it does (plan section 1 / 5 K3):
//  * terrain from the recipe's thresholds (lake / mountain noise, forest / hill shares);
//  * biome regions = jittered Voronoi cells (site at the cell centre) picked by the recipe's weights (scarce biomes: none inside `inner`); river = the shore hexes of a cell (hexes within 2 of a lake,
//    d >= 8), crater = a disc of radius 3 around the site (d >= 14);
//  * every find type of the classic map plus the reserved ones (workshop, mineralCache, river and crater sites), rolled per hex with the recipe's density and placement style
//    (scatter / cluster / veins);
//  * the guarantees of section 1 + the K1/K2 review notes, placed AFTER the rolls on free reachable hexes (a per-seed plan, built once: forced biome regions first, then the finds);
//  * find quality (dv): the distance table shifted by the recipe's qualityShift, plus the lifts of guarantee 7;
//  * per-world caches (cells, terrain, the finished hexes), so hexOf is a Map lookup after warm-up.
// The hex has exactly the shape of the classic map: { terrain, passable, biome, disc } (frozen: it is shared by the cache).
// Registers itself as map code 3 at module load (main.js and the tests that need it import this file; mapApi.js does not, so the K1 fallback tests stay valid).
// FROZEN with js/map/data/mapv2.js and recipe.js once it ships (plan section 2): change nothing in place; a new content version = a new map code.
import { hash32, noise2 } from '../../shared/rng.js';
import { TERR, PASS, STRETCH, hash01, D0, dist, nk, ringW, RARITIES, freeze, MID_DEPOSITS, makeVein, maskOfS, chanceOf, pickMatS, biomeDepositS } from './mapgenShared.js';
import { MAT_INDEX } from '../../mine/data/materials.js';
import { DEPOSIT_MATS_ANY, TOWER_RADIUS, RELIC_MIN_D, CHANCE2 } from '../data/discoveries.js';
import { DIST_TABLE, GUARANTEES } from '../data/quality.js';
import { RELICS } from '../data/relics.js';
import { BIOMES_V2, BASE_CHANCE, BIOME_PLACEMENT } from '../data/mapv2.js';
import { worldRecipe } from './recipe.js';
import { registerMapGenerator } from './mapApi.js';
import { DIRS, line } from './hex.js';

// ---------- constants (frozen with the generator) ----------
const MIN_D = { geode: 12, pipe: 12, relic: RELIC_MIN_D, tower: 3, drill: 3, ancientMap: 9, abandoned: 8, cache: 10, workshop: 8, mineralCache: 8, leadZinc: 3 };
const SITE_MIN_D = 6, RIVER_MIN_D = BIOME_PLACEMENT.river.minD, CRATER_MIN_D = BIOME_PLACEMENT.crater.minD, CRATER_R = BIOME_PLACEMENT.crater.radius, RIVER_W = BIOME_PLACEMENT.river.width;
const SCARCE_WEIGHT = 1;                    // the weight a scarce biome has outside the inner zone
const REGION_RADIUS = 2;                    // a forced biome site gets a region this wide around it
const REACH_MAIN = 50, REACH_FAR = 50;      // reachability radius of the guarantee search (a walk that stays within 50 of home; one fixed number keeps the plan a pure function of the seed)
const BIOME_BY = 45;                        // guarantee 6: every biome has a reachable site by this distance
const QDV = 4;                              // dv: one unit of recipe.qualityShift moves the quality table by this many hexes of distance
const CACHE_LO = 9;
export { MID_DEPOSITS };
/** Fewer hexes are passable than on the classic map (the stretch above), so every find chance is lifted by this factor: the finds per area stay near the classic numbers. */
const FIND_BOOST = 1.3;

// ---------- worlds (per seed) ----------
const worlds = new Map();
function world(seed) {
  seed >>>= 0;
  let W = worlds.get(seed);
  if (W) return W;
  const rc = worldRecipe(seed, 3);
  W = { seed, rc, S: hash32(seed, 0x6d32, 3), terr: new Map(), cells: new Map(), cache: new Map(), ov: new Map(), carve: new Set(), reachC: new Map(), plan: null,
    sinv: 0, vein: null, scarce: new Set(rc.scarce), ctr: { carved: 0, forced: 0 } };
  W.vein = makeVein(W.S);
  if (worlds.size > 12) worlds.clear();
  worlds.set(seed, W);
  return W;
}

// ---------- terrain ----------
function terrainCode(W, q, r) {
  const k = nk(q, r), c = W.terr.get(k);
  if (c !== undefined) return c;
  let t = 0;
  if (D0(q, r) > 1) {
    const T = W.rc.terrain, S = W.S;
    if (STRETCH(noise2(S ^ 0x51ed, q, r, 3.2)) < T.lake) t = 3;
    else if (STRETCH(noise2(S ^ 0x9e37, q + 100, r - 50, 4.5)) > T.mountain) t = 4;
    else { const x = noise2(S ^ 0x7777, q - 30, r + 70, 3); t = x > 1 - T.hill ? 2 : x < T.forest ? 1 : 0; }
  }
  W.terr.set(k, t);
  return t;
}
/** Terrain code with the carved corridors (the rare fallback that makes a guarantee reachable). */
const terr = (W, q, r) => { const t = terrainCode(W, q, r); return t >= 3 && W.carve.size && W.carve.has(nk(q, r)) ? 0 : t; };
const isLake = (W, q, r) => terrainCode(W, q, r) === 3;
function nearLake(W, q, r, w) {
  for (let dq = -w; dq <= w; dq++) for (let dr = Math.max(-w, -dq - w); dr <= Math.min(w, -dq + w); dr++) if (isLake(W, q + dq, r + dr)) return true;
  return false;
}
const isShore = (W, q, r) => terr(W, q, r) < 3 && D0(q, r) >= RIVER_MIN_D && nearLake(W, q, r, RIVER_W);

// ---------- biome cells (jittered Voronoi) ----------
const ck = (a, b) => (a + 4096) * 8192 + (b + 4096);
function cell(W, a, b) {
  const key = ck(a, b);
  let c = W.cells.get(key);
  if (c) return c;
  const rc = W.rc, s = rc.cell, j = Math.floor(s / 3), S = W.S;
  const home = a === 0 && b === 0;
  const cq = home ? 0 : a * s + (hash32(S, a * 7 + 1, b * 13 + 5) % (2 * j + 1)) - j, cr = home ? 0 : b * s + (hash32(S, a * 11 + 3, b * 5 + 9) % (2 * j + 1)) - j;
  c = { a, b, cq, cr, biome: 'home', site: null };
  W.cells.set(key, c);                                    // set before the scans below (a river scan asks for the cells around it)
  const dc = D0(cq, cr);
  if (dc >= 5 && hash01(S, a * 131 + 7, b * 97 + 3) >= rc.homeShare) {
    const wt = []; let tot = 0;
    for (const b2 of BIOMES_V2) {
      let w = rc.biomeW[b2];
      if (w === 0 && W.scarce.has(b2)) w = dc >= rc.inner ? SCARCE_WEIGHT : 0;
      if (b2 === 'crater' && dc < CRATER_MIN_D) w = 0;
      if (b2 === 'river' && dc < RIVER_MIN_D) w = 0;
      wt.push(w); tot += w;
    }
    if (tot > 0) {
      let x = hash01(S, a * 151 + 11, b * 61 + 17) * tot, pick = null;
      for (let i = 0; i < wt.length; i++) { if (x < wt[i]) { pick = BIOMES_V2[i]; break; } x -= wt[i]; }
      if (pick) {
        const site = cellSite(W, c, pick);
        if (site) { c.biome = pick; c.site = site; }
      }
    }
  }
  return c;
}
/** The site of a cell of biome `b`, or null (the cell then stays home): the centre hex or the nearest passable hex within 2 of it; river: the shore hex nearest the centre. */
function cellSite(W, c, b) {
  const minD = W.scarce.has(b) ? Math.max(W.rc.inner, SITE_MIN_D) : b === 'river' ? RIVER_MIN_D : b === 'crater' ? CRATER_MIN_D : SITE_MIN_D;
  const ok = (q, r) => terr(W, q, r) < 3 && D0(q, r) >= minD;
  if (b === 'river') {
    const R = W.rc.cell + 1; let best = null, bd = 1e9;
    for (let dq = -R; dq <= R; dq++) for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) {
      const q = c.cq + dq, r = c.cr + dr;
      if (!ok(q, r) || !isShore(W, q, r) || nearestCellIs(W, q, r, c) === false) continue;
      const d = dist(q, r, c.cq, c.cr);
      if (d < bd || (d === bd && (q < best.q || (q === best.q && r < best.r)))) { bd = d; best = { q, r }; }
    }
    return best;
  }
  for (let d = 0; d <= 2; d++) {
    const cand = d === 0 ? [{ q: c.cq, r: c.cr }] : ringAround(c.cq, c.cr, d);
    for (const h of cand) if (ok(h.q, h.r)) return { q: h.q, r: h.r };
  }
  return null;
}
function ringAround(q, r, d) {
  const out = [];
  let cq = q + DIRS[4][0] * d, cr = r + DIRS[4][1] * d;
  for (let i = 0; i < 6; i++) for (let j = 0; j < d; j++) { out.push({ q: cq, r: cr }); cq += DIRS[i][0]; cr += DIRS[i][1]; }
  return out;
}
/** The Voronoi cell of a hex (the warped distance to the jittered cell centres), among the 3 x 3 cells around it. `skip` = a cell whose biome is not decided yet (no recursion): compared by position only. */
function nearestCellIs(W, q, r, c) { const n = nearestCell(W, q, r); return n.a === c.a && n.b === c.b; }
function nearestCell(W, q, r) {
  const s = W.rc.cell, S = W.S;
  const wq = q + (noise2(S ^ 0x3a1, q, r, 5) - 0.5) * 3, wr = r + (noise2(S ^ 0x3a2, q + 40, r - 40, 5) - 0.5) * 3;
  const a0 = Math.round(q / s), b0 = Math.round(r / s);
  let best = null, bd = 1e9;
  for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) {
    const key = ck(a, b);
    let c = W.cells.get(key);
    if (!c) c = cellPos(W, a, b);
    const d = dist(wq, wr, c.cq, c.cr);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
/** The position of a cell without deciding its biome (used while a river cell scans its own area). */
function cellPos(W, a, b) {
  const s = W.rc.cell, j = Math.floor(s / 3), S = W.S, home = a === 0 && b === 0;
  return { a, b, cq: home ? 0 : a * s + (hash32(S, a * 7 + 1, b * 13 + 5) % (2 * j + 1)) - j, cr: home ? 0 : b * s + (hash32(S, a * 11 + 3, b * 5 + 9) % (2 * j + 1)) - j, biome: 'home', site: null, pending: true };
}
let siteHit = null;                          // set by rawBiome: the biome of the natural site on this hex, or null
/** The biome of a hex from the cells alone (no plan overrides). */
function rawBiome(W, q, r) {
  siteHit = null;
  const d0 = D0(q, r);
  if (d0 < 5) return 'home';
  const s = W.rc.cell, S = W.S;
  const wq = q + (noise2(S ^ 0x3a1, q, r, 5) - 0.5) * 3, wr = r + (noise2(S ^ 0x3a2, q + 40, r - 40, 5) - 0.5) * 3;
  const a0 = Math.round(q / s), b0 = Math.round(r / s);
  let best = null, bd = 1e9, crater = false;
  for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) {
    const c = cell(W, a, b);
    if (c.site) {
      if (c.site.q === q && c.site.r === r) { siteHit = c.biome; return c.biome; }
      if (c.biome === 'crater' && dist(c.site.q, c.site.r, q, r) <= CRATER_R) crater = true;
    }
    const d = dist(wq, wr, c.cq, c.cr);
    if (d < bd) { bd = d; best = c; }
  }
  let b = crater ? 'crater' : best.biome;
  if (b === 'home' || (b === 'crater' && !crater)) return 'home';
  if (b === 'river' && !isShore(W, q, r)) return 'home';
  return d0 < W.rc.inner && W.scarce.has(b) ? 'home' : b;           // a scarce biome never shows inside the inner zone
}
function biomeAt(W, q, r) {
  const o = W.ov.size ? W.ov.get(nk(q, r)) : undefined;
  if (o && o.biome) return o.biome;
  return rawBiome(W, q, r);
}

// ---------- rolls ----------
const maskOf = (W, q, r, style) => maskOfS(W.S, W.vein, q, r, style);
const pickMat = (W, q, r, d, salt) => pickMatS(W.S, q, r, d, salt);
const biomeDeposit = (W, q, r, d, biome) => biomeDepositS(W.S, q, r, d, biome);
/** The kind of a rolled gear cache: heat within 2 of a volcanic hex, cold within 3 of a fells hex, otherwise the hex hash. */
function cacheKind(W, q, r) {
  let cold = false;
  for (let dq = -3; dq <= 3; dq++) for (let dr = Math.max(-3, -dq - 3); dr <= Math.min(3, -dq + 3); dr++) {
    const b = biomeAt(W, q + dq, r + dr), ad = (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
    if (b === 'volcanic' && ad <= 2) return 'heat';
    if (b === 'fells') cold = true;
  }
  return cold ? 'cold' : hash32(W.S, q * 43 + 5, r * 47 + 19) & 1 ? 'cold' : 'heat';
}
function rollDisc(W, q, r, d, tcode, biome) {
  const rc = W.rc, den = rc.density, S = W.S;
  const md = maskOf(W, q, r, rc.style.deposit), ms = rc.style.special === rc.style.deposit ? md : maskOf(W, q, r, rc.style.special);
  const x = hash01(S, q * 2 + 1, r * 2 + 7);
  let acc = 0;
  const ch = (base, dens, m) => chanceOf(base, FIND_BOOST, dens, m);
  acc += ch(BASE_CHANCE.deposit, den.deposit, md);
  if (x < acc) return { type: 'deposit', mat: pickMat(W, q, r, d, 0), w: ringW(d) };
  if (d >= MIN_D.leadZinc) {
    acc += ch(CHANCE2.leadZinc * (tcode === 2 ? 2 : 1), den.deposit, md);
    if (x < acc) return { type: 'deposit', mat: MAT_INDEX[DEPOSIT_MATS_ANY[hash32(S, q - 13000, r) % DEPOSIT_MATS_ANY.length]], w: ringW(d) };
  }
  if (d >= MIN_D.relic) { acc += ch(BASE_CHANCE.relic, den.relic, ms); if (x < acc) return { type: 'relic', id: RELICS[hash32(S, q - 9000, r) % RELICS.length].id }; }
  if (d >= MIN_D.tower) { acc += ch(BASE_CHANCE.tower, den.tower, ms); if (x < acc) return { type: 'tower', radius: TOWER_RADIUS }; }
  if (d >= MIN_D.drill) { acc += ch(BASE_CHANCE.drill, den.drill, ms); if (x < acc) return { type: 'drill' }; }
  if (d >= MIN_D.geode) { acc += ch(BASE_CHANCE.geode, den.geode, ms); if (x < acc) return { type: 'special', kind: 'geode' }; }
  if (d >= MIN_D.pipe && biome === 'volcanic') { acc += ch(BASE_CHANCE.pipe, den.pipe, ms); if (x < acc) return { type: 'special', kind: 'pipe' }; }
  if (d >= MIN_D.ancientMap) { acc += ch(BASE_CHANCE.ancientMap, den.ancientMap, ms); if (x < acc) return { type: 'ancientMap' }; }
  if (d >= MIN_D.abandoned) { acc += ch(BASE_CHANCE.abandoned, den.abandoned, ms); if (x < acc) return { type: 'abandoned' }; }
  if (d >= MIN_D.cache) { acc += ch(BASE_CHANCE.cache, den.cache, ms); if (x < acc) return { type: 'cache', kind: cacheKind(W, q, r) }; }
  if (d >= MIN_D.workshop) { acc += ch(BASE_CHANCE.workshop, den.workshop, ms); if (x < acc) return { type: 'workshop' }; }
  if (d >= MIN_D.mineralCache) { acc += ch(BASE_CHANCE.mineralCache, den.mineralCache, ms); if (x < acc) return { type: 'mineralCache' }; }
  if (biome !== 'home' && biome !== 'river' && biome !== 'crater' && hash01(S, q * 3 + 11, r * 5 + 3) < ch(CHANCE2.biomeDeposit, den.deposit, md)) return biomeDeposit(W, q, r, d, biome);
  return null;
}
/** The natural site (a cell's centre hex) on this hex: its biome, or null. */
function siteBiome(W, q, r) {
  const s = W.rc.cell, a0 = Math.round(q / s), b0 = Math.round(r / s);
  for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) { const c = cell(W, a, b); if (c.site && c.site.q === q && c.site.r === r) return c.biome; }
  return null;
}

/** The hex of the world (with the plan's overrides); no caching (the plan builder uses it while it is still changing). */
function compute(W, q, r) {
  const d = D0(q, r);
  if (d === 0) return { terrain: 'plain', passable: true, biome: 'home', disc: null };
  const tc = terr(W, q, r), passable = PASS[tc], o = W.ov.size ? W.ov.get(nk(q, r)) : undefined;
  let biome, site = null;
  if (o && o.biome) biome = o.biome; else { biome = rawBiome(W, q, r); site = siteHit; }
  let disc = null;
  if (passable) disc = o && o.disc ? o.disc : site ? { type: 'biome', biome: site } : rollDisc(W, q, r, d, tc, biome);
  return { terrain: TERR[tc], passable, biome, disc };
}

// ---------- reachability ----------
/** Hexes reachable from home over passable terrain within maxD: { keys: Set, list: [{q, r, d}] sorted by (q, r) }. */
function reach(W, maxD) {
  let R = W.reachC.get(maxD);
  if (R) return R;
  const keys = new Set([nk(0, 0)]), list = [], queue = [[0, 0]];
  for (let i = 0; i < queue.length; i++) {
    const [cq, cr] = queue[i];
    for (let k = 0; k < 6; k++) {
      const q = cq + DIRS[k][0], r = cr + DIRS[k][1], key = nk(q, r);
      if (keys.has(key)) continue;
      const d = D0(q, r);
      if (d > maxD || PASS[terr(W, q, r)] === false) continue;
      keys.add(key); queue.push([q, r]); list.push({ q, r, d });
    }
  }
  list.sort((a, b) => (a.q - b.q) || (a.r - b.r));
  R = { keys, list };
  W.reachC.set(maxD, R);
  return R;
}

// ---------- the plan: the guarantees ----------
const getOv = (W, q, r) => { const k = nk(q, r); let o = W.ov.get(k); if (!o) { o = {}; W.ov.set(k, o); } return o; };
const isFree = (W, h) => { const x = compute(W, h.q, h.r); return x.passable && !x.disc; };
const depositDisc = (W, name, d) => ({ type: 'deposit', mat: MAT_INDEX[name], w: ringW(d) });
/** Candidates of a window, in the hash order of `salt`. */
function ordered(W, list, lo, hi, salt, pred) {
  const out = [];
  for (const h of list) if (h.d >= lo && h.d <= hi && (!pred || pred(h))) out.push({ h, k: hash32(W.S, h.q * 17 + salt, h.r) });
  out.sort((a, b) => a.k - b.k || a.h.q - b.h.q || a.h.r - b.h.r);
  return out.map((x) => x.h);
}
/** Carve a plain corridor from home to a hex at distance d (the last resort when a window has no reachable hex); returns the new reach list. */
function carveTo(W, d, salt) {
  const ringHexes = ringAround(0, 0, Math.max(1, Math.round(d)));
  const t = ringHexes[hash32(W.S, salt, 0x6e1) % ringHexes.length];
  for (const h of line({ q: 0, r: 0 }, t)) if (terrainCode(W, h.q, h.r) >= 3) W.carve.add(nk(h.q, h.r));
  W.ctr.carved++;
  W.reachC.clear();
}
/** The first free reachable hex of a window (hash order); if the window holds no reachable hex a corridor is carved; if none is free the first hex is overridden. */
function pickSpot(W, maxD, lo, hi, salt, pred) {
  for (let tries = 0; tries < 3; tries++) {
    const R = reach(W, maxD);
    const c = ordered(W, R.list, lo, hi, salt, pred);
    for (const h of c) if (isFree(W, h)) return h;
    const nf = c.find((h) => !isSiteOrForced(W, h));                  // a hex with a rolled find: the guarantee replaces it
    if (nf) return nf;
    if (pred) { const c2 = ordered(W, R.list, lo, hi + 4, salt, pred).filter((h) => !isSiteOrForced(W, h)); if (c2.length) return c2[0]; }
    carveTo(W, (lo + hi) / 2, salt + tries);                         // no hex, or every one holds a site / an earlier guarantee (a boxed-in start): never stack two guarantees on one hex
  }
  return null;
}
/** A hex that holds a biome site or an earlier guaranteed find: a later guarantee must not replace it. */
const isSiteOrForced = (W, h) => { const o = W.ov.get(nk(h.q, h.r)); return !!(o && o.disc) || !!siteBiome(W, h.q, h.r); };
const putDisc = (W, h, disc) => { getOv(W, h.q, h.r).disc = disc; W.ctr.forced++; };
const findNatural = (W, R, lo, hi, test) => { for (const h of R.list) if (h.d >= lo && h.d <= hi) { const x = compute(W, h.q, h.r); if (x.disc && test(x.disc, x)) return h; } return null; };

/** A forced biome site: the site disc on `h` and a region around it (crater: a disc of radius 3, river: its shore hexes, others: radius 2). */
function forceBiomeSite(W, h, biome) {
  const rad = biome === 'crater' ? CRATER_R : REGION_RADIUS;
  for (let dq = -rad; dq <= rad; dq++) for (let dr = Math.max(-rad, -dq - rad); dr <= Math.min(rad, -dq + rad); dr++) {
    const q = h.q + dq, r = h.r + dr;
    if (D0(q, r) < 1 || siteBiome(W, q, r)) continue;           // never over a natural site (it would lose its biome)
    if (biome === 'river' && !(terr(W, q, r) < 3 && nearLake(W, q, r, RIVER_W) || (q === h.q && r === h.r))) continue;
    if (W.scarce.has(biome) && D0(q, r) < W.rc.inner && !(q === h.q && r === h.r)) continue;
    getOv(W, q, r).biome = biome;
  }
  const o = getOv(W, h.q, h.r); o.biome = biome; o.disc = { type: 'biome', biome };
  W.ctr.forced++;
}
/** The biomes in a weighted random order (the recipe's weights; a biome with a bigger weight tends to come first). */
const weightedOrder = (W, ids, salt) => ids.map((b, i) => ({ b, k: -Math.log(Math.max(1e-9, hash01(W.S, salt, i + 1))) / Math.max(1e-6, W.rc.biomeW[b] || SCARCE_WEIGHT) })).sort((x, y) => x.k - y.k).map((x) => x.b);

/** Every natural biome site reachable within maxD (the cells' sites that lie on reachable hexes), then the forced ones are added by the plan. Two cells may pick the same hex: only the one the hex shows counts. */
function naturalSites(W, maxD, R) {
  const s = W.rc.cell, L = Math.ceil(maxD / s) + 2, out = [];
  for (let a = -L; a <= L; a++) for (let b = -L; b <= L; b++) {
    if (D0(a * s, b * s) > maxD + 2 * s) continue;
    const c = cell(W, a, b);
    if (c.site && c.biome !== 'home' && R.keys.has(nk(c.site.q, c.site.r)) && D0(c.site.q, c.site.r) <= maxD && siteBiome(W, c.site.q, c.site.r) === c.biome) out.push({ biome: c.biome, q: c.site.q, r: c.site.r, d: D0(c.site.q, c.site.r) });
  }
  return out;
}

/** Builds the plan; a carved corridor changes what is reachable, so the whole plan is redone (the carve set only grows) until a pass carves nothing: every decision is made on the final terrain. */
function buildPlan(W) {
  for (let pass = 0; pass < 8; pass++) {
    const carved = W.carve.size;
    W.ov.clear(); W.cells.clear(); W.reachC.clear();
    planPass(W);
    if (W.carve.size === carved) return;
  }
}
function planPass(W) {
  const rc = W.rc, J = rc.jitter, plan = { sites: [], lifts: new Map(), forced: {}, firstSite: {} };
  W.plan = plan;
  const R30 = reach(W, REACH_MAIN);
  // --- guarantee 3: the first biome site reachable at d 6-12 (start jitters), of any non-scarce biome
  let sites = naturalSites(W, BIOME_BY, R30);
  const lo3 = Math.max(6, 6 + J.firstBiome);
  if (!sites.some((s) => s.d >= lo3 && s.d <= 12)) {
    const ids = weightedOrder(W, BIOMES_V2.filter((b) => !W.scarce.has(b) && b !== 'crater'), 0x1f3);
    for (const b of ids) {
      const h = pickSpot(W, REACH_MAIN, b === 'river' ? RIVER_MIN_D : lo3, 12, 0x31, (x) => (b === 'river' ? isShore(W, x.q, x.r) : true));
      if (!h) continue;
      forceBiomeSite(W, h, b); plan.forced.firstBiome = { biome: b, q: h.q, r: h.r }; sites.push({ biome: b, q: h.q, r: h.r, d: h.d, forced: true });
      break;
    }
  }
  // --- guarantee 6 (biomes): every biome has a reachable site by d 45
  let R45 = null;
  const have = (list, b) => list.some((s) => s.biome === b);
  if (BIOMES_V2.some((b) => !have(sites, b))) {                    // some biome has no site inside the main radius: look at the far radius
    R45 = reach(W, REACH_FAR);
    const far = naturalSites(W, BIOME_BY, R45), forced = sites.filter((s) => s.forced);
    sites = far.concat(forced);
  }
  for (const b of BIOMES_V2) {
    if (have(sites, b)) continue;
    R45 = R45 || reach(W, REACH_FAR);
    const sc = W.scarce.has(b), lo = sc ? rc.inner : b === 'crater' ? 16 : b === 'river' ? RIVER_MIN_D : 12, hi = sc ? BIOME_BY : b === 'crater' ? 26 : 30;
    let h = pickSpot(W, REACH_FAR, lo, hi, 0x61 + b.length, (x) => (b === 'river' ? isShore(W, x.q, x.r) : true));
    if (!h) h = pickSpot(W, REACH_FAR, lo, BIOME_BY, 0x71, null);
    if (!h) continue;
    forceBiomeSite(W, h, b); (plan.forced.biomes || (plan.forced.biomes = {}))[b] = { q: h.q, r: h.r };
    sites.push({ biome: b, q: h.q, r: h.r, d: h.d, forced: true });
  }
  sites.sort((x, y) => x.d - y.d || x.q - y.q || x.r - y.r);
  plan.sites = sites;
  for (const s of sites) if (!plan.firstSite[s.biome]) plan.firstSite[s.biome] = { q: s.q, r: s.r, d: s.d };
  const Rm = reach(W, REACH_MAIN);                                 // (carving may have changed it)

  // --- guarantee 5: a kimberlite pipe within 3 of the first volcanic site
  const vs = plan.firstSite.volcanic;
  if (vs) {
    const near = (h) => dist(h.q, h.r, vs.q, vs.r) <= 3;
    const R = reach(W, REACH_FAR), got = R.list.find((h) => near(h) && (() => { const x = compute(W, h.q, h.r); return x.disc && x.disc.type === 'special' && x.disc.kind === 'pipe'; })());
    if (!got) {
      let h = ordered(W, R.list, 1, REACH_FAR, 0x81, (x) => near(x) && isFree(W, x) && biomeAt(W, x.q, x.r) === 'volcanic')[0] || ordered(W, R.list, 1, REACH_FAR, 0x82, (x) => near(x) && isFree(W, x) && !(W.scarce.has('volcanic') && x.d < rc.inner))[0]
        || ordered(W, R.list, 1, REACH_FAR, 0x83, (x) => near(x) && !isSiteOrForced(W, x) && !(W.scarce.has('volcanic') && x.d < rc.inner))[0]   // last resort: a hex that holds another find
        || ordered(W, R.list, 1, REACH_FAR, 0x84, (x) => near(x) && isFree(W, x))[0] || ordered(W, R.list, 1, REACH_FAR, 0x85, (x) => near(x) && !isSiteOrForced(W, x))[0];   // a scarce site on the inner edge with no reachable hex past it: the pipe goes inside, its hex keeps its own biome
      if (h) { if (!(W.scarce.has('volcanic') && h.d < rc.inner)) getOv(W, h.q, h.r).biome = 'volcanic'; putDisc(W, h, { type: 'special', kind: 'pipe' }); plan.forced.pipe = { q: h.q, r: h.r }; }
    }
  }
  // --- guarantee 4: a heat cache by d 20, a cold cache within 4 of the first fells site
  {
    const lo = Math.max(10, 14 + J.heatCache);
    if (!findNatural(W, Rm, CACHE_LO, 20, (dsc) => dsc.type === 'cache' && dsc.kind === 'heat')) {
      const h = pickSpot(W, REACH_MAIN, lo, 20, 0x91, null);
      if (h) { putDisc(W, h, { type: 'cache', kind: 'heat' }); plan.forced.heatCache = { q: h.q, r: h.r }; }
    }
    const fs = plan.firstSite.fells;
    if (fs) {
      const R = reach(W, REACH_FAR);
      const nearF = (x) => dist(x.q, x.r, fs.q, fs.r) <= 4 && !(x.q === fs.q && x.r === fs.r);
      const got = R.list.find((x) => nearF(x) && (() => { const y = compute(W, x.q, x.r); return y.disc && y.disc.type === 'cache' && y.disc.kind === 'cold'; })());
      if (!got) {
        const h = ordered(W, R.list, 1, REACH_FAR, 0x92, (x) => nearF(x) && isFree(W, x))[0] || ordered(W, R.list, 1, REACH_FAR, 0x93, (x) => nearF(x) && !isSiteOrForced(W, x))[0];
        if (h) { putDisc(W, h, { type: 'cache', kind: 'cold' }); plan.forced.coldCache = { q: h.q, r: h.r }; }
      }
    }
  }
  // --- guarantee 1: coal at d 2-3, iron + copper (<= 8) and tin + quartz (<= 10) near the start
  const R1 = reach(W, REACH_MAIN);
  const need = (name, lo, hi, forceLo, key, salt) => {
    const idx = MAT_INDEX[name];
    if (findNatural(W, R1, lo, hi, (dsc) => dsc.type === 'deposit' && dsc.mat === idx)) return;
    const h = pickSpot(W, REACH_MAIN, forceLo, hi, salt, null);
    if (h) { putDisc(W, h, depositDisc(W, name, h.d)); plan.forced[key] = { q: h.q, r: h.r }; }
  };
  need('coal', 2, 3, 2 + (J.coal >= 1 ? 1 : 0), 'coal', 0xa1);
  const icLo = Math.max(3, 4 + J.ironCopper);
  need('iron', 2, 6, icLo, 'iron', 0xa2);
  need('copper', 2, 6, icLo, 'copper', 0xa3);
  need('tin', 2, 10, Math.max(4, icLo + 1), 'tin', 0xa4);
  need('quartz', 2, 10, Math.max(4, icLo + 1), 'quartz', 0xa5);
  // --- the mid-tier deposit minerals (upgrade tier 3, tool lines, gear): one of each within d 30, so no needed mineral depends on luck (K2's needed-minerals rule)
  {
    const have = new Set();
    for (const h of reach(W, REACH_MAIN).list) if (h.d <= 30) { const x = compute(W, h.q, h.r); if (x.disc && x.disc.type === 'deposit') have.add(x.disc.mat); }
    MID_DEPOSITS.forEach((name, i) => {
      if (have.has(MAT_INDEX[name])) return;
      const h = pickSpot(W, REACH_MAIN, 14, 30, 0xe1 + i, null);
      if (h) { putDisc(W, h, depositDisc(W, name, h.d)); (plan.forced.mid || (plan.forced.mid = {}))[name] = { q: h.q, r: h.r }; }
    });
  }
  // --- the late finds that feed the museum (amethyst / topaz come from geodes, ancient from ancient maps): one geode field and one ancient map within d 50
  for (const [type, salt] of [['special', 0xf1], ['ancientMap', 0xf2]]) {
    const test = type === 'special' ? (dsc) => dsc.type === 'special' && dsc.kind === 'geode' : (dsc) => dsc.type === 'ancientMap';
    if (findNatural(W, reach(W, REACH_MAIN), 1, 50, test)) continue;
    const h = pickSpot(W, REACH_MAIN, 20, 45, salt, null);
    if (h) { putDisc(W, h, type === 'special' ? { type: 'special', kind: 'geode' } : { type: 'ancientMap' }); (plan.forced.late || (plan.forced.late = {}))[type === 'special' ? 'geode' : 'ancientMap'] = { q: h.q, r: h.r }; }
  }
  // --- guarantee 2: a drill site at d 5-9 (start jitters)
  if (!findNatural(W, reach(W, REACH_MAIN), 3, 9, (dsc) => dsc.type === 'drill')) {
    const h = pickSpot(W, REACH_MAIN, Math.max(4, 5 + J.drill), 9, 0xb1, null);
    if (h) { putDisc(W, h, { type: 'drill' }); plan.forced.drill = { q: h.q, r: h.r }; }
  }
  // --- guarantee 6 (finds): a workshop and a mineral cache by d 20
  for (const [type, key, salt] of [['workshop', 'workshop', 0xc1], ['mineralCache', 'mineralCache', 0xc2]]) {
    if (findNatural(W, reach(W, REACH_MAIN), 1, 20, (dsc) => dsc.type === type)) continue;
    const h = pickSpot(W, REACH_MAIN, Math.max(8, 12 + J[key]), 20, salt, null);
    if (h) { putDisc(W, h, { type }); plan.forced[key] = { q: h.q, r: h.r }; }
  }
  // --- guarantee 7: the quality lifts (a reachable deposit of the tier in every window; a deposit is forced when the window holds none)
  const Rq = reach(W, REACH_MAIN);
  for (let gi = 0; gi < GUARANTEES.length; gi++) {
    const G = GUARANTEES[gi], from = Math.max(3, G.from + J.quality), to = Math.max(from + 1, G.to);
    const inRange = [];
    for (const h of Rq.list) if (h.d >= from && h.d <= to) { const x = compute(W, h.q, h.r); if (x.disc && x.disc.type === 'deposit') inRange.push(h); }
    if (inRange.some((h) => finalTier(W, h.q, h.r) >= G.tier)) continue;
    let best = null, bh = Infinity;
    for (const h of inRange) { const x = hash32(W.S, h.q * 13 + 0x6a4a + gi, h.r * 7); if (x < bh) { bh = x; best = h; } }
    if (!best) {
      best = pickSpot(W, REACH_MAIN, from, to, 0xd1 + gi, null);
      if (!best) continue;
      putDisc(W, best, { type: 'deposit', mat: pickMat(W, best.q, best.r, best.d, 99), w: ringW(best.d) });
    }
    plan.lifts.set(nk(best.q, best.r), G.tier);
  }
}

// ---------- quality ----------
function rolledTier(W, q, r) {
  const u = hash01(W.S, q * 31 + 0x71e4, r * 17 - 0x71e4), dEff = Math.max(0, D0(q, r) + QDV * W.rc.qualityShift);
  const row = DIST_TABLE.find((x) => dEff <= x.maxD) || DIST_TABLE[DIST_TABLE.length - 1];
  let tot = 0; for (const x of row.w) tot += x;
  let x = u * tot;
  for (let i = 0; i < row.w.length; i++) { if (x < row.w[i]) return i; x -= row.w[i]; }
  return row.w.length - 1;
}
const finalTier = (W, q, r) => Math.max(rolledTier(W, q, r), (W.plan && W.plan.lifts.get(nk(q, r))) || 0);

// ---------- the generator impl ----------
function ready(W) { if (!W.plan) buildPlan(W); return W; }
export function hexAtV3(seed, q, r) {
  const W = world(seed);
  if (!W.plan) buildPlan(W);
  const k = nk(q, r);
  let h = W.cache.get(k);
  if (h === undefined) { h = freeze(compute(W, q, r)); W.cache.set(k, h); }
  return h;
}
const passableV3 = (seed, q, r) => { const W = ready(world(seed)); return PASS[terr(W, q, r)]; };
const qualityV3 = (seed, q, r) => finalTier(ready(world(seed)), q, r);
/** The landmark sites of a seed (classic shape + the new finds): { biome: {id: {q, r}} (the nearest site of each biome), special: {geode, pipe}, abandoned, fells, cache: {heat, cold}, workshop, mineralCache, forced }. */
function sitesV3(seed) {
  const W = ready(world(seed)), plan = W.plan;
  if (plan.landmarks) return plan.landmarks;
  const R = reach(W, REACH_MAIN), first = {};
  for (const h of R.list.slice().sort((a, b) => a.d - b.d || a.q - b.q || a.r - b.r)) {
    const x = hexAtV3(seed, h.q, h.r), d = x.disc;
    if (!d) continue;
    const kk = d.type === 'special' ? d.kind : d.type === 'cache' ? 'cache.' + d.kind : d.type;
    if (!first[kk]) first[kk] = { q: h.q, r: h.r };
  }
  const biome = {}; for (const b of Object.keys(plan.firstSite)) biome[b] = { q: plan.firstSite[b].q, r: plan.firstSite[b].r };
  plan.landmarks = { biome, special: { geode: first.geode || null, pipe: first.pipe || null }, abandoned: first.abandoned || null, fells: biome.fells || null,
    cache: { heat: first['cache.heat'] || null, cold: first['cache.cold'] || null }, workshop: first.workshop || null, mineralCache: first.mineralCache || null, forced: plan.forced };
  return plan.landmarks;
}
/** Debug / harness view of a world: { recipe, sites (all biome sites), forced (the guarantee placements), carved, lifts }. */
export function worldInfo(seed) {
  const W = ready(world(seed));
  return { recipe: W.rc, sites: W.plan.sites, forced: W.plan.forced, carved: W.ctr.carved, lifts: [...W.plan.lifts.entries()], reach: (maxD) => reach(W, maxD) };
}
/** Drop the per-world caches (tests that measure the cold path). */
export function clearMapgen2Cache() { worlds.clear(); }

/** The quality distance of a hex (chunk 11b: the mineral cache's tier table): the distance from home shifted by the recipe's qualityShift, as the deposit tiers read it. */
const qdistV3 = (seed, q, r) => Math.max(0, D0(q, r) + QDV * ready(world(seed)).rc.qualityShift);
export const CONTINENT_V2 = { hex: hexAtV3, passable: passableV3, quality: qualityV3, qdist: qdistV3, sites: sitesV3 };
registerMapGenerator(3, CONTINENT_V2);
