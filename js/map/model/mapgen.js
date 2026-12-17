// Deterministic endless hex map. hexAt(seed,q,r) is pure.
import { hash32, noise2 } from '../../shared/rng.js';
import { MAT_INDEX } from '../../mine/data/materials.js';
import { TERRAIN } from '../data/terrain.js';
import { RINGS, CHANCE, RELIC_MIN_D, TOWER_RADIUS, DEPOSIT_MATS, DEPOSIT_MATS_NEW, P_NEW, DRILL_MIN_D, DRILL_GUARANTEE_D,
  BIOME_MIN_D, BIOME_SITE_RANGE, BIOME_SITE_RADIUS, BIOME_REACH_D, CHANCE2, DEPOSIT_MATS_BIOME, DEPOSIT_MATS_ANY,
  VOLCANIC_MIN_D, VOLCANIC_REACH_D, VOLCANIC_SITE_RADIUS, VOLCANIC_NOISE, CHANCE4, SPECIAL_MIN_D, SPECIAL_GEODE_GUARANTEE, SPECIAL_PIPE_NEAR, CHANCE5, ANCIENT_MIN_D, CHANCE6, ABANDONED_MIN_D, ABANDONED_GUARANTEE, CHANCE7, CACHE_MIN_D, CACHE_GUARANTEE, CACHE_COLD_NEAR, CACHE_VOLCANIC_NEAR, CHANCE8, FELLS_MIN_D, FELLS_REACH_D, FELLS_SITE_RADIUS, FELLS_MOUNTAIN_R, FELLS_NOISE, CHANCE9, WORKSHOP_MIN_D, WORKSHOP_GUARANTEE, WORKSHOP_REACH_D, CHANCE10, HOARD_MIN_D, HOARD_GUARANTEE, HOARD_REACH_D, CHANCE11 } from '../data/discoveries.js';
import { RELICS } from '../data/relics.js';
import { distance, ring, line, key, neighbors, within } from './hex.js';
const PHASE2_BIOMES = ['bog', 'karst', 'desert'];       // the biomes of the phase-2 overlay (the volcanic one is a separate layer on top, see volcanicSite)

const HOME = { q: 0, r: 0 };
const dist0 = (q, r) => distance({ q, r }, HOME);

export function ringAt(d) { return RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1]; }
const RARITIES = ['Common', 'Uncommon', 'Rare'];

const guaranteeCache = new Map();
/** Per-seed guaranteed deposits and the forced-plain corridor leading to them. */
export function guarantees(seed) {
  let g = guaranteeCache.get(seed);
  if (g) return g;
  const pick = (d0, d1, salt) => {
    const cand = [];
    for (let d = d0; d <= d1; d++) cand.push(...ring(0, 0, d));
    return cand[hash32(seed, salt, 91) % cand.length];
  };
  const coal = pick(2, 3, 1001);
  const uh = hash32(seed, 1002, 92);
  const unc = pick(4, 6, 1003);
  const uncMat = uh & 1 ? MAT_INDEX.copper : MAT_INDEX.iron;
  const drill = pick(DRILL_GUARANTEE_D, DRILL_GUARANTEE_D, 1004);
  const forced = new Set();
  for (const h of [...line(HOME, coal), ...line(HOME, unc), ...line(HOME, drill)]) forced.add(key(h.q, h.r));
  g = {
    coal: { q: coal.q, r: coal.r, mat: MAT_INDEX.coal, w: ringAt(dist0(coal.q, coal.r)).w },
    unc: { q: unc.q, r: unc.r, mat: uncMat, w: ringAt(dist0(unc.q, unc.r)).w },
    drill: { q: drill.q, r: drill.r },
    forced,
  };
  if (guaranteeCache.size > 8) guaranteeCache.clear();
  guaranteeCache.set(seed, g);
  return g;
}

function terrainAt(seed, q, r) {
  const d = dist0(q, r);
  if (d <= 1) return 'plain';
  const a = noise2(seed ^ 0x51ed, q, r, 3.2);
  const b = noise2(seed ^ 0x9e37, q + 100, r - 50, 4.5);
  if (a < 0.2) return 'lake';
  if (b > 0.8) return 'mountain';
  const c = noise2(seed ^ 0x7777, q - 30, r + 70, 3);
  if (c > 0.68) return 'hill';
  if (c < 0.3) return 'forest';
  return 'plain';
}

/** The original (phase 1) hex: terrain and the discoveries every older save already knows. Never changes. */
export function hexAtBase(seed, q, r) {
  const d = dist0(q, r);
  const g = guarantees(seed);
  let terrain = terrainAt(seed, q, r);
  if (g.forced.has(key(q, r))) terrain = 'plain';
  const passable = TERRAIN[terrain].passable;
  let disc = null;
  if (d === 0) return { terrain: 'plain', passable: true, disc: null };
  if (g.coal.q === q && g.coal.r === r) disc = { type: 'deposit', mat: g.coal.mat, w: g.coal.w };
  else if (g.unc.q === q && g.unc.r === r) disc = { type: 'deposit', mat: g.unc.mat, w: g.unc.w };
  else if (g.drill.q === q && g.drill.r === r) disc = { type: 'drill' };
  else if (passable) {
    const roll = hash32(seed, q * 2 + 1, r * 2 + 7) / 4294967296;
    if (roll < CHANCE.deposit) {
      const rg = ringAt(d);
      const tot = rg.rarity[0] + rg.rarity[1] + rg.rarity[2];
      let x = (hash32(seed, q + 5000, r) / 4294967296) * tot, ri = 0;
      while (ri < 2 && x >= rg.rarity[ri]) { x -= rg.rarity[ri]; ri++; }
      const fresh = hash32(seed, q + 7000, r) % 100 < P_NEW;      // second roll: phase-1 minerals; otherwise the original pick
      const list = (fresh ? DEPOSIT_MATS_NEW : DEPOSIT_MATS)[RARITIES[ri]];
      const mat = list[hash32(seed, q, r + 5000) % list.length];
      disc = { type: 'deposit', mat: MAT_INDEX[mat], w: rg.w };
    } else if (d >= RELIC_MIN_D && roll < CHANCE.deposit + CHANCE.relic) {
      disc = { type: 'relic', id: RELICS[hash32(seed, q - 9000, r) % RELICS.length].id };
    } else if (roll < CHANCE.deposit + CHANCE.relic + CHANCE.tower && d >= 3) {
      disc = { type: 'tower', radius: TOWER_RADIUS };
    } else if (d >= DRILL_MIN_D && roll < CHANCE.deposit + CHANCE.relic + CHANCE.tower + CHANCE.drill) {
      disc = { type: 'drill' };
    }
  }
  return { terrain, passable, disc };
}

// ---------- phase 2: biome overlay, biome sites, biome deposits, lead and zinc ----------
const sitesCache = new Map();
/** Hexes reachable from home over passable terrain within BIOME_REACH_D (BFS, cached per seed inside sites()). */
export function reachable(seed, maxD = BIOME_REACH_D) {
  const seen = new Set([key(0, 0)]), out = [], queue = [HOME];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    for (const n of neighbors(c.q, c.r)) {
      const k = key(n.q, n.r);
      if (seen.has(k) || dist0(n.q, n.r) > maxD || !hexAtBase(seed, n.q, n.r).passable) continue;
      seen.add(k); queue.push(n); out.push(n);
    }
  }
  return out;
}
/** Per seed: one guaranteed biome site per biome ({biome: {q, r}}), on a reachable hex that had no discovery, inside its distance range. */
export function biomeSites(seed) {
  let s = sitesCache.get(seed);
  if (s) return s;
  const reach = reachable(seed);
  s = {};
  for (const id of PHASE2_BIOMES) {
    const rng = BIOME_SITE_RANGE[id];
    const cand = reach.filter((h) => { const d = dist0(h.q, h.r); return d >= rng[0] && d <= rng[1] && !hexAtBase(seed, h.q, h.r).disc; });
    cand.sort((a, b) => (a.q - b.q) || (a.r - b.r));        // fixed order: the pick must not depend on BFS order
    if (cand.length) { const c = cand[hash32(seed, 1100 + rng[0], 93) % cand.length]; s[id] = { q: c.q, r: c.r }; }
  }
  if (sitesCache.size > 8) sitesCache.clear();
  sitesCache.set(seed, s);
  return s;
}

/**
 * Phase-2 biome overlay ('home' | 'bog' | 'karst' | 'desert'). Tint only: never changes terrain or passability. From distance BIOME_MIN_D outward,
 * low-frequency noise makes regions; every guaranteed site also forces a small region of its biome around it.
 */
function biomeAtV2(seed, q, r) {
  const d = dist0(q, r);
  if (d < BIOME_MIN_D) return 'home';
  const sites = biomeSites(seed);
  for (const id of Object.keys(sites)) if (sites[id].q === q && sites[id].r === r) return id;
  for (const id of Object.keys(sites)) if (distance(sites[id], { q, r }) <= BIOME_SITE_RADIUS) return id;
  if (noise2(seed ^ 0xb10b, q + 300, r - 200, 7) < 0.56) return 'home';
  const t = noise2(seed ^ 0xca57, q - 90, r + 45, 13);
  return t < 0.42 ? 'bog' : t < 0.6 ? 'karst' : 'desert';
}

/** The phase-2 hex (original hex + bog / karst / desert tint + phase-2 discoveries). Frozen: hexAt only adds the volcanic layer on top of it. */
export function hexAtV2(seed, q, r) {
  const base = hexAtBase(seed, q, r);
  const d = dist0(q, r);
  if (d === 0) return { ...base, biome: 'home' };
  const biome = biomeAtV2(seed, q, r);
  if (base.disc || !base.passable) return { ...base, biome };
  const sites = biomeSites(seed);
  for (const id of Object.keys(sites)) if (sites[id].q === q && sites[id].r === r) return { ...base, biome, disc: { type: 'biome', biome: id } };
  const roll = hash32(seed, q * 3 + 11, r * 5 + 3) / 4294967296;
  let disc = null;
  if (biome !== 'home' && roll < CHANCE2.biomeDeposit) {
    const list = DEPOSIT_MATS_BIOME[biome].filter((e) => d >= e.minD);
    const tot = list.reduce((a, e) => a + e.wt, 0);
    if (tot > 0) {
      let x = (hash32(seed, q + 12000, r + 3) % 1000) / 1000 * tot, pick = list[list.length - 1];
      for (const e of list) { if (x < e.wt) { pick = e; break; } x -= e.wt; }
      disc = { type: 'deposit', mat: MAT_INDEX[pick.mat], w: ringAt(d).w };
    }
  } else if (d >= CHANCE2.leadZincMinD && roll >= 0.5 && roll < 0.5 + (base.terrain === 'hill' ? CHANCE2.leadZincHill : CHANCE2.leadZinc)) {
    const m = DEPOSIT_MATS_ANY[hash32(seed, q - 13000, r) % DEPOSIT_MATS_ANY.length];
    disc = { type: 'deposit', mat: MAT_INDEX[m], w: ringAt(d).w };
  }
  return { ...base, biome, disc };
}

// ---------- phase 4: volcanic biome. A separate layer: only hexes the phase-2 overlay calls 'home' can become volcanic, and a volcanic
// discovery only rolls on a hex that had no discovery, so no existing tint, terrain or find ever changes. ----------
const volcanoCache = new Map();
/** The guaranteed volcanic site of a seed ({q, r} or null): its own reachability search (radius 28), distance 18-24, an old-'home' hex with no discovery. */
export function volcanicSite(seed) {
  if (volcanoCache.has(seed)) return volcanoCache.get(seed);
  const rng = BIOME_SITE_RANGE.volcanic;
  const cand = reachable(seed, VOLCANIC_REACH_D).filter((h) => { const d = dist0(h.q, h.r); return d >= rng[0] && d <= rng[1] && !hexAtV2(seed, h.q, h.r).disc; });
  cand.sort((a, b) => (a.q - b.q) || (a.r - b.r));
  const pure = cand.filter((h) => biomeAtV2(seed, h.q, h.r) === 'home');         // keeps the bog / karst / desert tints as they were
  const c = pure.length ? pure[hash32(seed, 1200 + rng[0], 94) % pure.length] : null;   // only untinted hexes (the bog / karst / desert tints stay as they were); none left = no site
  if (volcanoCache.size > 8) volcanoCache.clear();
  const out = c ? { q: c.q, r: c.r } : null;
  volcanoCache.set(seed, out);
  return out;
}
/** Is the (phase-2 'home') hex part of a volcanic region? Separate noise from distance VOLCANIC_MIN_D; the site always has a small region around it. */
function volcanicAt(seed, q, r) {
  const d = dist0(q, r);
  if (d < VOLCANIC_MIN_D) return false;
  const s = volcanicSite(seed);
  if (s && distance(s, { q, r }) <= VOLCANIC_SITE_RADIUS) return true;
  return noise2(seed ^ 0x701c, q + 500, r - 300, VOLCANIC_NOISE.scale) > VOLCANIC_NOISE.thr;
}
/** Biome overlay ('home' | 'bog' | 'karst' | 'desert' | 'volcanic'). Tint only: never changes terrain or passability. */
export function biomeAt(seed, q, r) {
  const b = biomeAtV2(seed, q, r);
  return b === 'home' && volcanicAt(seed, q, r) ? 'volcanic' : b;
}
/** Every guaranteed biome site of a seed ({biome: {q, r}}), the volcanic one included. */
export function allBiomeSites(seed) {
  const s = { ...biomeSites(seed) }, v = volcanicSite(seed);
  if (v) s.volcanic = v;
  return s;
}

/** hexAt = the phase-2 hex plus the volcanic layer (tint, the volcanic site and volcanic deposits; only where the phase-2 hex had no discovery). */
export function hexAt(seed, q, r) {
  const v2 = hexAtV2(seed, q, r);
  if (v2.biome !== 'home' || dist0(q, r) < VOLCANIC_MIN_D || !volcanicAt(seed, q, r)) return v2;
  const biome = 'volcanic';
  if (v2.disc || !v2.passable) return { ...v2, biome };
  const s = volcanicSite(seed), d = dist0(q, r);
  if (s && s.q === q && s.r === r) return { ...v2, biome, disc: { type: 'biome', biome } };
  const roll = hash32(seed, q * 3 + 11, r * 5 + 3) / 4294967296;
  if (roll < CHANCE4.volcanicDeposit) {
    const list = DEPOSIT_MATS_BIOME.volcanic.filter((e) => d >= e.minD);
    const tot = list.reduce((a, e) => a + e.wt, 0);
    if (tot > 0) {
      let x = (hash32(seed, q + 14000, r + 3) % 1000) / 1000 * tot, pick = list[list.length - 1];
      for (const e of list) { if (x < e.wt) { pick = e; break; } x -= e.wt; }
      return { ...v2, biome, disc: { type: 'deposit', mat: MAT_INDEX[pick.mat], w: ringAt(d).w } };
    }
  }
  return { ...v2, biome };
}

// ---------- phase 4, chunk 4: special finds (geode field, kimberlite pipe). A layer on top of hexAt: hexAt itself is frozen. They only roll on a
// passable hex where hexAt has no find, with their own salts, so no earlier terrain, tint or find ever changes. ----------
const specialCache = new Map();
/** The guaranteed special finds of a seed: { geode: {q,r}|null, pipe: {q,r}|null }. Geode: distance 12-16; pipe: volcanic hex within 3 of the volcanic site. Both on free, reachable hexes. */
export function specialSites(seed) {
  let s = specialCache.get(seed);
  if (s) return s;
  const reach = reachable(seed, VOLCANIC_REACH_D);
  const free = (h) => { const x = hexAt(seed, h.q, h.r); return x.passable && !x.disc; };
  const byOrder = (a, b) => (a.q - b.q) || (a.r - b.r);
  const gc = reach.filter((h) => { const d = dist0(h.q, h.r); return d >= SPECIAL_GEODE_GUARANTEE[0] && d <= SPECIAL_GEODE_GUARANTEE[1] && free(h); }).sort(byOrder);
  const geode = gc.length ? gc[hash32(seed, 1300, 95) % gc.length] : null;
  const v = volcanicSite(seed);
  const pc = v ? reach.filter((h) => distance(h, v) <= SPECIAL_PIPE_NEAR && free(h) && hexAt(seed, h.q, h.r).biome === 'volcanic' && !(geode && geode.q === h.q && geode.r === h.r)).sort(byOrder) : [];
  const pipe = pc.length ? pc[hash32(seed, 1310, 96) % pc.length] : null;
  s = { geode: geode ? { q: geode.q, r: geode.r } : null, pipe: pipe ? { q: pipe.q, r: pipe.r } : null };
  if (specialCache.size > 8) specialCache.clear();
  specialCache.set(seed, s);
  return s;
}

/** hexAt plus the special finds ({type:'special', kind:'geode'|'pipe'}) and the ancient map ({type:'ancientMap'}) (chunks 4-5; frozen: the abandoned mine below only rolls where this has no find). */
export function hexAtChunk5(seed, q, r) {
  const h = hexAt(seed, q, r);
  const d = dist0(q, r);
  if (h.disc || !h.passable || d < Math.min(SPECIAL_MIN_D, ANCIENT_MIN_D)) return h;
  if (d >= SPECIAL_MIN_D) {
    const s = specialSites(seed);
    if (s.geode && s.geode.q === q && s.geode.r === r) return { ...h, disc: { type: 'special', kind: 'geode' } };
    if (s.pipe && s.pipe.q === q && s.pipe.r === r) return { ...h, disc: { type: 'special', kind: 'pipe' } };
    const roll = hash32(seed, q * 7 + 29, r * 13 + 17) / 4294967296;
    if (roll < CHANCE5.geode) return { ...h, disc: { type: 'special', kind: 'geode' } };
    if (h.biome === 'volcanic' && roll >= 0.5 && roll < 0.5 + CHANCE5.pipe) return { ...h, disc: { type: 'special', kind: 'pipe' } };
  }
  if (hash32(seed, q * 19 + 41, r * 23 + 5) / 4294967296 < CHANCE6.ancientMap) return { ...h, disc: { type: 'ancientMap' } };   // own salt: independent of every earlier roll
  return h;
}

// ---------- phase 4, chunk 6/7: the abandoned mine ({type:'abandoned'}). A layer on top of everything above: it only rolls on a passable hex where hexAtChunk5 has no
// find at all (so no deposit, relic, special find or ancient map ever changes), with its own hash salt. One is guaranteed at distance 9-13 on a reachable free hex. ----------
const abandonedCache = new Map();
/** The guaranteed abandoned mine of a seed ({q, r} or null): distance ABANDONED_GUARANTEE, reachable over passable terrain, a hex with no other find. */
export function abandonedSite(seed) {
  if (abandonedCache.has(seed)) return abandonedCache.get(seed);
  const rng = ABANDONED_GUARANTEE;
  const cand = reachable(seed, rng[1] + 2).filter((h) => { const d = dist0(h.q, h.r); if (d < rng[0] || d > rng[1]) return false; const x = hexAtChunk5(seed, h.q, h.r); return x.passable && !x.disc; });
  cand.sort((a, b) => (a.q - b.q) || (a.r - b.r));
  const c = cand.length ? cand[hash32(seed, 1320, 97) % cand.length] : null;
  if (abandonedCache.size > 8) abandonedCache.clear();
  const out = c ? { q: c.q, r: c.r } : null;
  abandonedCache.set(seed, out);
  return out;
}

/** hexAtChunk5 plus the abandoned mine ({type:'abandoned'}). Frozen: the gear cache below only rolls where this has no find. */
export function hexAtChunk7(seed, q, r) {
  const h = hexAtChunk5(seed, q, r);
  const d = dist0(q, r);
  if (h.disc || !h.passable || d < ABANDONED_MIN_D) return h;
  const s = abandonedSite(seed);
  if ((s && s.q === q && s.r === r) || hash32(seed, q * 29 + 53, r * 31 + 11) / 4294967296 < CHANCE7.abandoned) return { ...h, disc: { type: 'abandoned' } };
  return h;
}

// ---------- phase 4.5, chunk 7: the gear cache ({type:'cache', kind:'heat'|'cold'}). A layer on top of hexAtChunk7: only on a passable hex with no find, own salts.
// Heat gear lies in or near volcanic regions, cold gear near the fells site (chunk 8); elsewhere the hex hash decides. One heat cache is guaranteed at distance
// CACHE_GUARANTEE, and one cold cache within CACHE_COLD_NEAR of the fells site (fellsSite below, chunk 8; a seed without a fells site has none). ----------
/** Per seed: the guaranteed heat cache ({q, r} or null): distance CACHE_GUARANTEE on a reachable hex with no find in hexAtChunk7. Independent of the fells (so the heat caches of earlier versions never move). */
const heatCacheCache = new Map();
const byOrder = (a, b) => (a.q - b.q) || (a.r - b.r);
const isFree = (h) => h.passable && !h.disc;
const rollsCache = (seed, q, r) => dist0(q, r) >= CACHE_MIN_D && hash32(seed, q * 37 + 71, r * 41 + 13) / 4294967296 < CHANCE8.cache;   // a random gear cache lands here (hexAtFull)
function heatCacheSite(seed) {
  if (heatCacheCache.has(seed)) return heatCacheCache.get(seed);
  const hc = reachable(seed, VOLCANIC_REACH_D).filter((h) => { const d = dist0(h.q, h.r); return d >= CACHE_GUARANTEE[0] && d <= CACHE_GUARANTEE[1] && isFree(hexAtChunk7(seed, h.q, h.r)); }).sort(byOrder);
  const out = hc.length ? hc[hash32(seed, 1330, 98) % hc.length] : null;
  if (heatCacheCache.size > 8) heatCacheCache.clear();
  heatCacheCache.set(seed, out);
  return out;
}

// ---------- phase 4.5, chunk 8: the fells (Tunturi), the cold region. A layer on top of hexAtFull (hexAtFells below), only on 'home' hexes with no find (see the RULE above cacheSites). ----------
const nearMountain = (seed, q, r) => within(q, r, FELLS_MOUNTAIN_R).some((h) => hexAtBase(seed, h.q, h.r).terrain === 'mountain');
const fellsReachCache = new Map();
/** Hexes reachable from home over passable terrain within FELLS_REACH_D: the fells site's own reachability search, cached per seed. */
function fellsReach(seed) {
  let r = fellsReachCache.get(seed);
  if (!r) { r = reachable(seed, FELLS_REACH_D); if (fellsReachCache.size > 8) fellsReachCache.clear(); fellsReachCache.set(seed, r); }
  return r;
}
const fellsSiteCache = new Map();
/**
 * The fells (cold region) site of a seed ({q, r} or null): distance 12-18 on a reachable hex that is 'home' and carries no find in hexAtFull (no deposit, special find, abandoned mine, random
 * cache or guaranteed heat cache; the guaranteed cold cache is placed around it and never on it). Prefers hexes near mountains. Reads only layers below the cache layer, so it does not depend on cacheSites.
 */
export function fellsSite(seed) {
  if (fellsSiteCache.has(seed)) return fellsSiteCache.get(seed);
  const rng = BIOME_SITE_RANGE.fells, heat = heatCacheSite(seed);
  const cand = fellsReach(seed).filter((h) => {
    const d = dist0(h.q, h.r);
    if (d < rng[0] || d > rng[1] || (heat && heat.q === h.q && heat.r === h.r) || rollsCache(seed, h.q, h.r) || biomeAt(seed, h.q, h.r) !== 'home') return false;
    return isFree(hexAtChunk7(seed, h.q, h.r));
  }).sort(byOrder);
  const near = cand.filter((h) => nearMountain(seed, h.q, h.r)), pool = near.length ? near : cand;
  const c = pool.length ? pool[hash32(seed, 1400, 100) % pool.length] : null;
  if (fellsSiteCache.size > 8) fellsSiteCache.clear();
  const out = c ? { q: c.q, r: c.r } : null;
  fellsSiteCache.set(seed, out);
  return out;
}
/** Is the hex part of a fells region? (distance FELLS_MIN_D and out; the site always has a small region; otherwise hexes near a mountain where a low-frequency noise is high.) */
function fellsRegion(seed, q, r) {
  if (dist0(q, r) < FELLS_MIN_D) return false;
  const s = fellsSite(seed);
  if (s && distance(s, { q, r }) <= FELLS_SITE_RADIUS) return true;
  return nearMountain(seed, q, r) && noise2(seed ^ 0xfe11, q - 700, r + 400, FELLS_NOISE.scale) > FELLS_NOISE.thr;
}
const cacheCache = new Map();
/** The guaranteed gear caches of a seed: { heat: {q,r}|null, cold: {q,r}|null }, on reachable hexes that hold no other find. */
// RULE for the fells layer (chunk 8): it must go on top of hexAtFull ONLY on hexes without a find (no disc), because a cache's kind
// (cacheKindAt) depends on fellsSite, so a hex that becomes a fells hex would flip a cache from heat to cold. Claimed caches store their kind
// in map.caches, so they never change. Unclaimed caches may change kind only if the fells site itself moves (it does not for a given seed).
export function cacheSites(seed) {
  let s = cacheCache.get(seed);
  if (s) return s;
  const reach = reachable(seed, VOLCANIC_REACH_D), heat = heatCacheSite(seed), f = fellsSite(seed);
  // the cold guarantee: a new cache within CACHE_COLD_NEAR of the fells site, never on the site, on the heat cache, on a volcanic hex (those hold heat gear) or on a random cache (those keep their place; only their kind may follow cacheKindAt)
  const cc = f ? reach.filter((h) => distance(h, f) <= CACHE_COLD_NEAR && dist0(h.q, h.r) >= CACHE_MIN_D && isFree(hexAtChunk7(seed, h.q, h.r)) && !(h.q === f.q && h.r === f.r) && !(heat && heat.q === h.q && heat.r === h.r) && !rollsCache(seed, h.q, h.r) && biomeAt(seed, h.q, h.r) !== 'volcanic').sort(byOrder) : [];
  const cold = cc.length ? cc[hash32(seed, 1340, 99) % cc.length] : null;
  s = { heat: heat ? { q: heat.q, r: heat.r } : null, cold: cold ? { q: cold.q, r: cold.r } : null };
  if (cacheCache.size > 8) cacheCache.clear();
  cacheCache.set(seed, s);
  return s;
}
/** Kind of a rolled cache at (q, r): heat in or near a volcanic region, cold near the fells site, otherwise the hex hash. */
function cacheKindAt(seed, q, r) {
  if (volcanicAt(seed, q, r) && biomeAtV2(seed, q, r) === 'home') return 'heat';
  for (const h of within(q, r, CACHE_VOLCANIC_NEAR)) if (dist0(h.q, h.r) >= VOLCANIC_MIN_D && biomeAtV2(seed, h.q, h.r) === 'home' && volcanicAt(seed, h.q, h.r)) return 'heat';
  const f = fellsSite(seed);
  if (f && distance(f, { q, r }) <= CACHE_COLD_NEAR + 2) return 'cold';
  return hash32(seed, q * 43 + 5, r * 47 + 19) & 1 ? 'cold' : 'heat';
}

/** The full hex used by the game: hexAtChunk7 plus the gear cache ({type:'cache', kind}). Everything else is unchanged. */
export function hexAtFull(seed, q, r) {
  const h = hexAtChunk7(seed, q, r);
  const d = dist0(q, r);
  if (h.disc || !h.passable || d < CACHE_MIN_D) return h;
  const s = cacheSites(seed);
  if (s.heat && s.heat.q === q && s.heat.r === r) return { ...h, disc: { type: 'cache', kind: 'heat' } };
  if (s.cold && s.cold.q === q && s.cold.r === r) return { ...h, disc: { type: 'cache', kind: 'cold' } };
  if (hash32(seed, q * 37 + 71, r * 41 + 13) / 4294967296 < CHANCE8.cache) return { ...h, disc: { type: 'cache', kind: cacheKindAt(seed, q, r) } };
  return h;
}

// ---------- phase 4.5, chunk 8: the game's hex = hexAtFull plus the fells layer ({biome: 'fells'}, the fells site {type:'biome', biome:'fells'}, scheelite deposits). Only a hex that is 'home' with NO find
// changes, so hexAtFull (and every frozen fixture it is compared with) stays as it was. The one thing that moves: with a fells site, random gear caches near it roll cold gear (cacheKindAt) and one new
// cold cache is guaranteed there (cacheSites). ----------
export function hexAtFells(seed, q, r) {
  const h = hexAtFull(seed, q, r);
  if (h.disc || h.biome !== 'home' || !fellsRegion(seed, q, r)) return h;
  const biome = 'fells';
  if (!h.passable) return { ...h, biome };
  const s = fellsSite(seed), d = dist0(q, r);
  if (s && s.q === q && s.r === r) return { ...h, biome, disc: { type: 'biome', biome } };
  if (hash32(seed, q * 5 + 17, r * 7 + 9) / 4294967296 < CHANCE9.fellsDeposit) {
    const list = DEPOSIT_MATS_BIOME.fells.filter((e) => d >= e.minD), tot = list.reduce((a, e) => a + e.wt, 0);
    if (tot > 0) {
      let x = (hash32(seed, q + 15000, r + 3) % 1000) / 1000 * tot, pick = list[list.length - 1];
      for (const e of list) { if (x < e.wt) { pick = e; break; } x -= e.wt; }
      return { ...h, biome, disc: { type: 'deposit', mat: MAT_INDEX[pick.mat], w: ringAt(d).w } };
    }
  }
  return { ...h, biome };
}

// ---------- phase 5, chunk 10: Mestaripaja ({type:'workshop'}). The game's hex of map code 1 = hexAtFells plus this layer. A workshop only lands on a passable hex where hexAtFells has
// NO find (so every frozen layer and fixture below stays exactly as it was), with its own hash salt; one is guaranteed at distance WORKSHOP_GUARANTEE on a reachable free hex. ----------
const workshopCache = new Map();
/** The guaranteed workshop of a seed ({q, r} or null): distance 12-16, reachable from home within WORKSHOP_REACH_D, a passable hex with no find in hexAtFells. */
export function workshopSite(seed) {
  if (workshopCache.has(seed)) return workshopCache.get(seed);
  const rng = WORKSHOP_GUARANTEE;
  const cand = reachable(seed, WORKSHOP_REACH_D).filter((h) => { const d = dist0(h.q, h.r); return d >= rng[0] && d <= rng[1] && isFree(hexAtFells(seed, h.q, h.r)); }).sort(byOrder);
  const c = cand.length ? cand[hash32(seed, 1500, 101) % cand.length] : null;
  if (workshopCache.size > 8) workshopCache.clear();
  const out = c ? { q: c.q, r: c.r } : null;
  workshopCache.set(seed, out);
  return out;
}
/** The game's hex (map code 1): hexAtFells plus the workshop. */
export function hexAtWorkshop(seed, q, r) {
  const h = hexAtFells(seed, q, r);
  if (h.disc || !h.passable || dist0(q, r) < WORKSHOP_MIN_D) return h;
  const s = workshopSite(seed);
  if ((s && s.q === q && s.r === r) || hash32(seed, q * 53 + 89, r * 59 + 23) / 4294967296 < CHANCE10.workshop) return { ...h, disc: { type: 'workshop' } };
  return h;
}

// ---------- phase 5, chunk 11b: Mineraalikätkö ({type:'mineralCache'}). The game's hex of map code 1 = hexAtWorkshop plus this layer. A cache only lands on a passable hex where
// hexAtWorkshop has NO find (so every frozen layer, fixture and workshop below stays exactly as it was), with its own hash salt; one is guaranteed at distance HOARD_GUARANTEE on a
// reachable free hex. Its quality tier is rolled separately (map/model/hoardMap.js hoardTier). ----------
const hoardCache = new Map();
/** The guaranteed mineral cache of a seed ({q, r} or null): distance 9-13, reachable from home within HOARD_REACH_D, a passable hex with no find in hexAtWorkshop. */
export function hoardSite(seed) {
  if (hoardCache.has(seed)) return hoardCache.get(seed);
  const rng = HOARD_GUARANTEE;
  const cand = reachable(seed, HOARD_REACH_D).filter((h) => { const d = dist0(h.q, h.r); return d >= rng[0] && d <= rng[1] && isFree(hexAtWorkshop(seed, h.q, h.r)); }).sort(byOrder);
  const c = cand.length ? cand[hash32(seed, 1600, 117) % cand.length] : null;
  if (hoardCache.size > 8) hoardCache.clear();
  const out = c ? { q: c.q, r: c.r } : null;
  hoardCache.set(seed, out);
  return out;
}
/** Does the random roll of the cache layer hit (q, r)? (0.25 % per free hex from HOARD_MIN_D; own salt) */
export const rollsHoard = (seed, q, r) => hash32(seed, q * 67 + 0x4b1, r * 71 + 37) / 4294967296 < CHANCE11.hoard;
/** The game's hex (map code 1): hexAtWorkshop plus the mineral cache. */
export function hexAtHoard(seed, q, r) {
  const h = hexAtWorkshop(seed, q, r);
  if (h.disc || !h.passable || dist0(q, r) < HOARD_MIN_D) return h;
  const s = hoardSite(seed);
  if ((s && s.q === q && s.r === r) || rollsHoard(seed, q, r)) return { ...h, disc: { type: 'mineralCache' } };
  return h;
}
