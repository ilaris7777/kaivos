// Granular falling (sand, gravel) in active 32x32 chunks only, plus the shared chunk-bookkeeping helpers.
import { MATERIALS } from '../data/materials.js';
import { tuning } from '../../shared/dev/tuning.js';

export const CH = 32;
const GRANULAR = new Uint8Array(MATERIALS.map(m => (m.granular ? 1 : 0)));

/** Allocate the chunk bookkeeping on a mine object. */
export function initChunks(mine) {
  mine.cx = Math.ceil(mine.w / CH); mine.cy = Math.ceil(mine.h / CH);
  const n = mine.cx * mine.cy;
  mine.dirtyChunk = new Uint8Array(n).fill(1);   // needs re-raster (renderer clears)
  mine.changed = new Uint8Array(n);              // differs from generated base (saved in delta)
  mine.active = new Uint8Array(n);
  mine.sleep = new Uint8Array(n);
  mine.activeList = [];
  mine.step = 0;
  mine.sandMoves = 0;
}

/** Grow the chunk bookkeeping after mine.h increased (deepen): old chunks keep their flags (the index cy*cx+cx stays valid), new ones are dirty, and chunks from row `fromRow` on are re-rastered. */
export function growChunks(mine, fromRow) {
  const oldN = mine.dirtyChunk.length;
  mine.cy = Math.ceil(mine.h / CH);
  const n = mine.cx * mine.cy, ext = (a, fill) => { const b = new Uint8Array(n).fill(fill); b.set(a.subarray(0, Math.min(oldN, n))); return b; };
  mine.dirtyChunk = ext(mine.dirtyChunk, 1); mine.changed = ext(mine.changed, 0); mine.active = ext(mine.active, 0); mine.sleep = ext(mine.sleep, 0);
  for (let k = Math.max(0, Math.floor(Math.max(0, fromRow - 4) / CH)) * mine.cx; k < n; k++) mine.dirtyChunk[k] = 1;
}

/** Wake chunks around a changed rectangle (and a few rows above, where sand may fall from). */
export function wake(mine, x0, y0, x1, y1) {
  const a = Math.max(0, Math.floor(x0 / CH) - 1), b = Math.min(mine.cx - 1, Math.floor(x1 / CH) + 1);
  const c = Math.max(0, Math.floor((y0 - 4) / CH)), d = Math.min(mine.cy - 1, Math.floor(y1 / CH) + 1);
  for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) {
    const k = cy * mine.cx + cx; mine.sleep[k] = 0;
    if (!mine.active[k]) { mine.active[k] = 1; mine.activeList.push(k); }
  }
}

/** Mark cells in [x0..x1]x[y0..y1] modified: chunks become changed + dirty (with 3 cell margin: outlines and crystal glow reach across chunk borders), sand wakes. */
export function touch(mine, x0, y0, x1, y1) {
  const cx0 = Math.max(0, Math.floor(x0 / CH)), cx1 = Math.min(mine.cx - 1, Math.floor(x1 / CH));
  const cy0 = Math.max(0, Math.floor(y0 / CH)), cy1 = Math.min(mine.cy - 1, Math.floor(y1 / CH));
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) mine.changed[cy * mine.cx + cx] = 1;
  const nd = mine.netDirty;                 // multiplayer host (js/net/host.js): chunks to diff for the next frame; absent in single player
  if (nd) for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) nd[cy * mine.cx + cx] = 1;
  const a = Math.max(0, Math.floor((x0 - 3) / CH)), b = Math.min(mine.cx - 1, Math.floor((x1 + 3) / CH));
  const c = Math.max(0, Math.floor((y0 - 3) / CH)), d = Math.min(mine.cy - 1, Math.floor((y1 + 3) / CH));
  for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) mine.dirtyChunk[cy * mine.cx + cx] = 1;
  wake(mine, x0, y0, x1, y1);
}

/** One simulation step of falling sand. Moves at most ~tuning.sandBudget cells per step. */
/** Cell boxes [x0, x1, y0, y1, ...] of the bodies other than `skip` (the same box as the single player's below). */
function bodyBoxes(ps, skip) {
  const out = [];
  for (const p of ps) if (p !== skip) out.push(Math.floor(p.x - 1.5), Math.floor(p.x + 1.5 - 1e-4), Math.floor(p.y - 8), Math.ceil(p.y) - 1);
  return out;
}
export function sandStep(mine) {
  const { mat, den, build, prot, w, h } = mine;
  const flip = mine.step++ & 1, step = mine.step;
  const list = mine.activeList, next = [];
  mine.activeList = [];                 // chunks woken during the pass land here
  let moves = 0;
  // the player's body is an obstacle: sand piles on the head instead of filling the body (no pop-up teleport)
  const pl = mine.player;
  const bx0 = pl ? Math.floor(pl.x - 1.5) : -9, bx1 = pl ? Math.floor(pl.x + 1.5 - 1e-4) : -9;
  const by0 = pl ? Math.floor(pl.y - 8) : -9, by1 = pl ? Math.ceil(pl.y) - 1 : -9;
  const el = mine.elevator, fy = el ? Math.floor(el.y) : -9, fx0 = el ? el.x - 2 : -9, fx1 = el ? el.x + 2 : -9;   // the cabin floor (one row, 5 columns) is an obstacle too
  const others = mine.players && mine.players.length > 1 ? bodyBoxes(mine.players, pl) : null;   // multiplayer: every other player's body too
  const inBody = (j) => {
    const jx = j % w, jy = (j / w) | 0;
    if ((jx >= bx0 && jx <= bx1 && jy >= by0 && jy <= by1) || (jy === fy && jx >= fx0 && jx <= fx1)) return true;
    if (others) for (let b = 0; b < others.length; b += 4) if (jx >= others[b] && jx <= others[b + 1] && jy >= others[b + 2] && jy <= others[b + 3]) return true;
    return false;
  };
  for (let n = 0; n < list.length; n++) {
    const k = list[n];
    if (moves > tuning.sandBudget) { next.push(k); continue; }   // over budget: continue next step
    const cx = k % mine.cx, cy = (k / mine.cx) | 0;
    const x0 = cx * CH, y0 = cy * CH, x1 = Math.min(w, x0 + CH), y1 = Math.min(h - 1, y0 + CH);
    let moved = 0;
    for (let y = y1 - 1; y >= y0; y--) {
      for (let s = 0; s < CH; s++) {
        const x = flip ? x0 + s : x1 - 1 - s;
        if (x >= x1) continue;
        const i = y * w + x, m = mat[i];
        if (!m || !GRANULAR[m] || (prot && prot[i])) continue;   // protected ground (under the shop and chest) never moves
        let j = i + w;
        if (mat[j] || build[j] || inBody(j) || (prot && prot[j])) {   // a protected cell (chest footprint, shop ground) is an obstacle for the destination too
          const dir = ((x + y + step) & 1) ? 1 : -1;
          if (x + dir > 1 && x + dir < w - 2 && !mat[j + dir] && !mat[i + dir] && !build[j + dir] && !inBody(j + dir) && !(prot && prot[j + dir])) j += dir;
          else if (x - dir > 1 && x - dir < w - 2 && !mat[j - dir] && !mat[i - dir] && !build[j - dir] && !inBody(j - dir) && !(prot && prot[j - dir])) j -= dir;
          else continue;
        }
        mat[j] = m; den[j] = den[i]; mat[i] = 0; den[i] = 0; moved++;
        const jx = j % w, jy = (j / w) | 0;
        touch(mine, Math.min(x, jx), y, Math.max(x, jx), jy);
      }
    }
    moves += moved;
    if (moved) { mine.sleep[k] = 0; next.push(k); }
    else if (++mine.sleep[k] < 30) next.push(k);
    else mine.active[k] = 0;
  }
  for (let n = 0; n < mine.activeList.length; n++) next.push(mine.activeList[n]);
  mine.activeList = next;
  mine.sandMoves += moves;
  return moves;
}
