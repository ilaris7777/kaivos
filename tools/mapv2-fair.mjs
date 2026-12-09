// Kartta 2 (K3 / K4): measurements of the real hexes of a world through mapApi (map code 3 = the continent, code 2 = the islands: the *Islands functions below, windows counted in island rings): the section 1 guarantees (fairness), the section 3 hex metrics and the
// needed-minerals check on real hexes. Shared by tools/mapv2-sim.mjs and tests/mapgen2.test.js. Independent of the generator's own plan: it walks the hexes with hexOf / passableOf like the game does.
import { hexOf, qualityOf } from '../js/map/model/mapApi.js';
import { passableOf } from '../js/map/model/mapApi.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMinerals } from '../js/map/data/neededMinerals.js';
import { sourceOf, STAGE_D, SITE_EXTRA_D } from '../js/map/data/neededMinerals.js';
import { BIOMES_V2 } from '../js/map/data/mapv2.js';
import { GUARANTEES } from '../js/map/data/quality.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { DEPOSIT_MATS, DEPOSIT_MATS_NEW, DEPOSIT_MATS_ANY } from '../js/map/data/discoveries.js';
import { DIRS, within } from '../js/map/model/hex.js';
import { islandAt, ringCells, cellInfo, worldPlan, bridgeSite } from '../js/map/model/islandgen.js';   // registers map code 2
import { LIFTS } from '../js/map/data/islands.js';

export const world = (seed, code = 3) => ({ seed: seed >>> 0, map: { version: code } });
const D0 = (q, r) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
const dist = (a, b) => D0(a.q - b.q, a.r - b.r);

/** Hexes reachable from home over passable hexes within maxD: [{q, r, d}] (home excluded). */
export function reachList(w, maxD = 50) {
  const seen = new Set(['0,0']), out = [], queue = [[0, 0]];
  for (let i = 0; i < queue.length; i++) {
    const [cq, cr] = queue[i];
    for (const [dq, dr] of DIRS) {
      const q = cq + dq, r = cr + dr, k = q + ',' + r;
      if (seen.has(k)) continue;
      const d = D0(q, r);
      if (d > maxD || !passableOf(w, q, r)) continue;
      seen.add(k); queue.push([q, r]); out.push({ q, r, d });
    }
  }
  return out;
}

/** The section 1 guarantees of one world, measured on the real hexes. -> { ok, fails: [string], ... } */
export function fairness(seed, code = 3) {
  if (code === 2) return fairnessIslands(seed);
  const w = world(seed, code), rc = worldRecipe(seed, code), R = reachList(w, 50), fails = [];
  const hexes = R.map((h) => ({ ...h, x: hexOf(w, h.q, h.r) }));
  const dep = (name, lo, hi) => hexes.some((h) => h.d >= lo && h.d <= hi && h.x.disc && h.x.disc.type === 'deposit' && h.x.disc.mat === MAT_INDEX[name]);
  const find = (lo, hi, f) => hexes.some((h) => h.d >= lo && h.d <= hi && h.x.disc && f(h.x.disc));
  if (!dep('coal', 2, 3)) fails.push('coal d2-3');
  for (const m of ['iron', 'copper']) if (!dep(m, 1, 6)) fails.push(m + ' d<=6');
  for (const m of ['tin', 'quartz']) if (!dep(m, 1, 10)) fails.push(m + ' d<=10');
  if (!find(3, 9, (d) => d.type === 'drill')) fails.push('drill d3-9');
  const sites = hexes.filter((h) => h.x.disc && h.x.disc.type === 'biome').sort((a, b) => a.d - b.d || a.q - b.q || a.r - b.r);
  if (!sites.length || sites[0].d > 12 || sites[0].d < 6) fails.push('first biome d6-12 (' + (sites.length ? sites[0].d : 'none') + ')');
  else if (rc.scarce.includes(sites[0].x.disc.biome)) fails.push('first biome is scarce');
  if (!find(1, 20, (d) => d.type === 'cache' && d.kind === 'heat')) fails.push('heat cache d<=20');
  const fs = sites.find((s) => s.x.disc.biome === 'fells');
  if (!fs) fails.push('fells site');
  else if (!hexes.some((h) => h.x.disc && h.x.disc.type === 'cache' && h.x.disc.kind === 'cold' && dist(h, fs) <= 4)) fails.push('cold cache near fells site');
  const vs = sites.find((s) => s.x.disc.biome === 'volcanic');
  if (!vs) fails.push('volcanic site');
  else if (!hexes.some((h) => h.x.disc && h.x.disc.type === 'special' && h.x.disc.kind === 'pipe' && dist(h, vs) <= 3)) fails.push('pipe near volcanic site');
  for (const b of BIOMES_V2) { const s = sites.find((x) => x.x.disc.biome === b); if (!s || s.d > 45) fails.push('biome ' + b + ' by d45 (' + (s ? s.d : 'none') + ')'); }
  for (const t of ['workshop', 'mineralCache']) if (!find(1, 20, (d) => d.type === t)) fails.push(t + ' d<=20');
  for (let gi = 0; gi < GUARANTEES.length; gi++) {
    const G = GUARANTEES[gi], from = Math.max(3, G.from + rc.jitter.quality), to = Math.max(from + 1, G.to);
    if (!hexes.some((h) => h.d >= from && h.d <= to && h.x.disc && h.x.disc.type === 'deposit' && qualityOf(w, h.q, h.r) >= G.tier)) fails.push('quality lift ' + gi);
  }
  return { ok: fails.length === 0, fails, sites };
}

const pct = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
export const stat = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); return { mean: +m.toFixed(3), cv: +(sd / (m || 1)).toFixed(2), p10: +pct(v, 0.1).toFixed(3), p90: +pct(v, 0.9).toFixed(3) }; };

/** Per-seed hex measurements inside radius R (default 20): find counts by category, biome shares, passable share, the sites (reachable) per biome. */
export function hexMetrics(seed, code = 3, Rad = 20) {
  if (code === 2) return hexMetricsIslands(seed);
  const w = world(seed, code), counts = {}, biomeN = {};
  let tot = 0, pass = 0;
  for (const h of within(0, 0, Rad)) {
    const x = hexOf(w, h.q, h.r); tot++; if (x.passable) pass++;
    biomeN[x.biome] = (biomeN[x.biome] || 0) + 1;
    if (x.disc) { const k = x.disc.type === 'special' ? x.disc.kind : x.disc.type; counts[k] = (counts[k] || 0) + 1; }
  }
  const sites = reachList(w, 50).map((h) => ({ ...h, x: hexOf(w, h.q, h.r) })).filter((h) => h.x.disc && h.x.disc.type === 'biome').sort((a, b) => a.d - b.d || a.q - b.q || a.r - b.r);
  const first = {}; for (const s of sites) if (!(s.x.disc.biome in first)) first[s.x.disc.biome] = s.d;
  const within20 = new Set(sites.filter((s) => s.d <= 20).map((s) => s.x.disc.biome));
  const shares = {}; for (const b of ['home', ...BIOMES_V2]) shares[b] = (biomeN[b] || 0) / tot;
  return { counts, shares, pass: pass / tot, first, distinct: within20.size, firstBiome: sites.length ? sites[0].x.disc.biome : null, firstD: sites.length ? sites[0].d : 99 };
}

/** Which needed minerals are reachable within their window on the real hexes of a world. -> [{ mat, stage, via, window, n (finds), ok }]; deposits: >= 1 reachable deposit of the mineral within the window; biome ones: a reachable site of
 *  the biome within the window (the mineral's SITE_EXTRA included); geode / special: a reachable geode / ancient map within the window; rock: always. */
export function neededReal(seed, code = 3) {
  if (code === 2) return neededRealIslands(seed);
  const w = world(seed, code), R = reachList(w, 50).map((h) => ({ ...h, x: hexOf(w, h.q, h.r) })), rows = [];
  for (const n of neededMinerals()) {
    const src = sourceOf(n.mat), win = STAGE_D[n.stage], idx = MAT_INDEX[n.mat];
    let cnt = 0;
    if (src.via === 'rock') cnt = 1;
    else if (src.via === 'deposit') cnt = R.filter((h) => h.d <= win && h.x.disc && h.x.disc.type === 'deposit' && h.x.disc.mat === idx).length;
    else if (src.via === 'biome') cnt = R.filter((h) => h.d + (SITE_EXTRA_D[n.mat] || 0) <= win && h.x.disc && h.x.disc.type === 'biome' && src.biomes.includes(h.x.disc.biome)).length;
    else if (src.via === 'geode') cnt = R.filter((h) => h.d <= win && h.x.disc && h.x.disc.type === 'special' && h.x.disc.kind === 'geode').length;
    else if (src.via === 'special') cnt = R.filter((h) => h.d <= win && h.x.disc && h.x.disc.type === 'ancientMap').length;
    rows.push({ mat: n.mat, stage: n.stage, via: src.via, window: win, n: cnt, ok: cnt > 0 });
  }
  return rows;
}
export { DEPOSIT_MATS, DEPOSIT_MATS_NEW, DEPOSIT_MATS_ANY };

/** A hex in one short string (the frozen fixtures): 'q,r terrain biome disc[ tier]'; disc = type[:field...] ('-' none); a deposit carries its quality tier. */
export function encodeHex(w, q, r) {
  const x = hexOf(w, q, r), d = x.disc;
  const isl = x.island != null ? ` i${x.island}${x.coast ? 'c' : ''}${x.laituri ? 'L' + x.laituri.join('/') : ''}` : '';   // map code 2: island, coast, laituri (the neighbours it bridges to)
  let ds = '-';
  if (d) {
    ds = d.type === 'deposit' ? `deposit:${d.mat}:${d.w}:${qualityOf(w, q, r)}` : d.type === 'biome' ? 'biome:' + d.biome : d.type === 'special' ? 'special:' + d.kind : d.type === 'cache' ? 'cache:' + d.kind : d.type === 'relic' ? 'relic:' + d.id : d.type === 'tower' ? 'tower:' + d.radius : d.type;
  }
  return `${q},${r} ${x.terrain[0]}${x.passable ? '' : '!'} ${x.biome} ${ds}${isl}`;
}
/** The recipe fields a fixture pins. */
export function recipeSummary(seed, code = 3) {
  const rc = worldRecipe(seed, code);
  return { theme: rc.theme ? rc.theme.id : null, scarce: rc.scarce.join(','), ...(code === 2 ? { spacing: rc.spacing, radiusShift: +rc.radiusShift.toFixed(4) } : { cell: rc.cell }), homeShare: +rc.homeShare.toFixed(4), style: rc.style.deposit + '/' + rc.style.special, lake: +rc.terrain.lake.toFixed(4), qualityShift: +rc.qualityShift.toFixed(4) };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Map code 2 (Saaristo, K4). Windows are island rings (ring k = k bridges from the start island): early = rings 0-1, mid <= 4, late <= 7 (the plan's rings stand for the continent's d 15 / 30 / 50).
export const ISLAND_WINDOW = { early: 1, mid: 4, late: 7 };
const RING_OF_STAGE = (stage) => ISLAND_WINDOW[stage];
const SCAN_RING = 4;                         // the finds of rings <= 4 are measured on real hexes (61 islands); the biome of rings 5-7 is read from the cell (a biome island always has its site)
/** Calls f(q, r, x (the real hex), ring, island) for the land hexes of rings lo..hi in ring order until f returns true; true when it did. */
function scanRings(seed, lo, hi, f) {
  const w = world(seed, 2);
  for (let k = lo; k <= hi; k++) for (const c of ringCells(k)) {
    const I = islandAt(seed, c.a, c.b);
    for (const h of I.hexes) if (f(h.q, h.r, hexOf(w, h.q, h.r), k, I)) return true;
  }
  return false;
}
const isDep = (name) => (d) => d && d.type === 'deposit' && d.mat === MAT_INDEX[name];
/** Does ring <= maxRing hold a find that passes `pred(disc)`? (rings <= SCAN_RING on real hexes, beyond on real hexes only until found) */
const holds = (seed, maxRing, pred, lo = 0) => scanRings(seed, lo, maxRing, (q, r, x) => !!x.disc && pred(x.disc));

/** The section 1 guarantees of one island world, measured on the real hexes. -> { ok, fails } (same contract as fairness for the continent). */
export function fairnessIslands(seed) {
  const w = world(seed, 2), rc = worldRecipe(seed, 2), fails = [], I0 = islandAt(seed, 0, 0);
  if (I0.size !== 91) fails.push('start island ' + I0.size + ' hexes');
  const at = (name, lo, hi) => I0.hexes.some((h) => { const x = hexOf(w, h.q, h.r), d = D0(h.q, h.r); return d >= lo && d <= hi && isDep(name)(x.disc); });
  if (!at('coal', 2, 3)) fails.push('coal on the start island d2-3');
  for (const m of ['iron', 'copper', 'tin', 'quartz']) if (!at(m, 1, 5)) fails.push(m + ' on the start island');
  if (!I0.hexes.some((h) => { const x = hexOf(w, h.q, h.r); return x.disc && x.disc.type === 'drill' && D0(h.q, h.r) >= 3; })) fails.push('drill site on the start island');
  // biomes: the first biome island at ring 1 (not scarce); every biome by ring 7 (an island of the biome has its site hex)
  const bio = (k) => ringCells(k).map((c) => cellInfo(seed, c.a, c.b));
  const r1 = bio(1).filter((c) => c.biome !== 'home');
  if (!r1.length) fails.push('first biome island at ring 1'); else if (r1.every((c) => rc.scarce.includes(c.biome))) fails.push('ring-1 biome is scarce');
  const ringOfBiome = {};
  for (let k = 1; k <= 7; k++) for (const c of bio(k)) if (c.biome !== 'home' && !(c.biome in ringOfBiome)) ringOfBiome[c.biome] = k;
  for (const b of BIOMES_V2) if (!(b in ringOfBiome)) fails.push('biome ' + b + ' by ring 7');
  for (let k = 1; k < rc.inner; k++) for (const c of bio(k)) if (rc.scarce.includes(c.biome)) fails.push('scarce ' + c.biome + ' at ring ' + k);
  const siteOf = (b) => { let best = null; const k = ringOfBiome[b]; if (!k) return null; for (const c of ringCells(k)) { const I = islandAt(seed, c.a, c.b); if (I.biome === b && I.site) { best = { k, I }; break; } } return best; };
  for (const b of ['volcanic', 'fells']) {
    const s = siteOf(b);
    if (!s) { fails.push(b + ' site'); continue; }
    const first = ringCells(s.k).map((c) => islandAt(seed, c.a, c.b)).filter((I) => I.biome === b && I.site);
    if (b === 'volcanic' && !first.some((I) => I.hexes.some((h) => { const d = hexOf(w, h.q, h.r).disc; return d && d.type === 'special' && d.kind === 'pipe' && D0(h.q - I.site.q, h.r - I.site.r) <= 3; }))) fails.push('pipe near volcanic site');
    if (b === 'fells' && !first.some((I) => I.hexes.some((h) => { const d = hexOf(w, h.q, h.r).disc; return d && d.type === 'cache' && d.kind === 'cold' && D0(h.q - I.site.q, h.r - I.site.r) <= 4; }))) fails.push('cold cache near fells site');
  }
  if (!holds(seed, 4, (d) => d.type === 'cache' && d.kind === 'heat')) fails.push('heat cache by ring 4');
  for (const [t, ring] of [['workshop', 3], ['mineralCache', 3], ['abandoned', 3]]) if (!holds(seed, ring, (d) => d.type === t)) fails.push(t + ' by ring ' + ring);
  if (!holds(seed, 4, (d) => d.type === 'special' && d.kind === 'geode')) fails.push('geode by ring 4');
  // quality lifts: a deposit of the tier in the window (rings <= hi)
  const J = rc.jitter.quality, HI = LIFTS.map((G, gi) => G.rings[1] + (gi === 1 && J >= 1 ? 1 : 0)), LO = LIFTS.map((G) => Math.min(1, G.rings[0]));   // K7: the Harvinainen lift sits on the start island (rings 0-0)
  for (let gi = 0; gi < GUARANTEES.length; gi++) if (!scanRings(seed, LO[gi], HI[gi], (q, r, x) => x.disc && x.disc.type === 'deposit' && qualityOf(w, q, r) >= GUARANTEES[gi].tier)) fails.push('quality lift ' + gi);
  return { ok: fails.length === 0, fails, ringOfBiome };
}

/** Per-seed measurements of rings 0-3 (37 islands): find counts by category, biome shares of the land, passable share of the lattice area, first site ring / distance per biome (the island centre stands for the site). */
export function hexMetricsIslands(seed) {
  const w = world(seed, 2), rc = worldRecipe(seed, 2), counts = {}, biomeN = {};
  let land = 0, pass = 0, cells = 0;
  for (let k = 0; k <= 3; k++) for (const c of ringCells(k)) {
    const I = islandAt(seed, c.a, c.b); cells++;
    for (const h of I.hexes) {
      const x = hexOf(w, h.q, h.r); land++; if (x.passable) pass++;
      biomeN[x.biome] = (biomeN[x.biome] || 0) + 1;
      if (x.disc) { const kk = x.disc.type === 'special' ? x.disc.kind : x.disc.type; counts[kk] = (counts[kk] || 0) + 1; }
    }
  }
  const first = {}, within3 = new Set(); let firstBiome = null, fd = 1e9;
  for (let k = 1; k <= 7; k++) for (const c of ringCells(k)) {
    const ci = cellInfo(seed, c.a, c.b); if (ci.biome === 'home') continue;
    const d = D0(ci.cq, ci.cr);
    if (!(ci.biome in first) || d < first[ci.biome]) first[ci.biome] = d;
    if (k <= 3) within3.add(ci.biome);
    if (k <= 2 && d < fd) { fd = d; firstBiome = ci.biome; }
  }
  const shares = {}; for (const b of ['home', ...BIOMES_V2]) shares[b] = (biomeN[b] || 0) / land;
  return { counts, shares, pass: pass / (cells * rc.spacing * rc.spacing), first, distinct: within3.size, firstBiome, firstD: fd, land };
}

/** Which needed minerals are reachable within their window (by island ring, bridges counted) on the real hexes. Same row shape as neededReal. */
export function neededRealIslands(seed) {
  const rows = [];
  for (const n of neededMinerals()) {
    const src = sourceOf(n.mat), ring = RING_OF_STAGE(n.stage), idx = MAT_INDEX[n.mat], lim = Math.min(ring, SCAN_RING);
    let cnt = 0;
    if (src.via === 'rock') cnt = 1;
    else if (src.via === 'deposit') cnt = holds(seed, ring, (d) => d.type === 'deposit' && d.mat === idx) ? 1 : 0;
    else if (src.via === 'biome') { for (let k = 1; k <= ring && !cnt; k++) for (const c of ringCells(k)) if (src.biomes.includes(cellInfo(seed, c.a, c.b).biome)) { cnt = 1; break; } }
    else if (src.via === 'geode') cnt = holds(seed, ring, (d) => d.type === 'special' && d.kind === 'geode') ? 1 : 0;
    else if (src.via === 'special') cnt = holds(seed, ring, (d) => d.type === 'ancientMap') ? 1 : 0;
    rows.push({ mat: n.mat, stage: n.stage, via: src.via, window: ring + ' (ring)', n: cnt, ok: cnt > 0 });
  }
  return rows;
}

/** Island sizes (hexes, rings 1-4) and bridge lengths (sea hexes of every lattice pair within ring 4) over a list of seeds. */
export function islandStats(seeds) {
  const sizes = [], gaps = [];
  for (const seed of seeds) for (let k = 1; k <= 4; k++) for (const c of ringCells(k)) {
    sizes.push(islandAt(seed, c.a, c.b).size);
    for (const [da, db] of [[1, 0], [0, 1], [-1, 1]]) { const st = bridgeSite(seed, c, { a: c.a + da, b: c.b + db }); if (st) gaps.push(st.length); }
  }
  const s = [...sizes].sort((a, b) => a - b), g = [...gaps].sort((a, b) => a - b), mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  return { sizes: { n: s.length, mean: mean(s), median: s[s.length >> 1], min: s[0], max: s[s.length - 1] }, gaps: { n: g.length, mean: mean(g), median: g[g.length >> 1], min: g[0], max: g[g.length - 1], share49: g.filter((x) => x >= 4 && x <= 9).length / g.length } };
}
/** Deposit tier shares (percent, Perus..Myyttinen) of the deposits of one island ring over a list of seeds: { n, pct: [7] }. Lifted deposits count with their final tier. */
export function tierShares(seeds, ring) {
  const cnt = [0, 0, 0, 0, 0, 0, 0]; let n = 0;
  for (const seed of seeds) { const w = world(seed, 2); for (const c of ringCells(ring)) for (const h of islandAt(seed, c.a, c.b).hexes) { const x = hexOf(w, h.q, h.r); if (x.disc && x.disc.type === 'deposit') { cnt[qualityOf(w, h.q, h.r)]++; n++; } } }
  return { n, pct: cnt.map((x) => (100 * x) / n) };
}
