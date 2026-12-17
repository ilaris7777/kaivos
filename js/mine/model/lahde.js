// Lähde (Mythic rule, chunk 6b): selling a backpack that holds the pinned mineral grows a fresh vein of it in UNSEEN ordinary rock within 30 m of the deepest placed beacon
// (no beacon: of the player). At most one per 5 minutes (wall clock, persisted), at most 60 cells and 600 $ of ore (unit price x yield per cell), seeded by (mine seed, number of
// veins grown so far) so the same history gives the same vein. The cells are written into the mine through touch() like a dug cell, so getDelta saves them with the terrain; the
// counter and the time of the last growth ride along in state.mine.lahde ({ n, t }). Host-only in multiplayer: the game has no multiplayer yet, the sale runs where the mine is.
import { MATERIALS } from '../data/materials.js';
import { RULES } from '../../map/data/quality.js';
import { mulberry32, hash32 } from '../../shared/rng.js';
import { bus } from '../../shared/bus.js';
import { touch } from './sand.js';
import { isSeen } from './fog.js';
import { linesOf } from './runtime6.js';
import { nowMs } from './backpack.js';
import { isLevelMine } from '../data/level.js';

const SPECIAL = new Set(['ember', 'ancient', 'kimberlite', 'bogoak']);
const SALT = 0x1a4de, TRIES = 300, MIN_BLOB = 8;
let live = null;
/** The mine that sales act on (the home mine; updateMine sets it every frame, tests set it directly). */
export function attachMine(m) { live = m && !isLevelMine(m) ? m : null; }

/** Where Lähde grows: the deepest placed beacon, else the player's body. */
export function lahdeCentre(mine, state) {
  const bs = (state && state.player && state.player.beacons && state.player.beacons.placed) || mine.beacons || [];
  let best = null;
  for (const b of bs) if (b && Number.isFinite(b.x) && Number.isFinite(b.y) && (!best || b.y > best.y)) best = b;
  return best ? { x: best.x, y: best.y, beacon: true } : { x: mine.player.x, y: mine.player.y - 5, beacon: false };
}
/** Cells a vein of this mineral may hold: ore value at most RULES.lahdeMoney (price x yield x the mine's yield boost of the mineral), at most RULES.lahdeCells. 0 when one cell is already worth more. */
export function veinCells(mat, boosts) { const m = MATERIALS[mat], b = boosts && boosts[mat], k = 1 + ((b && b.yield) || 0); return m && m.price > 0 ? Math.min(RULES.lahdeCells, Math.floor(RULES.lahdeMoney / (m.price * (m.yield || 1) * k) + 1e-9)) : 0; }

const rockOk = (mine, x, y) => {
  const { w, h } = mine;
  if (x < 2 || x >= w - 2 || y < 0 || y >= h - 8) return false;
  const i = y * w + x, mm = MATERIALS[mine.mat[i]];
  // plain rock only: Common stone / soil, not a structure rock, not granular (it would fall), never ember / ancient / kimberlite / bog oak
  return !!mm && (mm.cls === 'stone' || mm.cls === 'soil') && mm.rarity === 'Common' && !mm.struct && !mm.granular && !SPECIAL.has(mm.id) && !mine.prot[i] && !(mine.build && mine.build[i]) && y > mine.surface[x] + 4 && !isSeen(mine, x, y);
};

/** Grow vein number `n` (0, 1, ...) of mineral `mat`. Writes the cells and returns { cells: [x, y, ...], x, y } or null when no unseen rock fits. Does not touch the counter or the clock. */
export function growVein(mine, state, mat, n) {
  const N = veinCells(mat, mine.boosts);
  if (N < 1 || !mine.fog) return null;
  const rng = mulberry32(hash32(mine.seed >>> 0, n + 1, SALT)), c = lahdeCentre(mine, state), R = RULES.lahdeRangeM * 4;
  let best = null;
  for (let t = 0; t < TRIES; t++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * R, sx = Math.floor(c.x + Math.cos(a) * r), sy = Math.floor(c.y + Math.sin(a) * r);
    const near = (x, y) => (x + 0.5 - c.x) ** 2 + (y + 0.5 - c.y) ** 2 <= R * R;
    if (!rockOk(mine, sx, sy) || !near(sx, sy)) continue;
    const cells = [sx, sy], set = new Set([sy * mine.w + sx]), front = [sx, sy];
    while (cells.length / 2 < N && front.length) {
      const k = Math.floor(rng() * (front.length / 2)) * 2, fx = front[k], fy = front[k + 1];
      let grew = false;
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]].sort(() => rng() - 0.5)) {
        const nx = fx + d[0], ny = fy + d[1];
        if (set.has(ny * mine.w + nx) || !rockOk(mine, nx, ny) || !near(nx, ny)) continue;
        set.add(ny * mine.w + nx); cells.push(nx, ny); front.push(nx, ny); grew = true; break;
      }
      if (!grew) { front[k] = front[front.length - 2]; front[k + 1] = front[front.length - 1]; front.length -= 2; }
    }
    if (!best || cells.length > best.cells.length) best = { cells, x: sx, y: sy };
    if (cells.length / 2 >= N) break;
  }
  if (!best || best.cells.length / 2 < Math.min(N, MIN_BLOB)) return null;
  let x0 = mine.w, y0 = mine.h, x1 = -1, y1 = -1;
  for (let k = 0; k < best.cells.length; k += 2) {
    const x = best.cells[k], y = best.cells[k + 1], i = y * mine.w + x;
    mine.mat[i] = mat; mine.den[i] = 255;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  touch(mine, x0, y0, x1, y1);
  return best;
}

/** A sale from the backpack: `ids` = the mineral indices sold (amount > 0). Grows a vein when the pinned Lähde mineral is among them and the cooldown is over. Returns the vein or null. */
export function onBackpackSale(state, ids) {
  const rt = linesOf(state);
  if (!rt.lahde || !live || !ids.map(Number).includes(rt.lahde)) return null;
  if ((live.seed >>> 0) !== (state.mine.seed >>> 0)) return null;   // the live mine is not the one this state describes: no vein, no cooldown spent
  const rec = state.mine.lahde || { n: 0, t: 0 }, now = nowMs();
  if (rec.t && now - rec.t < RULES.lahdeCooldownS * 1000 && now >= rec.t) return null;
  const v = growVein(live, state, rt.lahde, rec.n);
  if (!v) return null;
  state.mine.lahde = { n: rec.n + 1, t: now };
  bus.emit('toast', { key: 'mine.lahdeVein' });
  return v;
}
