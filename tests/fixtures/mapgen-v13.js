// FROZEN copy of the phase-2 map generator (save v13, before the volcanic biome): hexAt(seed,q,r) with everything inlined. Do not edit.
// Used to prove that the volcanic overlay never changes a terrain, a discovery or a bog/karst/desert tint that already existed.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash32(seed, x, y) {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
function noise2(seed, x, y, scale) {
  const fx = x / scale, fy = y / scale, x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = smooth(fx - x0), ty = smooth(fy - y0);
  const v = (i, j) => hash32(seed, x0 + i, y0 + j) / 4294967296;
  return lerp(lerp(v(0, 0), v(1, 0), tx), lerp(v(0, 1), v(1, 1), tx), ty);
}

// Axial hex coordinates, pointy-top. DOM-free.
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const SQ3 = Math.sqrt(3);
const key = (q, r) => q + ',' + r;
function parseKey(k) { const [q, r] = k.split(',').map(Number); return { q, r }; }
function neighbors(q, r) { return DIRS.map(([dq, dr]) => ({ q: q + dq, r: r + dr })); }
function distance(a, b) {
  const dq = a.q - b.q, dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
function toPixel(q, r, size) { return { x: size * SQ3 * (q + r / 2), y: size * 1.5 * r }; }
function fromPixel(x, y, size) {
  const fq = (SQ3 / 3 * x - y / 3) / size, fr = (2 / 3 * y) / size;
  return round(fq, fr);
}
function round(fq, fr) {
  const fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr), s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return { q: q + 0, r: r + 0 };
}
/** All hexes within radius d of (q,r). */
function within(q, r, d) {
  const out = [];
  for (let dq = -d; dq <= d; dq++)
    for (let dr = Math.max(-d, -dq - d); dr <= Math.min(d, -dq + d); dr++) out.push({ q: q + dq, r: r + dr });
  return out;
}
/** Hexes exactly at distance d from (q,r). */
function ring(q, r, d) {
  if (d === 0) return [{ q, r }];
  const out = [];
  let cq = q + DIRS[4][0] * d, cr = r + DIRS[4][1] * d;
  for (let i = 0; i < 6; i++) for (let j = 0; j < d; j++) {
    out.push({ q: cq, r: cr });
    cq += DIRS[i][0]; cr += DIRS[i][1];
  }
  return out;
}
/** Straight hex line from a to b inclusive. */
function line(a, b) {
  const n = distance(a, b), out = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    out.push(round(a.q + (b.q - a.q) * t + 1e-6, a.r + (b.r - a.r) * t + 2e-6));
  }
  return out;
}

// Hex terrain types. passable=false blocks travel in the MVP (boat/climbing gear later).
const TERRAIN = {
  plain:    { passable: true,  color: '#cfe3a0' },
  forest:   { passable: true,  color: '#7fb069' },
  hill:     { passable: true,  color: '#d8c38a' },
  lake:     { passable: false, color: '#6ea8e8' },
  mountain: { passable: false, color: '#9a8f86' },
};

const RELICS = [
  { id: 'lightPack', name: 'relic.lightPack', desc: 'relic.lightPack.desc' },     // backpack weight -10 %
  { id: 'cheapLadder', name: 'relic.cheapLadder', desc: 'relic.cheapLadder.desc' }, // ladder/platform wood -50 %
  { id: 'climber', name: 'relic.climber', desc: 'relic.climber.desc' },           // climb speed +20 %
  { id: 'twinBeacon', name: 'relic.twinBeacon', desc: 'relic.twinBeacon.desc' },   // max beacons 2
];

// Map discoveries for the MVP. Chance per passable hex, by distance ring from home.
// Deposit rarity weights per ring: [Common, Uncommon, Rare] (Epic/Legendary come in later phases).
const RINGS = [
  { maxD: 4, rarity: [70, 30, 0], w: 1 },
  { maxD: 12, rarity: [25, 55, 20], w: 1.5 },
  { maxD: Infinity, rarity: [5, 45, 50], w: 2.5 },
];
const CHANCE = { deposit: 0.12, relic: 0.015, tower: 0.02, drill: 0.015 };
// Drill sites deepen the home mine (see js/mine/data/depth.js). One is guaranteed at DRILL_GUARANTEE_D.
const DRILL_MIN_D = 3;
const DRILL_GUARANTEE_D = 7;
const RELIC_MIN_D = 4;
const TOWER_RADIUS = 5;
const VIEW_RADIUS = 2;
// which mats can appear as deposits, by rarity (repeated ids weigh more); rarity weights per ring above keep the Rare ones further out.
// DEPOSIT_MATS is the original list: existing unclaimed deposits keep their mineral. A second roll (P_NEW, see mapgen) picks from
// DEPOSIT_MATS_NEW instead (the phase-1 minerals). Chalk is filler and never a deposit.
const DEPOSIT_MATS = {
  Common: ['coal'],
  Uncommon: ['iron', 'copper', 'tin', 'quartz'],
  Rare: ['silver'],
};
const P_NEW = 30;   // percent of deposits that come from the new list
const DEPOSIT_MATS_NEW = {
  Common: ['schist'],
  Uncommon: ['soapstone', 'slate'],
  Rare: ['malachite', 'gold', 'garnet'],
};

// ---- phase 2 (map biomes). Everything below only rolls on hexes that had NO discovery before, so existing finds never change.
const BIOME_MIN_D = 6;                 // biome regions (tint) start at this distance from home
const BIOME_SITE_RANGE = { bog: [6, 9], karst: [10, 14], desert: [15, 20] };   // guaranteed biome site distance (inclusive)
const BIOME_SITE_RADIUS = 2;           // a site always sits in a region of its biome at least this wide
const BIOME_REACH_D = 22;              // reachability search limit for the guaranteed sites
const CHANCE2 = { biomeDeposit: 0.07, leadZinc: 0.025, leadZincHill: 0.05, leadZincMinD: 3 };
// Biome deposits, only inside a region of that biome. wt = weight in the pick, minD = nearest distance (Epics only in ring 3, d > 12).
const DEPOSIT_MATS_BIOME = {
  bog: [{ mat: 'amber', wt: 3, minD: 6 }, { mat: 'bogoak', wt: 1, minD: 13 }],
  karst: [{ mat: 'marble', wt: 3, minD: 6 }, { mat: 'fossil', wt: 2, minD: 6 }, { mat: 'fluorite', wt: 2, minD: 8 }],
  desert: [{ mat: 'opal', wt: 1, minD: 13 }],
};
const DEPOSIT_MATS_ANY = ['lead', 'zinc'];

const MAT_INDEX = { coal: 7, iron: 8, copper: 9, tin: 10, quartz: 11, silver: 12, gold: 14, garnet: 15, soapstone: 16, slate: 17, malachite: 18, schist: 20, amber: 24, bogoak: 25, marble: 26, lead: 27, zinc: 28, fluorite: 29, fossil: 30, opal: 33 };
const BIOME_IDS = ['home', 'bog', 'karst', 'desert'];

// Deterministic endless hex map. hexAt(seed,q,r) is pure.

const HOME = { q: 0, r: 0 };
const dist0 = (q, r) => distance({ q, r }, HOME);

function ringAt(d) { return RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1]; }
const RARITIES = ['Common', 'Uncommon', 'Rare'];

const guaranteeCache = new Map();
/** Per-seed guaranteed deposits and the forced-plain corridor leading to them. */
function guarantees(seed) {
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
function hexAtBase(seed, q, r) {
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
function reachable(seed) {
  const seen = new Set([key(0, 0)]), out = [], queue = [HOME];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    for (const n of neighbors(c.q, c.r)) {
      const k = key(n.q, n.r);
      if (seen.has(k) || dist0(n.q, n.r) > BIOME_REACH_D || !hexAtBase(seed, n.q, n.r).passable) continue;
      seen.add(k); queue.push(n); out.push(n);
    }
  }
  return out;
}
/** Per seed: one guaranteed biome site per biome ({biome: {q, r}}), on a reachable hex that had no discovery, inside its distance range. */
function biomeSites(seed) {
  let s = sitesCache.get(seed);
  if (s) return s;
  const reach = reachable(seed);
  s = {};
  for (const id of BIOME_IDS) {
    const rng = BIOME_SITE_RANGE[id];
    if (!rng) continue;
    const cand = reach.filter((h) => { const d = dist0(h.q, h.r); return d >= rng[0] && d <= rng[1] && !hexAtBase(seed, h.q, h.r).disc; });
    cand.sort((a, b) => (a.q - b.q) || (a.r - b.r));        // fixed order: the pick must not depend on BFS order
    if (cand.length) { const c = cand[hash32(seed, 1100 + rng[0], 93) % cand.length]; s[id] = { q: c.q, r: c.r }; }
  }
  if (sitesCache.size > 8) sitesCache.clear();
  sitesCache.set(seed, s);
  return s;
}

/**
 * Biome overlay ('home' | 'bog' | 'karst' | 'desert'). Tint only: never changes terrain or passability. From distance BIOME_MIN_D outward,
 * low-frequency noise makes regions; every guaranteed site also forces a small region of its biome around it.
 */
function biomeAt(seed, q, r) {
  const d = dist0(q, r);
  if (d < BIOME_MIN_D) return 'home';
  const sites = biomeSites(seed);
  for (const id of Object.keys(sites)) if (sites[id].q === q && sites[id].r === r) return id;
  for (const id of Object.keys(sites)) if (distance(sites[id], { q, r }) <= BIOME_SITE_RADIUS) return id;
  if (noise2(seed ^ 0xb10b, q + 300, r - 200, 7) < 0.56) return 'home';
  const t = noise2(seed ^ 0xca57, q - 90, r + 45, 13);
  return t < 0.42 ? 'bog' : t < 0.6 ? 'karst' : 'desert';
}

/** hexAt = the original hex plus the biome tint plus phase-2 discoveries, which only roll on passable hexes that had no discovery. */
function hexAt(seed, q, r) {
  const base = hexAtBase(seed, q, r);
  const d = dist0(q, r);
  if (d === 0) return { ...base, biome: 'home' };
  const biome = biomeAt(seed, q, r);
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

export { hexAt, hexAtBase, biomeAt, biomeSites };
