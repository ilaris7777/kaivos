// FROZEN copy of the phase-1 (save v6) map generator: hexAt(seed,q,r). Everything it depends on is inlined on purpose (constants, terrain,
// relic list, hash and noise, material ids by NAME), so later edits to data files cannot change this reference. Do not edit.
const imul = Math.imul;
function hash32(seed, x, y) {
  let h = (seed ^ imul(x, 374761393) ^ imul(y, 668265263)) >>> 0;
  h = imul(h ^ (h >>> 13), 1274126177);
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

// numeric material ids as of save v6, listed by name
export const MAT = {
  coal: 7, iron: 8, copper: 9, tin: 10, quartz: 11, silver: 12,
  gold: 14, garnet: 15, soapstone: 16, slate: 17, malachite: 18, schist: 20,
};
const PASSABLE = { plain: true, forest: true, hill: true, lake: false, mountain: false };
const RINGS = [
  { maxD: 4, rarity: [70, 30, 0], w: 1 },
  { maxD: 12, rarity: [25, 55, 20], w: 1.5 },
  { maxD: Infinity, rarity: [5, 45, 50], w: 2.5 },
];
const CHANCE = { deposit: 0.12, relic: 0.015, tower: 0.02, drill: 0.015 };
const DRILL_MIN_D = 3, DRILL_GUARANTEE_D = 7, RELIC_MIN_D = 4, TOWER_RADIUS = 5, P_NEW = 30;
const DEPOSIT_MATS = { Common: ['coal'], Uncommon: ['iron', 'copper', 'tin', 'quartz'], Rare: ['silver'] };
const DEPOSIT_MATS_NEW = { Common: ['schist'], Uncommon: ['soapstone', 'slate'], Rare: ['malachite', 'gold', 'garnet'] };
const RELIC_IDS = ['lightPack', 'cheapLadder', 'climber', 'twinBeacon'];

const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const key = (q, r) => q + ',' + r;
const distance = (a, b) => { const dq = a.q - b.q, dr = a.r - b.r; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
function round(fq, fr) {
  const fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr), s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return { q: q + 0, r: r + 0 };
}
function ring(q, r, d) {
  if (d === 0) return [{ q, r }];
  const out = [];
  let cq = q + DIRS[4][0] * d, cr = r + DIRS[4][1] * d;
  for (let i = 0; i < 6; i++) for (let j = 0; j < d; j++) { out.push({ q: cq, r: cr }); cq += DIRS[i][0]; cr += DIRS[i][1]; }
  return out;
}
function line(a, b) {
  const n = distance(a, b), out = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    out.push(round(a.q + (b.q - a.q) * t + 1e-6, a.r + (b.r - a.r) * t + 2e-6));
  }
  return out;
}

const HOME = { q: 0, r: 0 };
const dist0 = (q, r) => distance({ q, r }, HOME);
export function ringAt(d) { return RINGS.find((x) => d <= x.maxD) || RINGS[RINGS.length - 1]; }
const RARITIES = ['Common', 'Uncommon', 'Rare'];

const guaranteeCache = new Map();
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
  const uncMat = uh & 1 ? MAT.copper : MAT.iron;
  const drill = pick(DRILL_GUARANTEE_D, DRILL_GUARANTEE_D, 1004);
  const forced = new Set();
  for (const h of [...line(HOME, coal), ...line(HOME, unc), ...line(HOME, drill)]) forced.add(key(h.q, h.r));
  g = {
    coal: { q: coal.q, r: coal.r, mat: MAT.coal, w: ringAt(dist0(coal.q, coal.r)).w },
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

export function hexAt(seed, q, r) {
  const d = dist0(q, r);
  const g = guarantees(seed);
  let terrain = terrainAt(seed, q, r);
  if (g.forced.has(key(q, r))) terrain = 'plain';
  const passable = PASSABLE[terrain];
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
      const fresh = hash32(seed, q + 7000, r) % 100 < P_NEW;
      const list = (fresh ? DEPOSIT_MATS_NEW : DEPOSIT_MATS)[RARITIES[ri]];
      const mat = list[hash32(seed, q, r + 5000) % list.length];
      disc = { type: 'deposit', mat: MAT[mat], w: rg.w };
    } else if (d >= RELIC_MIN_D && roll < CHANCE.deposit + CHANCE.relic) {
      disc = { type: 'relic', id: RELIC_IDS[hash32(seed, q - 9000, r) % RELIC_IDS.length] };
    } else if (roll < CHANCE.deposit + CHANCE.relic + CHANCE.tower && d >= 3) {
      disc = { type: 'tower', radius: TOWER_RADIUS };
    } else if (d >= DRILL_MIN_D && roll < CHANCE.deposit + CHANCE.relic + CHANCE.tower + CHANCE.drill) {
      disc = { type: 'drill' };
    }
  }
  return { terrain, passable, disc };
}
