// Bridges between islands (Kartta 2, K5; vaihe5 decision 9). Pure model, no DOM, no import of the generator (it reaches the island helpers through mapApi.islandsOf).
// state.map.bridges = ['a,b|c,d', ...]: canonical keys of built bridges, each a pair of lattice neighbours (cells of islandgen.js) in sorted order. The set of reached islands is derived from it
// (flood fill from the start cell '0,0') and never saved. A bridge between two reached islands is a shortcut ("Oikotie").
// Price: round50(1 500 x 1.4^min(n, 8) x (1 + 0.3 x max(0, n - 8)) x (0.65 + 0.05 x min(L, 11))), n = bridges built so far, L = sea hexes (the length factor is capped: L up to 17 stays x1.2).
import { islandsOf, codeOf, seedOf, hexOf } from './mapApi.js';
import { spend } from '../../shared/cashLog.js';

export const START_CELL = '0,0';
export const BASE_PRICE = 1500, GROWTH = 1.4, GROWTH_CAP_N = 8, LINEAR_STEP = 0.3, LEN_BASE = 0.65, LEN_STEP = 0.05, LEN_CAP = 11;
const CELL_MAX = 1000;                                   // a lattice cell this far out is not a real game (sanitizer limit)
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const r2 = (x) => Math.round(x * 100) / 100;
const round50 = (x) => Math.round(x / 50) * 50;
const latDist = (a, b, c, d) => (Math.abs(a - c) + Math.abs(b - d) + Math.abs(a - c + b - d)) / 2;

/** Price of the next bridge: `n` bridges built so far, `L` sea hexes. */
export function bridgePrice(n, L) {
  n = Math.max(0, Math.floor(Number(n) || 0)); L = Math.max(0, Number(L) || 0);
  return round50(BASE_PRICE * Math.pow(GROWTH, Math.min(n, GROWTH_CAP_N)) * (1 + LINEAR_STEP * Math.max(0, n - GROWTH_CAP_N)) * (LEN_BASE + LEN_STEP * Math.min(L, LEN_CAP)));
}

const INT = /^-?\d+$/;
const intOf = (s) => (INT.test(s) && String(Number(s)) === s && Math.abs(Number(s)) <= CELL_MAX ? Number(s) : null);   // '-0', '+1', '01', ' 1' and 1e3 are not whole lattice numbers
function parseCellKey(s) {
  if (typeof s !== 'string') return null;
  const p = s.split(','); if (p.length !== 2) return null;
  const a = intOf(p[0]), b = intOf(p[1]); return a === null || b === null ? null : [a, b];
}
const less = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);
/** Strictly parse a bridge key 'a,b|c,d' (whole numbers, the two cells must be lattice neighbours, either order): { a: [a, b], b: [c, d], key } in canonical order, or null. */
export function parseBridgeKey(s) {
  if (typeof s !== 'string') return null;
  const p = s.split('|'); if (p.length !== 2) return null;
  let x = parseCellKey(p[0]), y = parseCellKey(p[1]); if (!x || !y || latDist(x[0], x[1], y[0], y[1]) !== 1) return null;
  if (less(y, x)) [x, y] = [y, x];
  return { a: x, b: y, key: x.join(',') + '|' + y.join(',') };
}
/** The canonical key of the bridge between two lattice cells ('a,b' strings), or null when they are not neighbours. */
export const bridgeKeyOf = (A, B) => { const p = parseBridgeKey(A + '|' + B); return p ? p.key : null; };
/** Repair a stored bridges list: canonical keys, valid neighbour pairs only, no duplicates (first occurrence kept), and only bridges joined to the start island over the others (an unconnected bridge cannot have been built). Build order is kept. */
export function sanitizeBridges(raw) {
  const all = [], seen = new Set();
  for (const x of Array.isArray(raw) ? raw : []) { const p = parseBridgeKey(x); if (p && !seen.has(p.key)) { seen.add(p.key); all.push(p); } }
  const reached = new Set([START_CELL]), out = [];
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < all.length; i++) {
      const p = all[i]; if (!p) continue;
      const A = p.a.join(','), B = p.b.join(',');
      if (reached.has(A) || reached.has(B)) { reached.add(A); reached.add(B); out.push(p.key); all[i] = null; again = true; }
    }
  }
  return out;
}

// ---- derived data, memoised on the bridges array (identity + length + last key); a version number tells caches that the bridges changed
const memo = new WeakMap();
let verCounter = 0;
const NONE = Object.freeze({ ver: 0, reached: new Set([START_CELL]), adj: new Map() });
function derive(arr) {
  if (!Array.isArray(arr) || !arr.length) return NONE;
  const last = arr[arr.length - 1];
  let m = memo.get(arr);
  if (m && m.len === arr.length && m.last === last) return m;
  const adj = new Map();
  for (const x of arr) {
    const p = parseBridgeKey(x); if (!p) continue;
    const A = p.a.join(','), B = p.b.join(',');
    if (!adj.has(A)) adj.set(A, []); if (!adj.has(B)) adj.set(B, []);
    adj.get(A).push(B); adj.get(B).push(A);
  }
  const reached = new Set([START_CELL]), st = [START_CELL];
  while (st.length) for (const n of adj.get(st.pop()) || []) if (!reached.has(n)) { reached.add(n); st.push(n); }
  m = { len: arr.length, last, ver: ++verCounter, reached, adj };
  memo.set(arr, m);
  return m;
}
const listOf = (state) => (state && state.map && Array.isArray(state.map.bridges) ? state.map.bridges : null);
/** A number that changes whenever the bridges list changes (0 = none): the wanderer's reach cache and the view's overlays key on it. */
export const bridgesVersion = (state) => derive(listOf(state)).ver;
/** The lattice cells ('a,b') of the islands the player can reach: the start island plus everything joined by built bridges. Do not mutate. */
export const reachedIslands = (state) => derive(listOf(state)).reached;
/** Is the bridge between cells A and B built? */
export function isBuilt(state, key) { const p = parseBridgeKey(key), l = listOf(state); return !!p && !!l && l.includes(p.key); }
/** The lattice cells ('a,b') one bridge from `cell` over the built bridges. */
export const bridgeNeighbours = (state, cell) => derive(listOf(state)).adj.get(cell) || [];
/** Unreached lattice neighbours of reached islands (the islands whose silhouette is drawn): ['a,b', ...] sorted. */
export function frontierCells(state) {
  const reached = reachedIslands(state), out = new Set();
  for (const c of reached) { const [a, b] = parseCellKey(c); for (const [da, db] of DIRS) { const k = (a + da) + ',' + (b + db); if (!reached.has(k)) out.add(k); } }
  return [...out].sort();
}

// ---- building (island maps, map code 2)
const ext = (state) => (codeOf(state) === 2 ? islandsOf(state) : null);
/** The bridge site (generator data) of a canonical key, or null: { key, cells: [A, B], ends, length, hexes }. */
export function siteOf(state, key) {
  const x = ext(state), p = parseBridgeKey(key); if (!x || !p || p.key !== key) return null;
  return x.site(seedOf(state), { a: p.a[0], b: p.a[1] }, { a: p.b[0], b: p.b[1] });
}
/** The sites whose laituri is the hex (q, r): [{ site, from, to }] (`from` = the cell the hex belongs to, `to` the island the bridge leads to). A pier may serve several neighbours. */
export function sitesAtPier(state, q, r) {
  if (!ext(state)) return [];
  const h = hexOf(state, q, r), out = [];
  if (!h.laituri || !h.island) return out;
  for (const to of h.laituri) { const key = bridgeKeyOf(h.island, to), site = key && siteOf(state, key); if (site) out.push({ site, from: h.island, to }); }
  return out;
}

/** What building the bridge `key` would cost and whether the player can: { ok, reason, price, site, shortcut, n }. Reasons: 'map' | 'key' | 'built' | 'pier' | 'money'. */
export function canBuild(state, key) {
  const x = ext(state);
  if (!x) return { ok: false, reason: 'map' };
  const site = siteOf(state, key);
  if (!site) return { ok: false, reason: 'key' };
  const list = listOf(state) || [], n = list.length, price = bridgePrice(n, site.length), reached = reachedIslands(state);
  const info = { site, price, n, shortcut: reached.has(site.cells[0]) && reached.has(site.cells[1]) };
  if (list.includes(key)) return { ok: false, reason: 'built', ...info };
  const pos = state.map && state.map.pos;
  const endIdx = pos ? site.ends.findIndex((e) => e.q === pos.q && e.r === pos.r) : -1;
  if (endIdx < 0 || !reached.has(site.cells[endIdx])) return { ok: false, reason: 'pier', ...info };   // stand on a laituri of the site, on an island you have reached
  if (!(state.money + 1e-6 >= price)) return { ok: false, reason: 'money', ...info };
  return { ok: true, reason: null, ...info };
}
/** K6: a built bridge shows its sea hexes (so the deck is visible and the walk over it is on known ground). Island maps only (buildBridge refuses the others). */
function revealSea(state, site) {
  const set = new Set(state.map.explored);
  for (const h of site.hexes) set.add(h.q + ',' + h.r);
  if (set.size !== state.map.explored.length) state.map.explored = [...set];
}
/** Build the bridge: takes the money, records the key (a new array, so every cache sees it), reveals its sea hexes. Returns { ok, price, site, shortcut } or { ok: false, reason }. */
export function buildBridge(state, key) {
  const c = canBuild(state, key);
  if (!c.ok) return c;
  spend(state, c.price, 'bridge');
  state.map.bridges = [...(listOf(state) || []), key];
  revealSea(state, c.site);
  return c;
}
/** The silhouette of a lattice cell ('a,b') of an island map: { key, ring, biome, size, sizeClass, landmark, hexes, coast } or null. */
export function silhouetteOf(state, cell) {
  const x = ext(state), p = parseCellKey(cell); if (!x || !p) return null;
  return x.silhouette(seedOf(state), p[0], p[1]);
}
/** Price of the next bridge for the site `key` (shown on the card and in the side panel), or null. */
export function nextPrice(state, key) { const s = siteOf(state, key); return s ? bridgePrice((listOf(state) || []).length, s.length) : null; }
/** The lattice cell record of 'a,b' (centre cq / cr, radius, ring, biome) of an island map, or null. */
export function cellInfoOf(state, cell) {
  const x = ext(state), p = parseCellKey(cell); if (!x || !p) return null;
  return x.cell(seedOf(state), p[0], p[1]);
}
/** The islands (reached first) the "Saaret" list shows: [{ cell, reached }]: every reached island, then the unreached lattice neighbours of them. */
export function islandList(state) {
  const reached = [...reachedIslands(state)].sort((a, b) => cellRing(a) - cellRing(b) || (a < b ? -1 : 1));
  return [...reached.map((cell) => ({ cell, reached: true })), ...frontierCells(state).map((cell) => ({ cell, reached: false }))];
}
function cellRing(c) { const [a, b] = parseCellKey(c); return latDist(a, b, 0, 0); }
