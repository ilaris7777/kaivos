// Dynamite pressure wave (plan dynamiitti-hissiarkku B.3). Pure, deterministic, DOM-free; no allocation per call (typed scratch buffers).
// Phase A floods the blast gas through air cells (Dijkstra, integer costs 10 / 14): the fewer cells it reaches, the better the spot holds it (H) and the higher the pressure on the walls.
// Phase B runs a crush front through the rock, strongest arrival first; a cell breaks when the wave strength w reaches its resistance R (hardness and density), spends beta x R, and passes the rest on.
// Nothing here writes to the mine: the caller reads scratch.broken / scratch.gas and applies them.
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { effHardness } from '../data/depth.js';
import { BOUNCE_LIMIT } from '../data/tools.js';
import { hitStrength } from './dig.js';

const BEDROCK = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma;
const NDX = [1, -1, 0, 0, 1, 1, -1, -1], NDY = [0, 0, 1, -1, 1, -1, 1, -1], NC = [10, 10, 10, 10, 14, 14, 14, 14];

/** Binary min-heap over (key, idx) in typed arrays; ties by idx ascending so the pop order is deterministic. Grows when full. */
class Heap {
  constructor(cap = 8192) { this.k = new Float64Array(cap); this.i = new Int32Array(cap); this.n = 0; }
  clear() { this.n = 0; }
  push(key, idx) {
    if (this.n === this.k.length) { const k2 = new Float64Array(this.n * 2), i2 = new Int32Array(this.n * 2); k2.set(this.k); i2.set(this.i); this.k = k2; this.i = i2; }
    const k = this.k, I = this.i; let n = this.n++;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (k[p] < key || (k[p] === key && I[p] < idx)) break;
      k[n] = k[p]; I[n] = I[p]; n = p;
    }
    k[n] = key; I[n] = idx;
  }
  /** Pops the smallest; the key is left in popKey. */
  pop() {
    const k = this.k, I = this.i, topK = k[0], topI = I[0], n = --this.n;
    if (n > 0) {
      const lk = k[n], li = I[n]; let j = 0;
      for (;;) {
        const a = 2 * j + 1; if (a >= n) break;
        const b = a + 1; let m = a;
        if (b < n && (k[b] < k[a] || (k[b] === k[a] && I[b] < I[a]))) m = b;
        if (lk < k[m] || (lk === k[m] && li < I[m])) break;
        k[j] = k[m]; I[j] = I[m]; j = m;
      }
      k[j] = lk; I[j] = li;
    }
    this.popKey = topK; return topI;
  }
}

/** Reusable buffers for one blast. Everything is sized for a window of half-size `hw` cells around the charge and grown on demand. */
export function makeScratch() {
  return { hw: 0, S: 0, gd: null, gk: null, best: null, done: null, gas: null, gasP: null, gasL: null, nGas: 0, broken: null, brokenW: null, brokenR: null, nBroken: 0,
    heapG: new Heap(4096), heapC: new Heap(8192), V: 0, H: 1, spent: 0, budget: 0, visits: 0, ox: 0, oy: 0, w: 0 };
}
function size(sc, hw, gasCap) {
  if (sc.hw >= hw && sc.gas && sc.gas.length >= gasCap) return;
  hw = Math.max(hw, sc.hw); const S = 2 * hw + 1, n = S * S, cap = Math.max(gasCap, 1);
  sc.hw = hw; sc.S = S;
  sc.gd = new Int32Array(n); sc.gk = new Int32Array(n); sc.best = new Float64Array(n); sc.done = new Uint8Array(n);
  sc.gas = new Int32Array(cap); sc.gasL = new Int32Array(cap); sc.gasP = new Float64Array(cap);
  sc.broken = new Int32Array(n); sc.brokenW = new Float64Array(n); sc.brokenR = new Float64Array(n);
}

/** Phase A. H = hMin + (hMax - hMin) / (1 + (Ve / Vref) ^ gamma): a drill hole ~0.9, a pocket ~0.65, a dead-end player tunnel ~0.6, a tunnel floor ~0.36, a cavern or the surface ~0.34 (the tunnel is player-sized, 9+ cells high, so it is the baseline, not a dead end). Fills scratch.gas / gasL (global / window index in visit order), sc.gk (visit order + 1, 0 = no gas), sc.V and sc.H. Needs the scratch sized and the window origin set. */
function flood(mine, cx, cy, P, sc) {
  const { w, h, mat } = mine, S = sc.S, ox = sc.ox, oy = sc.oy, gd = sc.gd, gk = sc.gk, hp = sc.heapG;
  const ccx = cx + 0.5, ccy = cy + 0.5, gasR = P.gasR, cap = Math.min(P.gasCap, sc.gas.length);
  gd.fill(0x7fffffff); gk.fill(0); hp.clear();
  const l0 = (cy - oy) * S + (cx - ox);
  gd[l0] = 0; hp.push(0, l0);
  let n = 0, ve = 0;
  const gt = 1 / (10 * P.gasTau);                                                                 // a gas cell counts exp(-walking distance / gasTau cells) in the effective volume Ve: the spot's own surroundings decide, a big hall far away does not
  while (hp.n && n < cap) {
    const li = hp.pop(), d = hp.popKey;
    if (gk[li] || d > gd[li]) continue;
    gk[li] = ++n; sc.gasL[n - 1] = li; ve += Math.exp(-d * gt);
    const lx = li % S, ly = (li / S) | 0, x = ox + lx, y = oy + ly;
    sc.gas[n - 1] = y * w + x;
    for (let q = 0; q < 8; q++) {
      const nx = x + NDX[q], ny = y + NDY[q];
      if (nx < 0 || nx >= w || ny >= h || (ny >= 0 && mat[ny * w + nx])) continue;                 // above the grid is sky: open air (only a preview ever floods there)
      if (q > 3 && y >= 0 && ny >= 0 && mat[y * w + nx] && mat[ny * w + x]) continue;               // no squeezing through a diagonal crack
      const ddx = nx + 0.5 - ccx, ddy = ny + 0.5 - ccy;
      if (Math.sqrt(ddx * ddx + ddy * ddy) > gasR) continue;
      const lj = (ny - oy) * S + (nx - ox), nd = d + NC[q];
      if (nd < gd[lj]) { gd[lj] = nd; hp.push(nd, lj); }
    }
  }
  sc.nGas = n; sc.V = n; sc.Ve = ve; sc.H = P.hMin + (P.hMax - P.hMin) / (1 + Math.pow(ve / P.Vref, P.gamma));
}
function prepare(mine, cx, cy, hw, P, sc) {
  size(sc, hw, P.gasCap);
  sc.ox = cx - sc.hw; sc.oy = cy - sc.hw; sc.w = mine.w;
}

/** Confinement of a spot only (phase A): { V, H } written into the scratch (sc.V, sc.H). The window needs 14 cells (gas radius 12). */
export function gasFlood(mine, cx, cy, P, sc) {
  prepare(mine, cx, cy, Math.ceil(P.gasR) + 2, P, sc);
  flood(mine, cx, cy, P, sc);
  return sc;
}

/** Resistance of a rock cell: (effective hardness / refH) ^ hExp x density; Infinity when today's blast (power 7) could not break it (s < BOUNCE_LIMIT). */
export function resistance(mine, tool, m, den, depthM, P) {
  if (hitStrength(tool, m, depthM, 0, mine.genVersion) < BOUNCE_LIMIT) return Infinity;
  const mm = MATERIALS[m];
  return Math.pow(effHardness(mm.hardness, mm.cls, depthM, mine.genVersion) / P.refH, P.hExp) * Math.max(1, den) / 255;
}

/**
 * Run the wave for a charge in cell (cx, cy) with radius r. Returns the scratch: sc.broken[0..nBroken) = global cell indices in break order (strongest first),
 * brokenW = wave strength on arrival, brokenR = the cell's resistance; sc.gas[0..nGas) = flooded air cells (visit order) with pressure gasP; sc.H = holding factor; sc.spent / budget.
 * P: { A, aExp, V0, alpha, Vref, gamma, gasTau, hMin, hMax, gasR, gasCap, tau, beta, capR, kE, refH, hExp }. `tool` = TOOLS.dynamite (immunity test). Nothing in the mine is changed.
 */
export function blastWave(mine, cx, cy, r, P, sc, tool) {
  const { w, h, mat, den, prot } = mine, surf = mine.surface;
  cx = Math.max(0, Math.min(w - 1, cx | 0)); cy = Math.max(0, Math.min(h - 1, cy | 0));
  const capR = P.capR * r;
  prepare(mine, cx, cy, Math.max(Math.ceil(P.gasR) + 2, Math.ceil(capR) + 2), P, sc);
  flood(mine, cx, cy, P, sc);
  const S = sc.S, ox = sc.ox, oy = sc.oy, gk = sc.gk, best = sc.best, done = sc.done, hp = sc.heapC, n = sc.nGas;
  const ccx = cx + 0.5, ccy = cy + 0.5, A = P.A * Math.pow(r / 8, P.aExp), tauR = Math.pow(P.tau, 8 / r), t10 = tauR, t14 = Math.pow(tauR, 1.4);
  for (let k = 0; k < n; k++) sc.gasP[k] = A * sc.H * Math.pow(P.V0 / (P.V0 + k), P.alpha);
  best.fill(0); done.fill(0); hp.clear();
  // seeds: every solid cell 4-adjacent to a flooded air cell takes the strongest pressure beside it
  for (let k = 0; k < n; k++) {
    const li = sc.gasL[k], lx = li % S, ly = (li / S) | 0, x = ox + lx, y = oy + ly, pa = sc.gasP[k];
    for (let q = 0; q < 4; q++) {
      const nx = x + NDX[q], ny = y + NDY[q];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || !mat[ny * w + nx]) continue;
      const lj = li + NDY[q] * S + NDX[q];
      if (pa > best[lj]) { best[lj] = pa; hp.push(-pa, lj); }
    }
  }
  const budget = P.kE * r * r, capR2 = capR * capR;
  let spent = 0, visits = 0, nb = 0;
  while (hp.n) {
    const lj = hp.pop(), wv = -hp.popKey;
    if (done[lj] || wv < best[lj]) continue;
    done[lj] = 1; visits++;
    const lx = lj % S, ly = (lj / S) | 0, x = ox + lx, y = oy + ly, gi = y * w + x, m = mat[gi];
    const dx = x + 0.5 - ccx, dy = y + 0.5 - ccy;
    if (dx * dx + dy * dy > capR2) continue;
    if (m === BEDROCK || m === MAGMA || prot[gi]) continue;
    const R = resistance(mine, tool, m, den[gi], (y - (surf ? surf[x] : 0)) / 4, P);
    if (wv < R || spent + R > budget) continue;
    spent += R; sc.broken[nb] = gi; sc.brokenW[nb] = wv; sc.brokenR[nb] = R; nb++;
    const out = wv - R * P.beta;
    for (let q = 0; q < 8; q++) {
      const nx = x + NDX[q], ny = y + NDY[q];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const lk = lj + NDY[q] * S + NDX[q];
      if (done[lk] || !mat[ny * w + nx]) continue;
      if (lx + NDX[q] < 0 || ly + NDY[q] < 0 || lx + NDX[q] >= S || ly + NDY[q] >= S) continue;      // outside the window: far beyond capR, never breaks
      const nw = out * (q < 4 ? t10 : t14);
      if (nw > best[lk]) { best[lk] = nw; hp.push(-nw, lk); }
    }
  }
  sc.nBroken = nb; sc.spent = spent; sc.budget = budget; sc.visits = visits;
  return sc;
}

/** Was the (global) cell (x, y) reached by the gas of the last blastWave / gasFlood on this scratch? */
export function gasReached(sc, x, y) {
  const lx = x - sc.ox, ly = y - sc.oy;
  return lx >= 0 && ly >= 0 && lx < sc.S && ly < sc.S && sc.gk[ly * sc.S + lx] > 0;
}
/** Pressure of the gas at cell (x, y) of the last flood, or 0 when it was not reached. */
export function gasPressure(sc, x, y) {
  const lx = x - sc.ox, ly = y - sc.oy;
  if (lx < 0 || ly < 0 || lx >= sc.S || ly >= sc.S) return 0;
  const k = sc.gk[ly * sc.S + lx];
  return k > 0 ? sc.gasP[k - 1] : 0;
}
