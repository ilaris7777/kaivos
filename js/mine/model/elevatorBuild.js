// Building the elevator: kit check, site rules (surface, not over the shop / chest / museum / trees), auto-laying of the rails, extension and repair,
// and taking the shaft down again. The cabin itself lives in elevator.js. DOM-free.
import { bus } from '../../shared/bus.js';
import { touch } from './sand.js';
import { revealRect, planSeen, isSeen } from './fog.js';
import { canAfford, spend, BUILD_REACH, SNAP_SLACK } from './build.js';
import { museumSite } from './museumSite.js';
import { ELEV, B_SHAFT } from './elevator.js';

const r2 = (v) => Math.round(v * 100) / 100;
const toast = (key) => bus.emit('toast', { key });
const HALF = ELEV.half;

/** Reason code -> toast key (all Finnish in fi-mine.js). */
export const REASON_TOAST = {
  kit: 'mine.noElevator', surface: 'mine.elevatorSurface', hole: 'mine.elevatorHole', shop: 'mine.elevatorShop', museum: 'mine.elevatorMuseum',
  tree: 'mine.elevatorTree', exists: 'mine.elevatorExists', done: 'mine.elevatorDone', edge: 'mine.cantPlace', wood: 'mine.noMaterials',
};

/** Free kits: owned minus the one that stands in this mine. */
export const kitsFree = (state) => Math.max(0, ((state.player.elevator && state.player.elevator.owned) || 0) - (state.mine.elevator ? 1 : 0));
export const woodFor = (cells) => r2(cells * ELEV.woodPerCell);

const overlap = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;

/** Why a station at centre column cx cannot stand there: 'shop' | 'museum' | 'tree' | null. The station frame is 9 cells wide (cx-4 .. cx+4). */
export function siteConflict(mine, cx) {
  const a0 = cx - 4, a1 = cx + 5, sh = mine.shop, ch = mine.chest;
  if (overlap(a0, a1, sh.x0 - 2, sh.x1 + 2) || overlap(a0, a1, ch.x - 4, ch.x + 4)) return 'shop';
  const ms = mine.museumSite || (mine.museumSite = museumSite(mine));
  if (overlap(a0, a1, ms.x0 - 2, ms.x1 + 2)) return 'museum';
  if (mine.prot) for (let x = cx - HALF; x <= cx + HALF; x++) for (let y = 0; y < mine.h && y < 40; y++) if (mine.prot[y * mine.w + x]) return 'shop';
  for (const t of mine.trees || []) if (!t.gone && !t.cut && t.x >= a0 - 1 && t.x <= a1) return 'tree';
  return null;
}

/** The aimed cell, with the same reach rules as the other build items (null when out of reach). */
function aimCell(mine, aim) {
  if (!aim) return null;
  const pl = mine.player, ox = pl.x, oy = pl.y - 5;
  let dx = aim.x - ox, dy = aim.y - oy;
  const len = Math.hypot(dx, dy);
  if (len > BUILD_REACH + SNAP_SLACK) return null;
  if (len > BUILD_REACH) { dx *= BUILD_REACH / len; dy *= BUILD_REACH / len; }
  return { ax: Math.floor(ox + dx), ay: Math.floor(oy + dy) };
}

/** Rails to lay for a shaft with station row `top` at centre cx: scans down while all 5 columns are open (or already rails). */
function scan(mine, cx, top) {
  const cells = [];
  let y = top;
  for (; y < mine.h - 1; y++) {
    let ok = true;
    for (let x = cx - HALF; x <= cx + HALF && ok; x++) { const i = y * mine.w + x; if (mine.mat[i] || (mine.build[i] && mine.build[i] !== B_SHAFT) || (mine.prot && mine.prot[i])) ok = false; }   // rails never go into protected cells (the treasure chest's footprint)
    if (!ok) break;
    for (let x = cx - HALF; x <= cx + HALF; x++) if (mine.build[y * mine.w + x] !== B_SHAFT) cells.push(x, y);
  }
  return { cells, bot: y - 1 };
}

/**
 * Where the shaft would go for this aim, with no side effects (ghost preview and placing share it).
 * { kind:'elevator', ok, afford, reason, cells (rails to lay), cx, top, bot, extend, cost:{wood}, ax, ay } or null when the aim is out of reach.
 * ok = the place is fine; afford = a free kit and the wood. reason: the first thing wrong (see REASON_TOAST).
 */
export function planElevator(mine, state, aim) {
  const a = aimCell(mine, aim);
  if (!a) return null;
  const { ax, ay } = a, el = mine.elevator;
  const g = { kind: 'elevator', ok: false, afford: false, reason: null, cells: [], cx: ax, top: 0, bot: -1, extend: !!el, cost: { wood: 0 }, ax, ay };
  if (el) {                                           // build again: repair and extend the rails of the existing shaft
    if (Math.abs(ax - el.x) > HALF + 1 || ay < el.top - 2) { g.reason = 'exists'; return g; }
    g.cx = el.x; g.top = el.top;
  } else {
    const cx = ax;
    if (cx - HALF < 3 || cx + HALF > mine.w - 4) { g.reason = 'edge'; return g; }
    let top = 1e9;
    for (let x = cx - HALF; x <= cx + HALF; x++) top = Math.min(top, mine.surface[x]);
    g.cx = cx; g.top = top;
    if (ay > top + 4) { g.reason = 'surface'; return g; }
    const why = siteConflict(mine, cx);
    if (why) { g.reason = why; return g; }
  }
  const s = scan(mine, g.cx, g.top);
  g.cells = s.cells; g.bot = s.bot;
  if (!planSeen(mine, g) || (s.bot >= 0 && !isSeen(mine, g.cx, s.bot))) return null;                 // fog of reveal: an unseen shaft is not planned (no ghost, no hints about the dark)
  if (!el && s.bot - g.top + 1 < ELEV.minRows) { g.reason = 'hole'; return g; }
  if (el && !s.cells.length) { g.reason = 'done'; return g; }
  g.ok = true;
  g.cost = { wood: woodFor(s.cells.length / 2) };
  if (!el && kitsFree(state) < 1) g.reason = 'kit';
  else if (!canAfford(state, g.cost)) g.reason = 'wood';
  g.afford = !g.reason;
  return g;
}

/** Place / extend the shaft at the aim. Returns true when rails were laid. Toasts the reason otherwise. */
export function placeElevator(mine, state, aim) {
  const g = planElevator(mine, state, aim);
  if (!g) { toast('mine.cantPlace'); return false; }
  if (!g.ok || !g.afford) { toast(REASON_TOAST[g.reason] || 'mine.cantPlace'); return false; }
  spend(state, g.cost);
  state.mine.built = r2((state.mine.built || 0) + g.cost.wood);
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let n = 0; n < g.cells.length; n += 2) {
    const x = g.cells[n], y = g.cells[n + 1];
    mine.build[y * mine.w + x] = B_SHAFT;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  touch(mine, x0, y0, x1, y1);
  if (mine.fog) revealRect(mine, x0, y0, x1, y1, 1);       // the shaft is seen from top to bottom
  if (mine.elevator) mine.elevator.bot = Math.max(mine.elevator.bot, g.bot);
  else { mine.elevator = state.mine.elevator = { x: g.cx, top: g.top, bot: g.bot, y: g.top }; mine.elevTo = null; }
  bus.emit('built', { kind: 'elevator' });
  return true;
}

/** Shaft cells (x,y pairs) from row r down to the shaft's last rail row, for the axe preview and for taking them away. */
export function shaftCellsFrom(mine, r) {
  const el = mine.elevator, cells = [];
  if (!el) return cells;
  for (let y = Math.max(r, el.top); y <= el.bot; y++) for (let x = el.x - HALF; x <= el.x + HALF; x++) if (mine.build[y * mine.w + x] === B_SHAFT) cells.push(x, y);
  return cells;
}

/** Rails left without an elevator: the axe takes the whole connected rail body away (flood fill), 50 % of the wood back. */
function removeOrphan(mine, state, x, y) {
  const w = mine.w, h = mine.h, start = y * w + x;
  if (mine.build[start] !== B_SHAFT) return null;
  const seen = new Set([start]), q = [start]; let x0 = x, x1 = x, y0 = y, y1 = y;
  while (q.length) {
    const i = q.pop(), cx = i % w, cy = (i / w) | 0;
    mine.build[i] = 0;
    if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
    for (const j of [i - 1, i + 1, i - w, i + w]) { if (j < 0 || j >= w * h || seen.has(j) || mine.build[j] !== B_SHAFT) continue; if (Math.abs((j % w) - cx) > 1) continue; seen.add(j); q.push(j); }
  }
  touch(mine, x0, y0, x1, y1);
  const spent = woodFor(seen.size), back = r2(spent * ELEV.woodBack);
  if (back > 0) state.storage.items.wood = r2((state.storage.items.wood || 0) + back);
  state.mine.built = Math.max(0, r2((state.mine.built || 0) - spent));
  if (back > 0) bus.emit('pickup', { mat: 'wood', id: 'wood', amount: back });
  bus.emit('dig', { x: x + 0.5, y: y + 0.5, mat: 'wood', s: 0.5, n: 1 });
  bus.emit('built', { kind: 'elevator', removed: true });
  return back;
}

/**
 * The axe on a rail cell takes the shaft away from that row down (the cabin must be above the cut), 50 % of the wood back. Cutting at the station row
 * removes the whole elevator (the kit stays owned and can be built again). Returns the wood refunded, or null when nothing happened.
 */
export function removeShaft(mine, state, x, y) {
  const el = mine.elevator;
  if (!el) return removeOrphan(mine, state, x, y);
  const r = Math.max(y, el.top);
  if (r > el.top && el.y + 1 > r + 1e-6) { toast('mine.shaftBusy'); return null; }
  const cells = shaftCellsFrom(mine, r);
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let n = 0; n < cells.length; n += 2) {
    const cx = cells[n], cy = cells[n + 1];
    mine.build[cy * mine.w + cx] = 0;
    if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
  }
  if (cells.length) touch(mine, x0, y0, x1, y1);
  const spent = woodFor(cells.length / 2), back = r2(spent * ELEV.woodBack);
  if (back > 0) state.storage.items.wood = r2((state.storage.items.wood || 0) + back);
  state.mine.built = Math.max(0, r2((state.mine.built || 0) - spent));
  if (r <= el.top) { mine.elevator = state.mine.elevator = null; mine.elevTo = null; }
  else el.bot = r - 1;
  if (back > 0) bus.emit('pickup', { mat: 'wood', id: 'wood', amount: back });
  bus.emit('dig', { x: x + 0.5, y: y + 0.5, mat: 'wood', s: 0.5, n: 1 });
  bus.emit('built', { kind: 'elevator', removed: true });
  return back;
}
