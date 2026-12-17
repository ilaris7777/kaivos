// Kartta 2 (K4): the island generator of map code 2 ("Saaristo", v2). Pure and deterministic per seed (plan section 4 and vaihe5 decision 9).
// Geometry: islands sit on a hex lattice (cell (a, b), spacing 12-16 from the recipe, the centre moved by at most 1 hex); the island ring k = the lattice distance from the start cell = the number of
// bridges on the shortest route. Ring k has 6k islands. The start island is always a regular hexagon of radius 5 (91 hexes). Everything between islands is sea (terrain 'sea', impassable, never a find).
// An island is computed as a whole (islandAt) and cached (LRU of 64); hexOf is a lookup among the 7 nearest lattice cells plus a per-world hex memo.
//  * shore: a roughened disc, only the part connected to the centre; a lower-priority island is trimmed so that >= 2 sea hexes always stay between two islands (the start island is never trimmed);
//  * bridge sites: every pair of lattice neighbours has exactly one site = the closest pair of coast hexes (ties by hash). Its two ends are the laituri (pier) hexes: forced plain, passable, free of finds;
//  * terrain: plain / forest / hill from the recipe's noise, mountains at most 12 % and never splitting the passable hexes, no lakes;
//  * the island's biome (whole islands): rolled from biomeW and homeShare (scarce biomes only from ring 4), a biome island has one site hex (the biome find, claimed once per biome);
//  * finds: the continent's roll with dv instead of distance: dv = D(k) + j + tail (dvQ tau 2.2 for quality, dvP tau 1.2 for placement, minimum distances and mineral rarity);
//  * guarantees (placed per ring from a per-seed plan, as jobs of the host island): start island coal / iron / copper / tin / quartz + drill site; first biome island at ring 1; every biome by ring 7; abandoned mine,
//    geode, workshop, mineral cache and heat cache on rings drawn per seed; a pipe within 3 of the first volcanic site, a cold cache within 4 of the first fells site; the mid-tier deposit minerals on rings 2-4;
//    the quality lifts (Harvinainen on the start island (K7), Eeppinen ring 2-3, Legendaarinen ring 3-5).
// The hex has the continent's shape { terrain, passable, biome, disc } plus { island: 'a,b' | null, ring, coast, laituri }. Hexes are frozen and shared.
// Bridges (K5, js/map/model/bridges.js): passableOf / pathOf / stepTo honour state.map.bridges (['a,b|c,d', ...]: the bridge's sea hexes become passable); the view, wanderer and travel reach the helpers below through mapApi.islandsOf.
// Registers itself as map code 2 at module load (main.js and the tests that need it import this file).
// FROZEN with js/map/data/islands.js, mapv2.js and recipe.js once it ships (plan section 2).
import { hash32, noise2 } from '../../shared/rng.js';
import { MAT_INDEX } from '../../mine/data/materials.js';
import { DEPOSIT_MATS_ANY, TOWER_RADIUS, CHANCE2 } from '../data/discoveries.js';
import { RELICS } from '../data/relics.js';
import { BIOMES_V2, BASE_CHANCE } from '../data/mapv2.js';
import * as I from '../data/islands.js';
import { worldRecipe } from './recipe.js';
import { registerMapGenerator } from './mapApi.js';
import { hash01, D0, dist, nk, ringW, freeze, STRETCH, MID_DEPOSITS, makeVein, maskOfS, chanceOf, pickMatS, biomeDepositS } from './mapgenShared.js';
import { DIRS, line, round as hexRound } from './hex.js';
import { parseBridgeKey } from './bridges.js';

const TERR = ['plain', 'forest', 'hill', 'sea', 'mountain'];
const SEA = Object.freeze({ terrain: 'sea', passable: false, biome: 'home', disc: null, island: null, ring: -1, coast: false, laituri: null });
const ck = (a, b) => (a + 4096) * 8192 + (b + 4096);
const ISLAND_CACHE = 64, HEX_MEMO = 150000;
const RING_CACHE = 2400;
const fl = (x) => Math.floor(x);
const OFF2 = []; for (let dq = -2; dq <= 2; dq++) for (let dr = Math.max(-2, -dq - 2); dr <= Math.min(2, -dq + 2); dr++) OFF2.push([dq, dr]);

// ---------- worlds ----------
const worlds = new Map();
/** Share of the ordinary islands whose base radius allows a biome (>= HOST_MIN_RADIUS) under the recipe's radius tilt. */
function eligibleShare(rc) {
  const ws = I.RADIUS_W.map(([r, w]) => [r, w * Math.exp(I.RADIUS_TILT * rc.radiusShift * (r - 4))]);
  return ws.filter(([r]) => r >= I.HOST_MIN_RADIUS).reduce((a, [, w]) => a + w, 0) / ws.reduce((a, [, w]) => a + w, 0);
}
function world(seed) {
  seed >>>= 0;
  let W = worlds.get(seed);
  if (W) return W;
  const rc = worldRecipe(seed, 2), S = hash32(seed, 0x6d32, 2);
  W = { seed, S, rc, s: rc.spacing, cells: new Map(), ov: new Map(), raws: new Map(), shapes: new Map(), sites: new Map(), isl: new Map(), tick: 0, memo: new Map(), plan: null, vein: makeVein(S), scarce: new Set(rc.scarce), elig: eligibleShare(rc) };
  if (worlds.size > 12) worlds.clear();
  worlds.set(seed, W);
  return W;
}

// ---------- lattice cells ----------
/** The lattice cells of ring k (6k of them; ring 0 = the start cell), in a fixed order. */
export function ringCells(k) {
  if (k === 0) return [{ a: 0, b: 0 }];
  const out = []; let a = DIRS[4][0] * k, b = DIRS[4][1] * k;
  for (let i = 0; i < 6; i++) for (let j = 0; j < k; j++) { out.push({ a, b }); a += DIRS[i][0]; b += DIRS[i][1]; }
  return out;
}
/** Radius of an ordinary island: the base weights tilted by the recipe's radiusShift. */
function radiusOf(W, a, b) {
  const sh = W.rc.radiusShift, ws = I.RADIUS_W.map(([r, w]) => w * Math.exp(I.RADIUS_TILT * sh * (r - 4)));
  let x = hash01(W.S, a * 19 + 4, b * 23 + 9) * ws.reduce((p, q) => p + q, 0);
  for (let i = 0; i < ws.length; i++) { if (x < ws[i]) return I.RADIUS_W[i][0]; x -= ws[i]; }
  return I.RADIUS_W[ws.length - 1][0];
}
/** The island biome a cell rolls by itself (the plan may overwrite it to meet a guarantee). */
function naturalBiome(W, a, b, ring, R) {
  const rc = W.rc;
  if (ring === 0 || R < I.HOST_MIN_RADIUS ||           // (a skerry of radius 2 is always plain: a site and its guarantees need room)
     hash01(W.S, a * 151 + 11, b * 61 + 17) < 1 - (1 - rc.homeShare) / W.elig) return 'home';   // homeShare counts all islands: the ones that may hold a biome carry its whole complement
  const wt = []; let tot = 0;
  for (const bi of BIOMES_V2) {
    let w = rc.biomeW[bi];
    if (w === 0 && W.scarce.has(bi)) w = ring >= rc.inner ? I.SCARCE_WEIGHT : 0;
    if (ring < (I.BIOME_MIN_RING[bi] || 1)) w = 0;
    wt.push(w); tot += w;
  }
  if (tot <= 0) return 'home';
  let x = hash01(W.S, a * 57 + 5, b * 101 + 13) * tot;
  for (let i = 0; i < wt.length; i++) { if (x < wt[i]) return BIOMES_V2[i]; x -= wt[i]; }
  return 'home';
}
function cell(W, a, b) {
  const key = ck(a, b);
  let c = W.cells.get(key);
  if (c) return c;
  const S = W.S, s = W.s, ring = D0(a, b), start = ring === 0;
  const jq = start ? 0 : (hash32(S, a * 7 + 1, b * 13 + 5) % 3) - 1, jr = start ? 0 : (hash32(S, a * 11 + 3, b * 5 + 9) % 3) - 1;
  c = { a, b, key: a + ',' + b, ck: key, ring, cq: a * s + jq, cr: b * s + jr, R: start ? I.START_RADIUS : radiusOf(W, a, b), prio: ring * 1048576 + (hash32(S, a * 31 + 17, b * 37 + 3) % 1048576),
    biome: 'home', forced: null, jobs: null };
  c.biome = naturalBiome(W, a, b, ring, c.R);
  const o = W.ov.get(key);                                // what the plan decided for this cell (biome, guarantee jobs) survives a cleared cell cache
  if (o) { if (o.biome) c.biome = o.biome; c.forced = o.forced || null; c.jobs = o.jobs || null; }
  if (W.cells.size > 20000) W.cells.clear();
  W.cells.set(key, c);
  return c;
}
const nbrCells = (W, c) => DIRS.map(([da, db]) => cell(W, c.a + da, c.b + db));
/** The lattice cell nearest to a hex: { a, b } (the island the hex may belong to is this cell or one of its 6 neighbours). */
export function cellOf(w, q, r) {
  const W = world(typeof w === 'number' ? w : w.seed), x = hexRound(q / W.s, r / W.s);
  return { a: x.q, b: x.r };
}

// ---------- shapes ----------
function rawOf(W, c) {
  let R = W.raws.get(c.ck);
  if (R) return R;
  const S = W.S, set = new Set(), list = [];
  if (c.ring === 0) {
    for (let dq = -c.R; dq <= c.R; dq++) for (let dr = Math.max(-c.R, -dq - c.R); dr <= Math.min(c.R, -dq + c.R); dr++) { set.add(nk(c.cq + dq, c.cr + dr)); list.push({ q: c.cq + dq, r: c.cr + dr }); }
  } else {
    const rr = c.R + 1, P = I.SHORE;
    for (let dq = -rr; dq <= rr; dq++) for (let dr = Math.max(-rr, -dq - rr); dr <= Math.min(rr, -dq + rr); dr++) {
      const q = c.cq + dq, r = c.cr + dr, d = (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
      if (d <= c.R - 1 || (d <= c.R + 1 && d + (noise2(S ^ 0x15a, q, r, P.scale) - 0.5) * P.spread <= c.R + P.offset)) { set.add(nk(q, r)); list.push({ q, r }); }
    }
  }
  R = connected(set, list, c.cq, c.cr);
  if (W.raws.size > RING_CACHE) W.raws.clear();
  W.raws.set(c.ck, R);
  return R;
}
/** The part of a hex set that is connected to (cq, cr): { set, list } (list sorted by r, q). */
function connected(set, list, cq, cr) {
  const out = new Set(), res = [], st = [[cq, cr]];
  if (!set.has(nk(cq, cr))) return { set: out, list: res };
  out.add(nk(cq, cr));
  while (st.length) {
    const [q, r] = st.pop(); res.push({ q, r });
    for (const [dq, dr] of DIRS) { const k = nk(q + dq, r + dr); if (set.has(k) && !out.has(k)) { out.add(k); st.push([q + dq, r + dr]); } }
  }
  res.sort((x, y) => x.r - y.r || x.q - y.q);
  return { set: out, list: res };
}
/** The final shape of an island: the raw shore minus everything within SEA_GAP of a higher-priority neighbour's raw shore (the start island first), connected to the centre, pits filled. */
function shapeOf(W, c) {
  let sh = W.shapes.get(c.ck);
  if (sh) return sh;
  const raw = rawOf(W, c);
  let R = raw;
  if (c.ring > 0) {
    const blocked = new Set();
    for (const n of nbrCells(W, c)) if (n.prio < c.prio) for (const h of rawOf(W, n).list) blocked.add(nk(h.q, h.r));
    const near = (q, r) => { for (const [dq, dr] of OFF2) if (blocked.has(nk(q + dq, r + dr))) return true; return false; };
    const keep = new Set(), list = [];
    for (const h of raw.list) if (!near(h.q, h.r)) { keep.add(nk(h.q, h.r)); list.push(h); }
    R = connected(keep, list, c.cq, c.cr);
    // pits: sea hexes enclosed by the island (no lakes on islands); flood the outside from the bounding box edge
    if (R.list.length) {
      let q0 = 1e9, q1 = -1e9, r0 = 1e9, r1 = -1e9;
      for (const h of R.list) { if (h.q < q0) q0 = h.q; if (h.q > q1) q1 = h.q; if (h.r < r0) r0 = h.r; if (h.r > r1) r1 = h.r; }
      q0--; q1++; r0--; r1++;
      const inBox = (q, r) => q >= q0 && q <= q1 && r >= r0 && r <= r1, out = new Set([nk(q0, r0)]), st = [[q0, r0]];
      while (st.length) {
        const [q, r] = st.pop();
        for (const [dq, dr] of DIRS) { const x = q + dq, y = r + dr, k = nk(x, y); if (!inBox(x, y) || out.has(k) || R.set.has(k)) continue; out.add(k); st.push([x, y]); }
      }
      let added = false;
      for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) { const k = nk(q, r); if (!R.set.has(k) && !out.has(k) && !near(q, r)) { R.set.add(k); R.list.push({ q, r }); added = true; } }
      if (added) R.list.sort((x, y) => x.r - y.r || x.q - y.q);
    }
  }
  const coast = R.list.filter((h) => DIRS.some(([dq, dr]) => !R.set.has(nk(h.q + dq, h.r + dr))));
  sh = { set: R.set, list: R.list, coast };
  if (W.shapes.size > RING_CACHE) W.shapes.clear();
  W.shapes.set(c.ck, sh);
  return sh;
}

// ---------- bridge sites ----------
const cellLess = (x, y) => x.a < y.a || (x.a === y.a && x.b < y.b);
/** The bridge site between two adjacent cells (canonical order): { key 'a,b|c,d', cells: [keyA, keyB], ends: [{q, r}, {q, r}] (the laituri hexes), length (sea hexes), hexes (the sea hexes between) } or null. */
function siteBetween(W, c1, c2) {
  if (D0(c1.a - c2.a, c1.b - c2.b) !== 1) return null;
  const [A, B] = cellLess(c1, c2) ? [c1, c2] : [c2, c1], key = A.key + '|' + B.key;
  let st = W.sites.get(key);
  if (st) return st;
  const sa = shapeOf(W, A), sb = shapeOf(W, B);
  let best = null, bk = Infinity;
  for (const p of sa.coast) for (const q of sb.coast) {
    const d = dist(p.q, p.r, q.q, q.r), k = d * 1048576 + (hash32(W.S, p.q * 131 + q.q * 7 + 3, p.r * 137 + q.r * 11 + 5) % 1048576);
    if (k < bk) { bk = k; best = [p, q, d]; }
  }
  const [p, q, d] = best;
  st = Object.freeze({ key, cells: Object.freeze([A.key, B.key]), ends: Object.freeze([Object.freeze({ q: p.q, r: p.r }), Object.freeze({ q: q.q, r: q.r })]), length: d - 1, hexes: Object.freeze(line(p, q).slice(1, -1).map((h) => Object.freeze({ q: h.q, r: h.r }))) });
  if (W.sites.size > RING_CACHE) W.sites.clear();
  W.sites.set(key, st);
  return st;
}
/** Laituri hexes of a cell: Map numeric hex key -> [neighbour cell keys]. */
function piersOf(W, c) {
  const m = new Map();
  for (const n of nbrCells(W, c)) {
    const st = siteBetween(W, c, n), e = st.cells[0] === c.key ? st.ends[0] : st.ends[1], k = nk(e.q, e.r);
    if (m.has(k)) m.get(k).push(n.key); else m.set(k, [n.key]);
  }
  return m;
}
const parseCell = (x) => (typeof x === 'string' ? { a: +x.split(',')[0], b: +x.split(',')[1] } : x);
/** The bridge site between lattice cells A and B ('a,b' or { a, b }) of a seed: { key, cells, ends: [{q, r}, {q, r}] (laituri hexes, aligned with cells), length (sea hexes), hexes } or null when they are not neighbours. */
export function bridgeSite(seed, A, B) {
  const W = world(seed), x = parseCell(A), y = parseCell(B);
  return siteBetween(W, cell(W, x.a, x.b), cell(W, y.a, y.b));
}

// ---------- dv ----------
const tail = (S, q, r, sa, sb, tau) => Math.min(60, fl(-Math.log((hash32(S, q * sa + 0x5c3, r * sb + 11) + 1) / 4294967297) * tau));
const jOf = (S, q, r) => (hash32(S, q * 29 + 0x3b1, r * 31 + 7) % 3) - 1;
/** dvP of a hex of an island ring: placement (minimum distances, mineral rarity, biome-deposit minimum). */
const dvP = (S, q, r, ring) => I.dOfRing(ring) + jOf(S, q, r) + tail(S, q, r, 43, 47, I.TAU.place);
/** dvQ: quality (deposit tier), shifted by the recipe's qualityShift. */
const dvQ = (W, q, r, ring) => I.dOfRing(ring) + jOf(W.S, q, r) + tail(W.S, q, r, 37, 41, I.TAU.quality) + W.rc.qualityShift;
function rolledTier(W, q, r, ring) {
  const u = hash01(W.S, q * 31 + 0x71e4, r * 17 - 0x71e4), dv = dvQ(W, q, r, ring);
  const row = I.ISLAND_TIERS.find((x) => dv <= x.maxD) || I.ISLAND_TIERS[I.ISLAND_TIERS.length - 1];
  let tot = 0; for (const x of row.w) tot += x;
  let x = u * tot;
  for (let i = 0; i < row.w.length; i++) { if (x < row.w[i]) return i; x -= row.w[i]; }
  return row.w.length - 1;
}

// ---------- finds ----------
const RARE_BIOME_DEPOSIT = (e) => I.BIOME_MIN_DV[e.mat] || 99;
function cacheKind(W, q, r, biome) { return biome === 'volcanic' ? 'heat' : biome === 'fells' ? 'cold' : hash32(W.S, q * 43 + 5, r * 47 + 19) & 1 ? 'cold' : 'heat'; }
function rollDisc(W, q, r, ring, tcode, biome, dp) {
  const rc = W.rc, den = rc.density, S = W.S, B = BASE_CHANCE;
  const md = maskOfS(S, W.vein, q, r, rc.style.deposit), ms = rc.style.special === rc.style.deposit ? md : maskOfS(S, W.vein, q, r, rc.style.special);
  const x = hash01(S, q * 2 + 1, r * 2 + 7), M = I.MIN_DV, BO = I.ISLAND_BOOST;
  let acc = chanceOf(B.deposit, BO.deposit, den.deposit, md);
  if (x < acc) {
    if (biome !== 'home' && hash01(S, q * 7 + 3, r * 11 + 5) < I.BIOME_DEPOSIT_SHARE) { const bd = biomeDepositS(S, q, r, dp, biome, RARE_BIOME_DEPOSIT); if (bd) return bd; }
    return { type: 'deposit', mat: pickMatS(S, q, r, dp, 0), w: ringW(dp) };
  }
  if (dp >= M.leadZinc) {
    acc += chanceOf(CHANCE2.leadZinc * (tcode === 2 ? 2 : 1), BO.deposit, den.deposit, md);
    if (x < acc) return { type: 'deposit', mat: MAT_INDEX[DEPOSIT_MATS_ANY[hash32(S, q - 13000, r) % DEPOSIT_MATS_ANY.length]], w: ringW(dp) };
  }
  if (dp >= M.relic) { acc += chanceOf(B.relic, 1, den.relic, ms); if (x < acc) return { type: 'relic', id: RELICS[hash32(S, q - 9000, r) % RELICS.length].id }; }
  if (dp >= M.tower) { acc += chanceOf(B.tower, 1, den.tower, ms); if (x < acc) return { type: 'tower', radius: TOWER_RADIUS }; }
  if (dp >= M.drill) { acc += chanceOf(B.drill, BO.drill, den.drill, ms); if (x < acc) return { type: 'drill' }; }
  if (dp >= M.geode) { acc += chanceOf(B.geode, 1, den.geode, ms); if (x < acc) return { type: 'special', kind: 'geode' }; }
  if (dp >= M.pipe && biome === 'volcanic') { acc += chanceOf(B.pipe, 1, den.pipe, ms); if (x < acc) return { type: 'special', kind: 'pipe' }; }
  if (dp >= M.ancientMap) { acc += chanceOf(B.ancientMap, 1, den.ancientMap, ms); if (x < acc) return { type: 'ancientMap' }; }
  if (dp >= M.abandoned) { acc += chanceOf(B.abandoned, 1, den.abandoned, ms); if (x < acc) return { type: 'abandoned' }; }
  if (dp >= M.cache) { acc += chanceOf(B.cache, 1, den.cache, ms); if (x < acc) return { type: 'cache', kind: cacheKind(W, q, r, biome) }; }
  if (dp >= M.workshop) { acc += chanceOf(B.workshop, 1, den.workshop, ms); if (x < acc) return { type: 'workshop' }; }
  if (dp >= M.mineralCache) { acc += chanceOf(B.mineralCache, 1, den.mineralCache, ms); if (x < acc) return { type: 'mineralCache' }; }
  return null;
}

// ---------- the island ----------
const sizeClassOf = (n) => I.SIZE_CLASSES.find((x) => n <= x.max).id;
function connectedAfter(members, blocked, cq, cr) {   // do the members that are not blocked stay one connected piece?
  const open = new Set(); for (const h of members) { const k = nk(h.q, h.r); if (!blocked.has(k)) open.add(k); }
  const seen = new Set([nk(cq, cr)]), st = [[cq, cr]];
  while (st.length) { const [q, r] = st.pop(); for (const [dq, dr] of DIRS) { const k = nk(q + dq, r + dr); if (open.has(k) && !seen.has(k)) { seen.add(k); st.push([q + dq, r + dr]); } } }
  return seen.size === open.size;
}
function islandOf(W, c) {
  const hit = W.isl.get(c.ck);
  if (hit) { hit.t = ++W.tick; return hit.I; }
  const I_ = buildIsland(W, c);
  W.isl.set(c.ck, { I: I_, t: ++W.tick });
  if (W.isl.size > ISLAND_CACHE) { let old = null; for (const [k, e] of W.isl) if (!old || e.t < old[1]) old = [k, e.t]; W.isl.delete(old[0]); }
  return I_;
}
function buildIsland(W, c) {
  const rc = W.rc, S = W.S, T = rc.terrain, sh = shapeOf(W, c), piers = piersOf(W, c), n = sh.list.length;
  const centerK = nk(c.cq, c.cr);
  // --- terrain: mountains (<= 12 %, the passable hexes stay one piece, never on the centre or a laituri), forest / hill from the noise
  const cand = [];
  for (const h of sh.list) { const k = nk(h.q, h.r), m = STRETCH(noise2(S ^ 0x9e37, h.q + 100, h.r - 50, 4.5)); if (m > T.mountain && k !== centerK && !piers.has(k)) cand.push({ h, k, m }); }
  cand.sort((x, y) => y.m - x.m || x.h.r - y.h.r || x.h.q - y.h.q);
  const mount = new Set(), cap = fl(I.MOUNTAIN_MAX * n);
  for (const x of cand) {
    if (mount.size >= cap) break;
    mount.add(x.k);
    if (!connectedAfter(sh.list, mount, c.cq, c.cr)) mount.delete(x.k);
  }
  const hexes = [], coastSet = new Set(sh.coast.map((h) => nk(h.q, h.r)));
  for (const h of sh.list) {
    const k = nk(h.q, h.r);
    let t = 0;
    if (mount.has(k)) t = 4;
    else if (k !== centerK && !piers.has(k)) { const x = noise2(S ^ 0x7777, h.q - 30, h.r + 70, 3); t = x > 1 - T.hill ? 2 : x < T.forest ? 1 : 0; }
    const e = { q: h.q, r: h.r, k, t, pass: t !== 4, coast: coastSet.has(k), pier: piers.get(k) || null, disc: null, forced: false };
    hexes.push(e);
  }
  const land = hexes.filter((e) => e.pass);
  // --- the biome site: the passable hex nearest the centre that is not a laituri
  let site = null;
  if (c.biome !== 'home') {
    let bd = 1e9;
    for (const e of land) if (!e.pier && !(c.ring === 0 && e.q === 0 && e.r === 0)) { const d = dist(e.q, e.r, c.cq, c.cr); if (d < bd || (d === bd && (e.r < site.r || (e.r === site.r && e.q < site.q)))) { bd = d; site = e; } }
    if (site) { site.disc = { type: 'biome', biome: c.biome }; site.forced = true; }
  }
  // --- natural finds
  for (const e of land) {
    if (e.disc || e.pier || (c.ring === 0 && e.q === 0 && e.r === 0)) continue;
    e.disc = rollDisc(W, e.q, e.r, c.ring, e.t, c.biome, dvP(S, e.q, e.r, c.ring));
  }
  // --- guarantee jobs of this island (the plan decided which island hosts what)
  const placed = [];
  if (c.jobs) for (const job of c.jobs) {
    const dc = (e) => dist(e.q, e.r, c.cq, c.cr), win = (e) => (!job.win || (dc(e) >= job.win[0] && dc(e) <= job.win[1])) && (!job.nearSite || (site && e !== site && dist(e.q, e.r, site.q, site.r) <= job.nearSite));
    if (job.nearSite && !site) continue;
    if (job.skip && land.some((e) => e.disc && win(e) && job.skip(e.disc))) continue;
    const key = (e) => hash32(S, e.q * 17 + job.salt, e.r);
    const ok = land.filter((e) => !e.pier && !e.forced && !(c.ring === 0 && e.q === 0 && e.r === 0)).sort((x, y) => key(x) - key(y) || x.r - y.r || x.q - y.q);
    const pick = ok.find((e) => win(e) && !e.disc) || ok.find((e) => win(e)) || ok.find((e) => !e.disc && (!job.nearSite || win(e))) || ok.find((e) => !job.nearSite || win(e)) || ok.find((e) => !e.disc) || ok[0];
    if (!pick) continue;
    pick.disc = job.make(pick.q, pick.r, dvP(S, pick.q, pick.r, c.ring)); pick.forced = true; placed.push({ id: job.id, q: pick.q, r: pick.r });
  }
  // --- the frozen hexes
  const key = c.key, map = new Map(), list = [], coast = [], laituri = [];
  for (const e of hexes) {
    const hx = freeze({ terrain: TERR[e.t], passable: e.pass, biome: c.biome, disc: e.disc, island: key, ring: c.ring, coast: e.coast, laituri: e.pier ? Object.freeze(e.pier.slice()) : null });
    map.set(e.k, hx); list.push({ q: e.q, r: e.r }); if (e.coast) coast.push({ q: e.q, r: e.r }); if (e.pier) laituri.push({ q: e.q, r: e.r, to: e.pier.slice() });
  }
  return { a: c.a, b: c.b, key, ring: c.ring, cq: c.cq, cr: c.cr, radius: c.R, size: n, sizeClass: sizeClassOf(n), biome: c.biome, forced: c.forced, landmarks: (c.jobs || []).map((j) => j.id), site: site ? { q: site.q, r: site.r } : null,
    placed, hexes: list, coast, laituri, map };
}

// ---------- the plan: the guarantees as jobs of the host islands ----------
const FINDS = {
  deposit: (name) => (q, r, dp) => ({ type: 'deposit', mat: MAT_INDEX[name], w: ringW(dp) }),
  disc: (d) => () => ({ ...d }),
};
const ovOf = (W, c) => { let o = W.ov.get(c.ck); if (!o) { o = {}; W.ov.set(c.ck, o); } return o; };
function addJob(W, c, job) { const o = ovOf(W, c); (o.jobs || (o.jobs = [])).push(job); c.jobs = o.jobs; }
/** The host of a landmark in ring k: the island with the fewest jobs so far, a big enough one first, then the lowest hash. */
function hostOf(W, k, salt) {
  const cs = ringCells(k).map((x) => cell(W, x.a, x.b));
  return cs.map((c) => ({ c, big: c.R >= I.HOST_MIN_RADIUS ? 0 : 1, n: c.jobs ? c.jobs.length : 0, h: hash32(W.S, c.a * 41 + salt, c.b * 43 + 5) })).sort((x, y) => x.big - y.big || x.n - y.n || x.h - y.h)[0].c;
}
const ringIn = (W, [lo, hi], salt, jkey) => { const span = hi - lo + 1; return lo + (jkey != null ? Math.min(span - 1, fl((jkey + 2) / 5 * span)) : hash32(W.S, salt, 0x4a1) % span); };
const weightedOrder = (W, ids, salt) => ids.map((b, i) => ({ b, k: -Math.log(Math.max(1e-9, hash01(W.S, salt, i + 1))) / Math.max(1e-6, W.rc.biomeW[b] || I.SCARCE_WEIGHT) })).sort((x, y) => x.k - y.k).map((x) => x.b);

function buildPlan(W) {
  const rc = W.rc, J = rc.jitter, plan = { lifts: new Map(), first: {}, forced: {}, jobs: [], landmarks: null };
  W.plan = plan;
  const all = []; for (let k = 0; k <= I.BIOME_BY_RING; k++) for (const x of ringCells(k)) all.push(cell(W, x.a, x.b));
  const biomeCells = (b) => all.filter((c) => c.biome === b);
  const take = (c, biome, why) => { const o = ovOf(W, c); o.biome = biome; o.forced = why; c.biome = biome; c.forced = why; };
  // --- guarantee 3: the first biome island at ring 1 (any non-scarce, non-crater, non-river biome), prefers a big island
  if (!ringCells(1).some((x) => cell(W, x.a, x.b).biome !== 'home')) {
    const ids = weightedOrder(W, BIOMES_V2.filter((b) => !W.scarce.has(b) && I.BIOME_MIN_RING[b] <= 1), 0x1f3);
    const host = ringCells(1).map((x) => cell(W, x.a, x.b)).sort((x, y) => (y.R >= I.HOST_MIN_RADIUS) - (x.R >= I.HOST_MIN_RADIUS) || hash32(W.S, x.a * 5 + 0x31, x.b) - hash32(W.S, y.a * 5 + 0x31, y.b))[0];   // a radius >= 3 island first (every ring has one in practice)
    take(host, ids[0], 'firstBiome'); plan.forced.firstBiome = { cell: host.key, biome: ids[0] };
  }
  // --- guarantee 6: every biome has an island by ring 7
  for (const b of BIOMES_V2) {
    if (biomeCells(b).length) continue;
    const lo = W.scarce.has(b) ? rc.inner : I.BIOME_MIN_RING[b] || 1;
    const hosts = all.filter((c) => c.ring >= lo && c.biome === 'home' && !c.forced).sort((x, y) => (y.R >= I.HOST_MIN_RADIUS) - (x.R >= I.HOST_MIN_RADIUS) || hash32(W.S, x.a * 5 + 0x61 + b.length, x.b) - hash32(W.S, y.a * 5 + 0x61 + b.length, y.b));
    if (hosts.length) { take(hosts[0], b, 'biome'); (plan.forced.biomes || (plan.forced.biomes = {}))[b] = hosts[0].key; }
  }
  const firstOf = (b) => biomeCells(b).sort((x, y) => x.prio - y.prio)[0] || null;
  for (const b of BIOMES_V2) { const f = firstOf(b); if (f) plan.first[b] = f.key; }
  // --- guarantee 1: the start island
  const home = cell(W, 0, 0);
  for (const f of I.START_FINDS) addJob(W, home, { id: f.id, win: f.win, salt: 0xa1 + f.id.length * 7, make: f.mat ? FINDS.deposit(f.mat) : FINDS.disc({ type: 'drill' }), skip: f.mat ? (d) => d.type === 'deposit' && d.mat === MAT_INDEX[f.mat] : (d) => d.type === 'drill' });
  // --- guarantee 4 / 5: a pipe within 3 of the first volcanic site, a cold cache within 4 of the first fells site
  if (plan.first.volcanic) { const c = cellOfKey(W, plan.first.volcanic); addJob(W, c, { id: 'pipe', nearSite: 3, salt: 0x81, make: FINDS.disc({ type: 'special', kind: 'pipe' }), skip: (d) => d.type === 'special' && d.kind === 'pipe' }); }
  if (plan.first.fells) { const c = cellOfKey(W, plan.first.fells); addJob(W, c, { id: 'coldCache', nearSite: 4, salt: 0x92, make: FINDS.disc({ type: 'cache', kind: 'cold' }), skip: (d) => d.type === 'cache' && d.kind === 'cold' }); }
  // --- landmark finds on rings drawn per seed
  const LM = [['abandoned', null, { type: 'abandoned' }, (d) => d.type === 'abandoned', 0xb1], ['geode', null, { type: 'special', kind: 'geode' }, (d) => d.type === 'special' && d.kind === 'geode', 0xb2],
    ['workshop', J.workshop, { type: 'workshop' }, (d) => d.type === 'workshop', 0xb3], ['mineralCache', J.mineralCache, { type: 'mineralCache' }, (d) => d.type === 'mineralCache', 0xb4],
    ['heatCache', J.heatCache, { type: 'cache', kind: 'heat' }, (d) => d.type === 'cache' && d.kind === 'heat', 0xb5], ['ancientMap', null, { type: 'ancientMap' }, (d) => d.type === 'ancientMap', 0xb6]];
  plan.landmarks = {};
  for (const [id, jk, disc, skip, salt] of LM) {
    const k = ringIn(W, I.LANDMARK_RINGS[id], salt, jk), host = hostOf(W, k, salt);
    addJob(W, host, { id, salt, make: FINDS.disc(disc), skip }); plan.landmarks[id] = { ring: k, cell: host.key };
  }
  // --- the mid-tier deposit minerals on rings 2-4 (needed-minerals rule)
  MID_DEPOSITS.forEach((name, i) => { const k = ringIn(W, I.MID_RINGS, 0xe1 + i), host = hostOf(W, k, 0xe1 + i); addJob(W, host, { id: 'mid:' + name, salt: 0xe1 + i, make: FINDS.deposit(name) }); });
  // --- guarantee 7: the quality lifts. Contents of the islands are known now (jobs are set); a lift changes only the tier of a hex.
  for (let gi = 0; gi < I.LIFTS.length; gi++) {
    const G = I.LIFTS[gi], jq = J.quality;
    let lo = G.rings[0], hi = G.rings[1];
    if (gi === 1 && jq >= 1) hi++;
    if (gi === 2 && jq >= 1) lo++;
    let done = false, best = null, bh = Infinity;
    for (let k = lo; k <= hi && !done; k++) {
      for (const x of ringCells(k)) {
        const c = cell(W, x.a, x.b), isl = islandOf(W, c);
        for (const h of isl.hexes) {
          const hx = isl.map.get(nk(h.q, h.r));
          if (!hx.disc || hx.disc.type !== 'deposit') continue;
          if (rolledTier(W, h.q, h.r, k) >= G.tier) { done = true; break; }
          const hh = hash32(W.S, h.q * 13 + 0x6a4a + gi, h.r * 7); if (hh < bh) { bh = hh; best = { q: h.q, r: h.r }; }
        }
        if (done) break;
      }
    }
    if (done) continue;
    if (best) plan.lifts.set(nk(best.q, best.r), G.tier);
    else {                                                                         // no deposit in the window at all: force one on a host island
      const host = hostOf(W, lo, 0xd1 + gi), mat = 'coal';
      addJob(W, host, { id: 'lift' + gi, salt: 0xd1 + gi, make: (q, r, dp) => ({ type: 'deposit', mat: MAT_INDEX[mat], w: ringW(dp) }) }); W.isl.delete(host.ck); W.memo.clear();
      const isl = islandOf(W, host), p = isl.placed.find((x) => x.id === 'lift' + gi);
      if (p) plan.lifts.set(nk(p.q, p.r), G.tier);
    }
  }
  W.isl.clear(); W.memo.clear();                                                   // the plan is final: drop what was built while it was still changing
}
const cellOfKey = (W, key) => { const [a, b] = key.split(',').map(Number); return cell(W, a, b); };

// ---------- the generator impl ----------
let lastSeed = -1, lastW = null;
function ready(seed) {
  seed >>>= 0;
  let W = lastSeed === seed ? lastW : world(seed);
  if (!W.plan) buildPlan(W);
  lastSeed = seed; lastW = W;
  return W;
}
function lookup(W, q, r) {
  const x = hexRound(q / W.s, r / W.s), k = nk(q, r), a0 = x.q, b0 = x.r;
  let c = cell(W, a0, b0);
  if (dist(q, r, c.cq, c.cr) <= c.R + 1) { const h = islandOf(W, c).map.get(k); if (h) return h; }
  for (let i = 0; i < 6; i++) {
    c = cell(W, a0 + DIRS[i][0], b0 + DIRS[i][1]);
    if (dist(q, r, c.cq, c.cr) <= c.R + 1) { const h = islandOf(W, c).map.get(k); if (h) return h; }
  }
  return SEA;
}
/** The game's hex at (q, r): the continent's shape { terrain, passable, biome, disc } plus { island: 'a,b' | null, ring, coast, laituri: ['a,b', ...] | null }. Frozen, shared. */
export function hexAtV2(seed, q, r) {
  const W = ready(seed), k = nk(q, r);
  let h = W.memo.get(k);
  if (h === undefined) { h = lookup(W, q, r); if (W.memo.size > HEX_MEMO) W.memo.clear(); W.memo.set(k, h); }
  return h;
}
// ---- bridges (K5): the sea hexes of the built bridges are passable. Memoised on the bridges array (identity + length + last key), never joined per call.
let bridgeMemo = new WeakMap();
function bridgeHexes(seed, bridges) {
  const m = bridgeMemo.get(bridges), last = bridges[bridges.length - 1];
  if (m && m.seed === seed && m.len === bridges.length && m.last === last) return m.set;
  const set = new Set();
  for (const b of bridges) {
    const p = parseBridgeKey(b); if (!p) continue;              // strict: junk keys build nothing
    const st = bridgeSite(seed, { a: p.a[0], b: p.a[1] }, { a: p.b[0], b: p.b[1] }); if (!st) continue;
    for (const h of st.hexes) set.add(nk(h.q, h.r));
  }
  bridgeMemo.set(bridges, { seed, len: bridges.length, last, set });
  return set;
}
function passableV2(seed, q, r, w) {
  const h = hexAtV2(seed, q, r);
  if (h.passable) return true;
  if (h.island === null && w && typeof w === 'object' && w.map && Array.isArray(w.map.bridges) && w.map.bridges.length) return bridgeHexes(seed >>> 0, w.map.bridges).has(nk(q, r));
  return false;
}
function qualityV2(seed, q, r) {
  const W = ready(seed), h = hexAtV2(seed, q, r);
  if (h.ring < 0) return 0;
  return Math.max(rolledTier(W, q, r, h.ring), W.plan.lifts.get(nk(q, r)) || 0);
}
/** The landmark sites of a seed (the classic shape + the new finds): { biome: {id: {q, r}} (the first island of each biome), special: {geode, pipe}, abandoned, fells, cache: {heat, cold}, workshop, mineralCache, forced }. */
function sitesV2(seed) {
  const W = ready(seed), plan = W.plan;
  if (plan.siteC) return plan.siteC;
  const first = {}, biome = {};
  for (let k = 0; k <= I.BIOME_BY_RING + 1; k++) for (const x of ringCells(k)) {
    const isl = islandOf(W, cell(W, x.a, x.b));
    if (isl.site && !biome[isl.biome] && plan.first[isl.biome] === isl.key) biome[isl.biome] = { q: isl.site.q, r: isl.site.r };
    if (k > 5) continue;
    for (const h of isl.hexes) { const d = isl.map.get(nk(h.q, h.r)).disc; if (!d) continue; const kk = d.type === 'special' ? d.kind : d.type === 'cache' ? 'cache.' + d.kind : d.type; if (!first[kk]) first[kk] = { q: h.q, r: h.r }; }
  }
  plan.siteC = { biome, special: { geode: first.geode || null, pipe: first.pipe || null }, abandoned: first.abandoned || null, fells: biome.fells || null, cache: { heat: first['cache.heat'] || null, cold: first['cache.cold'] || null },
    workshop: first.workshop || null, mineralCache: first.mineralCache || null, forced: plan.landmarks };
  return plan.siteC;
}

// ---------- public helpers (tools, tests, K5) ----------
/** The whole island of lattice cell (a, b): { a, b, key, ring, cq, cr, radius, size, sizeClass, biome, landmarks: [ids], site: {q, r} | null, placed: [{id, q, r}], hexes: [{q, r}], coast: [{q, r}], laituri: [{q, r, to: ['a,b']}], map: Map(numeric key -> hex) }. */
export function islandAt(seed, a, b) { const W = ready(seed); return islandOf(W, cell(W, a, b)); }
/** Numeric key of a hex in an island's `map` (and the hex memo). */
export const hexKey = nk;
/** The plan of a seed (harness / tests): { first: {biome: cellKey}, forced, landmarks: {id: {ring, cell}}, lifts: [[hexKey, tier]] }. */
export function worldPlan(seed) { const W = ready(seed); return { recipe: W.rc, first: W.plan.first, forced: W.plan.forced, landmarks: W.plan.landmarks, lifts: [...W.plan.lifts.entries()], spacing: W.s }; }
/** The lattice cell record of (a, b): { a, b, key, ring, cq, cr, radius, biome } (no shape built). */
export function cellInfo(seed, a, b) { const W = ready(seed), c = cell(W, a, b); return { a: c.a, b: c.b, key: c.key, ring: c.ring, cq: c.cq, cr: c.cr, radius: c.R, biome: c.biome }; }
/** K5 hook: the silhouette of an island without its contents (shape, size class, biome, ring, landmark flag) for the map view's "taso k" outline. */
export function islandSilhouette(seed, a, b) {
  const W = ready(seed), c = cell(W, a, b), sh = shapeOf(W, c);
  return { key: c.key, ring: c.ring, biome: c.biome, size: sh.list.length, sizeClass: sizeClassOf(sh.list.length), landmark: !!((c.jobs && c.jobs.length) || c.forced), hexes: sh.list, coast: sh.coast };
}
/** Drop the per-world caches (tests that measure the cold path). */
export function clearIslandCache() { worlds.clear(); lastSeed = -1; lastW = null; bridgeMemo = new WeakMap(); }

/** The hexes of the island that hex (q, r) stands on ([] at sea). */
function islandHexesV2(seed, q, r) {
  const h = hexAtV2(seed, q, r); if (!h.island) return [];
  const [a, b] = h.island.split(',').map(Number);
  return islandAt(seed, a, b).hexes;
}
/** The quality distance dvQ of a land hex (chunk 11b: the mineral cache's tier table reads it; the deposit tiers above are unchanged). Sea: 0. */
function qdistV2(seed, q, r) { const W = ready(seed), h = hexAtV2(seed, q, r); return h.ring < 0 ? 0 : dvQ(W, q, r, h.ring); }
export const ISLANDS_V2 = { hex: hexAtV2, passable: passableV2, quality: qualityV2, qdist: qdistV2, sites: sitesV2,
  islands: { site: bridgeSite, silhouette: islandSilhouette, cell: cellInfo, islandHexes: islandHexesV2 } };   // (the pure bridges model reaches these through mapApi.islandsOf)
registerMapGenerator(2, ISLANDS_V2);
