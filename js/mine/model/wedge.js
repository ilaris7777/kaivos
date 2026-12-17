// Kiila ja lekka (wedge and sledge, phase 5 chunk 12). A swing tool: `hits` blows on a fault cell (model/faults.js) split off the block that the fault seams and the
// open space bound. The block is a 4-connected flood fill from the seam's neighbour that faces the player, through solid rock that is not a seam, never through
// protected ground (shop, chest, museum, chamber walls), bedrock, magma or a structure cell (ladder, platform, rope, beacon, elevator shaft): those bound it like air.
// A block that would free more than the Kiilan syvyys cap (40..80 cells, the seam cells it crushes included) does not split: the blow is then an ordinary weak crush.
// Split: the ore, gem and valuable stone cells of the block (the blast's loot rule) go to the backpack at 100 % yield (yieldAmount = the pickaxe's; a blast gives 60-90 %),
// through addItem (a full backpack keeps what fits and reports the rest as lost, like digging); the rest of the block and the seam cells it touches turn into thin
// gravel that falls through the sand sim (Puhdas halkeama: only half of it, the rest crumbles to dust). Deterministic: hash32 of (mine seed, split counter, cell).
// Off a fault, or in a mine without faults, the wedge is a weak crusher (hitCell with its own small face, power 1.4 x Lyöntivoima).
// Aim assist: the nearest exposed fault cell within reach that the player can see (line of sight through open space) and that lies within FAN of the aim direction.
import { TOOLS, BOUNCE_LIMIT } from '../data/tools.js';
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { faultsOn, isFault } from './faults.js';
import { digUpdate, findTarget, hitCell, hitStrength, yieldAmount, reportPickup, reachOf, powerLevel, toolRate, toastTooHard, aimPreview, rollRockDrops, lodeContactCells, noteEventDug } from './dig.js';
import { mineLines } from './runtime6.js';
import { toolValue } from '../../shop/data/upgrades.js';
import { perkValue } from '../../shop/data/perks.js';
import { addItem } from './backpack.js';
import { touch } from './sand.js';
import { fogDug } from './fog.js';
import { hash32 } from '../../shared/rng.js';
import { bus } from '../../shared/bus.js';

const GRAVEL = MAT_INDEX.gravel, BEDROCK = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma;
export const WEDGE_SALT = 0x6b11;
/** Aim assist fan: a fault cell may lie at most this far (cosine) off the aim direction; score = distance + FAN.turn x (1 - cos). */
export const FAN = { cos: 0.34, turn: 4 };
const lvl = (state, line) => (state && state.player && state.player.upgrades && state.player.upgrades[line]) || 0;
/** The biggest block a split may free (Kiilan syvyys): 40 cells at level 0, 60 at 5, 80 at level 15. */
export const blockCap = (state) => toolValue('wedgeDepth', lvl(state, 'wedgeDepth'));
/** Blows a split needs: 4, 3 with Tarkka isku (Lyöntivoima perk). */
export const hitsNeeded = (state) => perkValue(state, 'swingPower') || TOOLS.wedge.wedge.hits;
/** Share of the block's plain rock that turns to gravel: 1, 0.5 with Puhdas halkeama (Kiilan syvyys perk). */
export const rubbleShareOf = (state) => perkValue(state, 'wedgeDepth') || 1;
/** The blast's loot rule: ore, gem and valuable (non-filler) stone go to the backpack, everything else is rubble. */
export const isLoot = (m) => { const mm = MATERIALS[m]; return !!mm && !mm.filler && (mm.cls === 'ore' || mm.cls === 'gem' || (mm.cls === 'stone' && mm.price >= TOOLS.dynamite.blast.lootPrice)); };
/** A cell a split may take: solid, not bedrock / magma, not protected, no structure in it. */
export const splittable = (mine, i) => { const m = mine.mat[i]; return m !== 0 && m !== BEDROCK && m !== MAGMA && !mine.prot[i] && !(mine.build && mine.build[i]); };

/**
 * The block a split of fault cell (fx, fy) would free: { cells: [i], seams: [i] } (seams = the fault cells touching the block, the hit cell first), or { tooBig: true, n }
 * when the flood passes `cap` cells, or { none: true } when the seam has no splittable neighbour. `from` = the point the block is chosen toward (the player's chest).
 */
export function splitBlock(mine, fx, fy, cap, from) {
  const { w, h } = mine, hit = fy * w + fx;
  let start = -1, best = Infinity;
  for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
    const x = fx + dx, y = fy + dy;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = y * w + x;
    if (!splittable(mine, i) || isFault(mine, x, y)) continue;
    const d = from ? Math.hypot(x + 0.5 - from.x, y + 0.5 - from.y) : 0;
    if (d < best - 1e-9) { best = d; start = i; }
  }
  if (start < 0) return { none: true };
  const seen = new Set([start, hit]), cells = [start], seams = splittable(mine, hit) ? [hit] : [];
  for (let q = 0; q < cells.length; q++) {
    const i = cells[q], x = i % w, y = (i - x) / w;
    for (let n = 0; n < 4; n++) {
      const nx = n === 0 ? x - 1 : n === 1 ? x + 1 : x, ny = n === 2 ? y - 1 : n === 3 ? y + 1 : y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (seen.has(j)) continue;
      seen.add(j);
      if (!splittable(mine, j)) continue;                      // open space, protected ground, bedrock, magma, structures: the block's border
      if (isFault(mine, nx, ny)) seams.push(j);                // a seam: the border, crushed with the block
      else cells.push(j);
      if (cells.length + seams.length > cap) return { tooBig: true, n: cells.length + seams.length };   // the cap counts every cell the split frees, seams included
    }
  }
  return { cells, seams };
}

/** Free the block: loot to the backpack at 100 % yield, the rest to gravel (each broken rock cell rolls the Mythic drops, as a blast's do; loot on a lode's cells reports the lode). Returns { n, loot, rubble, gains: { matId: amount offered } }. */
export function applySplit(mine, state, tool, blk, fx, fy) {
  const { w, mat, den } = mine, W = tool.wedge, share = rubbleShareOf(state);
  mine.wedgeSeq = ((mine.wedgeSeq | 0) + 1) >>> 0;
  const seed = hash32((mine.seed >>> 0) ^ WEDGE_SALT, mine.wedgeSeq, fy * w + fx);
  const removed = new Map(), rt = mineLines(mine, state), drops = !!(rt.malmisade || rt.alkemia), extra = drops ? new Float32Array(MATERIALS.length) : null;
  const hit = mine.lodes && mine.lodes.length ? { i: [], m: [] } : null;
  let loot = 0, rubble = 0, x0 = w, y0 = mine.h, x1 = -1, y1 = -1;
  for (const i of blk.cells.concat(blk.seams)) {
    const m = mat[i], x = i % w, y = (i - x) / w;
    if (!m) continue;
    if (isLoot(m)) { removed.set(m, (removed.get(m) || 0) + den[i]); if (hit) { hit.i.push(i); hit.m.push(m); } mat[i] = 0; den[i] = 0; loot++; }
    else if (MATERIALS[m].granular) { /* already loose: it falls by itself */ }
    else {
      if (drops) rollRockDrops(mine, rt, i, x, y, m, extra);   // Mythic drops (6b): the same per-cell roll as a dug or blasted rock cell (before the cell changes)
      if (hash32(seed, x, y) % 1000 < Math.round(share * 1000)) { mat[i] = GRAVEL; den[i] = Math.max(1, Math.round(den[i] * W.rubbleDen)); rubble++; }
      else { mat[i] = 0; den[i] = 0; }
    }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 >= 0) touch(mine, x0, y0, x1, y1);
  if (hit && hit.i.length) lodeContactCells(mine, state, x0, y0, x1, y1, hit);   // "you struck a lode", as a pick hit on its cells says it
  if (mine.fog) fogDug(mine, fx, fy);
  const gains = {};
  for (const [m, rem] of [...removed].sort((a, b) => a[0] - b[0])) {
    const amount = yieldAmount(rem, m, mine.boosts), got = addItem(state, m, amount);
    gains[m] = amount;
    noteEventDug(mine, state, m, got);
    reportPickup(m, MATERIALS[m].id, amount, got);
  }
  if (drops) for (let m = 1; m < extra.length; m++) if (extra[m]) { const got = addItem(state, m, extra[m]); noteEventDug(mine, state, m, got); reportPickup(m, MATERIALS[m].id, extra[m], got); }
  const n = blk.cells.length + blk.seams.length;
  bus.emit('dig', { x: fx + 0.5, y: fy + 0.5, mat: mat[fy * w + fx] || GRAVEL, s: 1.6, n: Math.max(3, x1 - x0 + 1), wedge: true });
  bus.emit('wedge', { phase: 'split', x: fx + 0.5, y: fy + 0.5, n, loot, rubble });
  return { n, loot, rubble, gains };
}

/** Is fault cell i open to the air on a side (so it can be hit and seen)? */
const exposed = (mine, x, y) => (x > 0 && !mine.mat[y * mine.w + x - 1]) || (x < mine.w - 1 && !mine.mat[y * mine.w + x + 1]) || (y > 0 && !mine.mat[(y - 1) * mine.w + x]) || (y < mine.h - 1 && !mine.mat[(y + 1) * mine.w + x]);
/** Clear line from (px, py) to the nearest point of cell (x, y): every cell on the way but the target is open (a seam seen at a grazing angle still counts). */
function sees(mine, px, py, x, y) {
  const tx = Math.min(x + 0.99, Math.max(x + 0.01, px)), ty = Math.min(y + 0.99, Math.max(y + 0.01, py)), d = Math.hypot(tx - px, ty - py), n = Math.max(1, Math.ceil(d / 0.25));
  for (let k = 1; k < n; k++) {
    const cx = Math.floor(px + (tx - px) * k / n), cy = Math.floor(py + (ty - py) * k / n);
    if (cx === x && cy === y) return true;
    if (cx < 0 || cy < 0 || cx >= mine.w || cy >= mine.h) return false;
    if (mine.mat[cy * mine.w + cx]) return false;
  }
  return true;
}
/** Aim assist: the best exposed, visible fault cell within reach in the aim's fan, or null. */
export function nearestFault(mine, state, tool, aim) {
  const p = mine.player, px = p.x, py = p.y - 5, reach = reachOf(tool, state);
  let dx = aim.x - px, dy = aim.y - py; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
  let best = null, bs = Infinity;
  const xa = Math.max(0, Math.floor(px - reach)), xb = Math.min(mine.w - 1, Math.floor(px + reach)), ya = Math.max(0, Math.floor(py - reach)), yb = Math.min(mine.h - 1, Math.floor(py + reach));
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    const i = y * mine.w + x;
    if (!mine.mat[i] || !isFault(mine, x, y) || !splittable(mine, i)) continue;
    const ux = x + 0.5 - px, uy = y + 0.5 - py, d = Math.hypot(ux, uy);
    if (d > reach || d < 0.5) continue;
    const c = (ux * dx + uy * dy) / d;
    if (c < FAN.cos) continue;
    const sc = d + FAN.turn * (1 - c);
    if (sc >= bs || !exposed(mine, x, y) || !sees(mine, px, py, x, y)) continue;
    bs = sc; best = { kind: 'cell', x, y, dx: ux / d, dy: uy / d, dist: d, along: ux * dx + uy * dy, fault: true, assist: true };
  }
  return best;
}
/** The wedge's target: a fault cell (fault: true) or an ordinary crush target (findTarget). Precise aim (Shift) / smart aim off: the exact line only. */
export function wedgeTarget(mine, state, tool, aim) {
  if (faultsOn(mine)) {
    if (mine.precise || state.settings.smartAim === false) {
      const d = findTarget(mine, state, tool, aim.x, aim.y);
      return d && d.kind === 'cell' && isFault(mine, d.x, d.y) ? { ...d, fault: true } : d;
    }
    const f = nearestFault(mine, state, tool, aim);
    if (f) return f;
  }
  return findTarget(mine, state, tool, aim.x, aim.y);
}

/** Split strength of a blow on fault cell (x, y): the crusher's strength x faultMul (bounces below BOUNCE_LIMIT, like any hit). */
export const splitStrength = (mine, state, tool, x, y) => hitStrength(tool, mine.mat[y * mine.w + x], (y - mine.surface[x]) / 4, powerLevel(state, tool), mine.genVersion, 0) * tool.wedge.faultMul;

let lastBig = -1e9;
/** One blow on a fault target: 'bounce' | 'tap' (counted) | 'split' | 'crush' (block too big / none: an ordinary weak hit). */
export function wedgeStrike(mine, state, tool, tg) {
  const i = tg.y * mine.w + tg.x;
  if (splitStrength(mine, state, tool, tg.x, tg.y) < BOUNCE_LIMIT) { mine.wedge = null; toastTooHard(tg.x + 0.5, tg.y + 0.5, false); return 'bounce'; }
  const p = mine.player, cap = blockCap(state);
  const blk = splitBlock(mine, tg.x, tg.y, cap, { x: p.x, y: p.y - 5 });
  if (blk.tooBig || blk.none) {
    mine.wedge = null;
    const now = Date.now();
    if (blk.tooBig && now - lastBig > 2500) { lastBig = now; bus.emit('toast', { key: 'mine.wedge.tooBig', vars: { n: cap } }); }
    hitCell(mine, state, tool, tg.x, tg.y, tg.dx, tg.dy);
    return 'crush';
  }
  let st = mine.wedge;
  if (!st || st.i !== i) st = mine.wedge = { i, n: 0, idle: 0 };
  st.n++; st.idle = 0;
  const need = hitsNeeded(state);
  if (st.n < need) {
    bus.emit('dig', { x: tg.x + 0.5, y: tg.y + 0.5, mat: mine.mat[i], s: 0.4, n: 1, wedge: true });
    bus.emit('wedge', { phase: 'tap', x: tg.x + 0.5, y: tg.y + 0.5, n: st.n, need });
    return 'tap';
  }
  mine.wedge = null;
  applySplit(mine, state, tool, blk, tg.x, tg.y);
  return 'split';
}

/** Per sim tick with the wedge selected (mine.js calls this instead of digUpdate). */
export function wedgeUpdate(mine, state, tool, aim, using, dt) {
  digUpdate(mine, state, tool.id, null, false, dt);          // the shared timers: cooldown, swing pose, hold-tool energy, queued pickups
  if (mine.wedge && (mine.wedge.idle += dt) > tool.wedge.forget) mine.wedge = null;   // the count of blows on a seam is forgotten after a pause
  if (!using || !aim || mine.digCd > 0) return null;
  if (!faultsOn(mine) && (mine.kind || 'home') === 'home' && !mine.wedgeNote) { mine.wedgeNote = true; bus.emit('toast', { key: 'mine.wedge.noFaults' }); }
  const tg = wedgeTarget(mine, state, tool, aim);
  if (!tg || tg.kind !== 'cell') return null;
  mine.digCd = toolRate(tool, state) / (mine.player.toolMul || 1);
  mine.player.swing = 0.25;
  if (tg.fault) return wedgeStrike(mine, state, tool, tg);
  mine.wedge = null;
  return hitCell(mine, state, tool, tg.x, tg.y, tg.dx, tg.dy) === 'bounce' ? 'bounce' : 'crush';
}

/** Aim preview of the wedge: on a fault the block that would split (bounce / too big: the seam cell red), elsewhere the crusher's face. */
export function wedgePreview(mine, state, tool, aim) {
  const tg = wedgeTarget(mine, state, tool, aim);
  if (!tg || tg.kind !== 'cell') return null;
  if (!tg.fault) return aimPreview(mine, state, tool.id, aim);
  const i = tg.y * mine.w + tg.x, p = mine.player;
  const bounce = splitStrength(mine, state, tool, tg.x, tg.y) < BOUNCE_LIMIT;
  const blk = bounce ? null : splitBlock(mine, tg.x, tg.y, blockCap(state), { x: p.x, y: p.y - 5 });
  const ok = blk && blk.cells;
  const cells = ok ? blk.cells.concat(blk.seams).map((j) => ({ i: j, hard: false })) : [{ i, hard: true }];
  const st = mine.wedge && mine.wedge.i === i ? mine.wedge.n : 0;
  return { cells, bounce, tree: -1, cx: tg.x, cy: tg.y, assist: true, wedge: { n: st, need: hitsNeeded(state), ok: !!ok, tooBig: !!(blk && blk.tooBig) } };
}
