// Digging: hit strength, tool ellipse oriented along the aim, smart aim, yield into the backpack, trees.
import { structureAt, removeStructure, B_SHAFT } from './build.js';
import { shaftCellsFrom, removeShaft } from './elevatorBuild.js';
import { MATERIALS } from '../data/materials.js';
import { TOOLS, BOUNCE_LIMIT } from '../data/tools.js';
import { bus } from '../../shared/bus.js';
import { tuning } from '../../shared/dev/tuning.js';
import { touch } from './sand.js';
import { fogDug } from './fog.js';
import { addItem } from './backpack.js';
import { collectGain, countCleared } from './hoardRun.js';
import { effLevel, toolValue, WORKSHOP_LINES } from '../../shop/data/upgrades.js';
import { assistTarget, setHitStrength } from './aimassist.js';
import { HEAT, CLIMATE } from '../data/heat.js';
import { effHardness } from '../data/depth.js';
import { planLode, planGuaranteedLode } from './gen6deep.js';
import { DEPTH6 } from '../data/depth6.js';
import { mineLines } from './runtime6.js';
import { RULES } from '../../map/data/quality.js';
import { hash32 } from '../../shared/rng.js';
import { perkValue } from '../../shop/data/perks.js';

const BEDROCK = MATERIALS.findIndex(m => m.id === 'bedrock'), MAGMA = MATERIALS.findIndex(m => m.id === 'magma');
export const TREE_HITS = 5, TREE_WOOD = 3, TREE_H = 12, TREE_REGROW = 180;   // seconds for a stump to grow back
/** Height in cells of the tree-slot object (desert plants are lower than trees); desert plants give no wood. */
export const PLANT_H = { cactus: 10, shrub: 5, deadtree: 13 };
export const treeH = (t) => PLANT_H[t.kind] || TREE_H;
/** Hold tools clear a cell once less than this density is left (of 255). */
const CRUMBLE = 24;
const removedBuf = new Float32Array(MATERIALS.length);
let lastTooHard = -1e9;
const SALT_MALM = 0x3a1c;
const extraBuf = new Float32Array(MATERIALS.length);   // Mythic drops of the hit being applied: Malmisade (1 unit) and Alkemia (0.25 per halo cell)
/** Malmisade chance of one dug rock cell: min(2 %, 1.5 $ / price), so about +1.5 $ per cell for a mineral worth 75 $ or more. */
export const malmisadeChance = (mat) => { const pr = MATERIALS[mat] && MATERIALS[mat].price; return pr > 0 ? Math.min(RULES.malmisadeCap, RULES.malmisadeMoney / pr) : 0; };
/** Is this cell's rock-ness right for a Mythic drop: ordinary stone or soil, not protected, not built. */
const dropRock = (mine, i, m) => { const mm = MATERIALS[m], c = mm && mm.cls; return (c === 'stone' || c === 'soil') && !mm.granular && !mine.prot[i] && !(mine.build && mine.build[i]); };   // granular cells (sand, gravel) refill by falling: they could be farmed, so they never roll
/** Mythic drops of one cleared rock cell (pre-clear material m at x, y): adds Malmisade / Alkemia units to `buf`. A pure function of (mine seed, cell); shared by hits and blasts. */
export function rollRockDrops(mine, rt, i, x, y, m, buf) {
  if (!dropRock(mine, i, m)) return;
  if (rt.malmisade) { const p = malmisadeChance(rt.malmisade); if (p > 0 && hash32(mine.seed >>> 0, x * 7 + SALT_MALM, y) / 4294967296 < p) buf[rt.malmisade] += 1; }
  if (rt.alkemia && mine.halo && mine.halo[i] === rt.alkemia) { buf[rt.alkemia] += RULES.alkemiaUnits; mine.halo[i] = 0; }
}

/** Hit strength s = power * classMult * (1 + per * level of the tool's OWN power line) / effHardness (hardness grows below 40 m for non-soil).
 *  The 4th argument is the level of THAT line, `powerLevel(state, tool)`: pickPower for the pickaxe, drillBlade for the drill, none for the rest. */
//  The 6th argument is the Timanttikärki level (Mestaripaja, chunk 10, `tipLevel(state, tool)`): x(1 + 0.10 lvl) for the pickaxe and the jackhammer against gem and ore cells only.
export function hitStrength(tool, matId, depthM, pickPower = 0, gv = 0, tip = 0) {
  const m = MATERIALS[matId];
  if (!m || !m.cls) return 0;
  const mult = tool.mult[m.cls] || 0;
  if (!mult || !isFinite(m.hardness)) return 0;
  const eff = effHardness(m.hardness, m.cls, depthM, gv);
  const bonus = tool.powerLine ? 1 + (tool.per ?? 0.08) * effLevel(pickPower) : 1;
  const D = WORKSHOP_LINES.diamondTip, tm = tip > 0 && D.tools.includes(tool.id) && D.cls.includes(m.cls) ? 1 + D.per * tip : 1;
  return tool.power * (tool.kind === 'hold' ? tuning.holdPowerMul : 1) * mult * bonus * tm / eff;
}
/** Timanttikärki level that applies to hits by `tool` (0 for tools it does not fit). */
export const tipLevel = (state, tool) => (tool && WORKSHOP_LINES.diamondTip.tools.includes(tool.id) && state.player.upgrades.diamondTip) || 0;
/** Density removed from a cell by a hit of strength s at ellipse falloff f (1 centre .. 0.4 edge). */
export function removedDensity(s, falloff) { return Math.min(Math.max(s, 0), 1.6) * 120 * falloff; }
/** Backpack amount for removed density units. */
export function yieldAmount(removed, matId, boosts) {
  const b = boosts && boosts[matId];
  return removed / 255 * MATERIALS[matId].yield * (1 + ((b && b.yield) || 0));
}
setHitStrength(hitStrength, (tool, state) => reachOf(tool, state), (state, tool) => tipLevel(state, tool));
/** Level of the upgrade line that boosts `tool`'s hit strength (0 when it has none). */
export const powerLevel = (state, tool) => (tool.powerLine && state.player.upgrades[tool.powerLine]) || 0;
const lvlOf = (state, line) => (line && state.player.upgrades[line]) || 0;
/** Ellipse of a tool with the player's upgrades (the jackhammer's face widens with Leveys). */
export function toolShape(tool, state) {
  if (tool.air) return { rx: tool.shape.rx, ry: tool.shape.ry * toolValue(tool.air.widthLine, lvlOf(state, tool.air.widthLine)) };   // x(1 + 0.08 / lvl to 5, 0.04 after)
  if (tool.speedLine === 'shovelSpeed') { const k = perkValue(state, 'shovelSpeed'); if (k) return { rx: tool.shape.rx, ry: tool.shape.ry * (1 + k) }; }   // Kauha: a wider scoop (+8 / 16 / 24 %)
  return tool.shape;
}
/** Reach in cells: the tool's own, +1 for the jackhammer with Pitkä kärki (hammerWidth perk, 9 -> 10). */
export const reachOf = (tool, state) => tool.reach + (tool.air && state ? perkValue(state, 'hammerWidth') : 0);
/** Kylmä terä: the drill's hit strength x(1 + v) while its heat is below 20 %. */
export const COLD_HEAT = 0.2;
export const bladeMul = (mine, state, tool) => (tool.id === 'drill' && ((mine.player.heat || 0) < COLD_HEAT) ? 1 + perkValue(state, 'drillBlade') : 1);
/** Murtoisku: does this pickaxe hit strike with x2 strength? Deterministic: hash32 of (mine seed, cell, the mine's hit counter); no Math.random, so a multiplayer host rolls the same. */
export const CRIT_SALT = 0x6d75;
export function critRoll(mine, state, tool, x, y) {
  if (tool.powerLine !== 'pickPower') return false;
  const p = perkValue(state, 'pickPower');
  if (!(p > 0)) return false;
  mine.hitSeq = ((mine.hitSeq | 0) + 1) >>> 0;
  return hash32(hash32(mine.seed >>> 0, x, y), mine.hitSeq, CRIT_SALT) % 1000 < Math.round(p * 1000);
}
/** Air tank size in seconds of use (jackhammer, Säiliö line). */
export const tankSeconds = (tool, state) => tuning.airMul * tool.air.use * toolValue(tool.air.tankLine, lvlOf(state, tool.air.tankLine));   // x(1 + 0.2 / lvl to 5, 0.1 after)
/** Heat rise per second of drilling (drill, Jäähdytys line). */
export const heatRise = (tool, state) => tuning.heatMul * tool.heat.rise * toolValue(tool.heat.coolLine, lvlOf(state, tool.heat.coolLine));   // 1 - 0.12 / lvl to 5, 0.02 after, never below 0.2
/** Seconds between hits for a tool with the player's upgrades. */
export function toolRate(tool, state) {
  const lvl = tool.speedLine ? state.player.upgrades[tool.speedLine] || 0 : 0;
  return tool.rate * Math.pow(0.94, effLevel(lvl)) / Math.max(0.05, tuning.digRateMul * (tool.kind === 'hold' ? tuning.holdRateMul : 1));
}

const diggable = (mine, i) => mine.mat[i] !== 0 && mine.mat[i] !== BEDROCK && mine.mat[i] !== MAGMA && !mine.prot[i];

/**
 * Find the target of an aim: {kind:'cell',x,y,dx,dy,dist} | {kind:'tree',i} | {kind:'build',x,y} | null. Aim and results in world cells.
 * Smart aim: the target is the NEAREST solid cell along the aim line from the chest (exact grid traversal, no sampling gaps), within the
 * tool's reach; hold tools sweep a corridor PROBE.hold cells to each side of the line (their bore is 9-12 cells wide and the tool is drawn
 * about a cell below the chest); swing tools use the exact line (PROBE.swing = 0). Shift (mine.precise) uses the exact line only.
 * Digging tools: when that cell is not a mineral, the best exposed mineral near the aim direction is the target (assist: true, aimassist.js),
 * but only one no farther along the aim line than the direct hit (+ ASSIST_SLACK): the assist never skips a solid cell that lies between the player and the cursor.
 */
export function findTarget(mine, state, tool, ax, ay) {
  const smart = state.settings.smartAim !== false;
  const precise = !!mine.precise;
  const direct = rayTarget(mine, state, tool, ax, ay, smart && !precise ? probeOf(tool) : 0);
  if (direct && direct.kind !== 'cell') return direct;
  const p = mine.player, px = p.x, py = p.y - 5;
  const len = Math.hypot(ax - px, ay - py) || 1;
  // precise: smart aim off keeps any direct hit; Shift held (mine.precise, set from the input) digs exactly the aimed line
  if (precise || (!smart && direct)) { mine.aimLock = null; return direct; }
  // smart: the tool's own assist reach (aimassist.js) caps the distance; a direct hit caps how far along the aim line the pick may lie
  const along = smart && direct ? direct.along + ASSIST_SLACK : Infinity;
  const a = assistTarget(mine, state, tool, px, py, (ax - px) / len, (ay - py) / len, direct, smart ? Infinity : len + 1.5, along);
  return a || direct;
}
/** Corridor half-width (cells) around the aim line in which a solid cell counts as hit, per tool kind (0 = the exact line). Swing tools keep
 *  the exact line: a corridor made the pickaxe chase the leftovers at its tunnel's edges (a third less throughput in a straight tunnel). */
export const PROBE = { swing: 0, hold: 1.5 };
/** The assist may pick a mineral lying at most this much farther along the aim line (cell centres projected on it) than the direct hit. */
export const ASSIST_SLACK = 1;
const probeOf = (tool) => (tool.treesOnly || tool.kind === 'charge' || tool.kind === 'hook' ? 0 : tool.kind === 'hold' ? PROBE.hold : PROBE.swing);

/**
 * Nearest cell along the line (px,py) + t (dx,dy) (unit), t <= reach, within `halfW` cells of the line: exact (every cell the line crosses
 * counts, also one crossed only at a corner). Cells the line crosses are ordered by their entry distance, corridor cells by the projection
 * of their centre (so a cell on the line wins over a side cell at the same distance). `solidStops`: the first solid cell ends the search
 * (charges: never through protected ground or bedrock), otherwise non-diggable cells are passed. Returns {x,y,dist} | null.
 */
export function lineCell(mine, px, py, dx, dy, reach, halfW, solidStops) {
  const { w, h, mat } = mine, ex = 0.5 * (Math.abs(dx) + Math.abs(dy)), lim = ex + halfW;
  const ex2 = px + dx * reach, ey2 = py + dy * reach, pad = halfW + 1;
  const x0 = Math.max(0, Math.floor(Math.min(px, ex2) - pad)), x1 = Math.min(w - 1, Math.floor(Math.max(px, ex2) + pad));
  const y0 = Math.max(0, Math.floor(Math.min(py, ey2) - pad)), y1 = Math.min(h - 1, Math.floor(Math.max(py, ey2) + pad));
  const tin = (a, d, c) => (d > 1e-9 ? (c - a) / d : d < -1e-9 ? (c + 1 - a) / d : -Infinity);
  // a line running exactly along a cell border touches the cells on both sides: the one that holds the line just past the entry wins (floor rule)
  const holds = (x, y, t) => Math.floor(px + dx * (t + 1e-6)) === x && Math.floor(py + dy * (t + 1e-6)) === y;
  let best = -1, bestKey = Infinity, bestV = Infinity, bx = 0, by = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w + x;
    if (!mat[i]) continue;
    const ux = x + 0.5 - px, uy = y + 0.5 - py, u = ux * dx + uy * dy, av = Math.abs(uy * dx - ux * dy);
    if (av > lim + 1e-9 || u < 0.5) continue;
    let key;
    const touch = Math.abs(av - ex) <= 1e-9;     // the line only runs along an edge (or through a corner): floor rule, as a point on it would
    if (av < ex - 1e-9 || (touch && holds(x, y, u))) { key = Math.max(0, tin(px, dx, x), tin(py, dy, y)); if (key > reach) continue; }   // the line crosses the cell: entry distance
    else { if (halfW <= 0 || u - ex > reach) continue; key = u; }                                                    // corridor cell: its near side within reach
    if (!solidStops && !diggable(mine, i)) continue;
    const tie = Math.abs(key - bestKey) <= 1e-9;
    if (key < bestKey - 1e-9 || (tie && av < bestV - 1e-9) || (tie && Math.abs(av - bestV) <= 1e-9 && holds(x, y, key))) { bestKey = key; bestV = av; best = i; bx = x; by = y; }
  }
  if (best < 0 || !diggable(mine, best)) return null;
  return { x: bx, y: by, dist: Math.hypot(bx + 0.5 - px, by + 0.5 - py), along: (bx + 0.5 - px) * dx + (by + 0.5 - py) * dy };
}

function rayTarget(mine, state, tool, ax, ay, halfW) {
  const p = mine.player, px = p.x, py = p.y - 5;
  let dx = ax - px, dy = ay - py;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const reach = reachOf(tool, state);
  const smart = state.settings.smartAim !== false;
  const maxT = smart ? reach : Math.min(reach, len);
  if (tool.treesOnly && len <= reach) {           // axe on a structure: only the exact aimed cell, never the player's own column by accident
    const cx = Math.floor(ax), cy = Math.floor(ay);
    const onTree = mine.trees.some(tr => !tr.cut && !tr.gone && ax >= tr.x - 1 && ax < tr.x + 1 && ay >= tr.y - treeH(tr) && ay < tr.y);
    if (!onTree && cx >= 0 && cy >= 0 && cx < mine.w && cy < mine.h) {
      const b = mine.build[cy * mine.w + cx];
      if ((b >= 1 && b <= 3) || b === B_SHAFT) return { kind: 'build', x: cx, y: cy };
    }
  }
  if (smart && !tool.treesOnly) {                 // digging tools: exact traversal of the aim line (and the corridor around it)
    const c = lineCell(mine, px, py, dx, dy, reach, halfW, tool.kind === 'charge');
    return c && { kind: 'cell', x: c.x, y: c.y, dx, dy, dist: c.dist, along: c.along };
  }
  for (let t = smart ? 1 : maxT; t <= maxT + 1e-6; t += smart ? 0.5 : 1) {
    const x = px + dx * t, y = py + dy * t, cx = Math.floor(x), cy = Math.floor(y);
    if (tool.treesOnly) for (let i = 0; i < mine.trees.length; i++) {
      const tr = mine.trees[i];
      if (!tr.cut && !tr.gone && x >= tr.x - 1 && x < tr.x + 1 && y >= tr.y - treeH(tr) && y < tr.y) return { kind: 'tree', i };
    }
    if (cx < 0 || cy < 0 || cx >= mine.w || cy >= mine.h) break;
    if (tool.treesOnly) { if (mine.mat[cy * mine.w + cx]) break; continue; }   // the axe never digs ground
    if (diggable(mine, cy * mine.w + cx)) return { kind: 'cell', x: cx, y: cy, dx, dy, dist: Math.hypot(cx + 0.5 - px, cy + 0.5 - py), along: (cx + 0.5 - px) * dx + (cy + 0.5 - py) * dy };
    if (tool.kind === 'charge' && mine.mat[cy * mine.w + cx]) break;      // a charge ray stops at the first solid cell: never through protected ground or bedrock
  }
  return null;
}

export function toastTooHard(x, y, hold) {
  bus.emit('bounce', { x, y, hold: !!hold });
  const now = Date.now();
  if (now - lastTooHard > 1500) { lastTooHard = now; bus.emit('toast', { key: 'mine.tooHard' }); }
}

/**
 * Visit every diggable cell inside the tool ellipse centred on (tx,ty), oriented along (dx,dy):
 * fn(i, x, y, matId, strength, q) with q = ellipse distance 0 (centre) .. 1 (edge). Shared by hitCell and the aim preview,
 * so the preview always shows exactly the cells a hit would touch.
 */
export function forHitCells(mine, state, tool, tx, ty, dx, dy, fn) {
  const { w, h, mat, surface } = mine;
  const pp = powerLevel(state, tool), tip = tipLevel(state, tool);
  const cxm = tx + 0.5, cym = ty + 0.5;
  const hold = tool.kind === 'hold', blade = bladeMul(mine, state, tool);
  const { rx, ry } = toolShape(tool, state), R = Math.ceil(Math.max(rx, ry)) + 1;
  for (let y = Math.max(0, ty - R); y <= Math.min(h - 1, ty + R); y++) {
    for (let x = Math.max(0, tx - R); x <= Math.min(w - 1, tx + R); x++) {
      const i = y * w + x, m = mat[i];
      if (!m || !diggable(mine, i)) continue;
      const u = (x + 0.5 - cxm) * dx + (y + 0.5 - cym) * dy, v = -(x + 0.5 - cxm) * dy + (y + 0.5 - cym) * dx;
      const qu = (u / rx) * (u / rx), qv = (v / ry) * (v / ry);
      const q = hold ? qu * qu + qv * qv : qu + qv;      // hold tools cut a squarer bore (superellipse): the tunnel ends are cleared as well as the middle
      if (q > 1) continue;
      fn(i, x, y, m, hitStrength(tool, m, (y - surface[x]) / 4, pp, mine.genVersion, tip) * blade, q, qu);
    }
  }
}

/**
 * Aim preview for the renderer: { cells: [{i, hard}], bounce, tree } or null.
 * bounce = the centre cell is too hard (the hit would do nothing); hard = that cell would not be dug.
 */
export function aimPreview(mine, state, toolId, aim) {
  const tool = TOOLS[toolId];
  if (!tool || !aim || tool.kind === 'charge') return null;     // the charge tool has its own ring preview (blast.js)
  const target = findTarget(mine, state, tool, aim.x, aim.y);
  if (!target) return null;
  if (target.kind === 'tree') return { cells: [], bounce: false, tree: target.i };
  if (target.kind === 'build') {
    const st = mine.build[target.y * mine.w + target.x] === B_SHAFT ? { cells: shaftCellsFrom(mine, target.y) } : structureAt(mine, target.x, target.y), cells = [];
    if (st) for (let n = 0; n < st.cells.length; n += 2) cells.push({ i: st.cells[n + 1] * mine.w + st.cells[n], hard: false });
    return { cells, bounce: false, tree: -1, cx: target.x, cy: target.y };
  }
  const centre = target.y * mine.w + target.x;
  const pp = powerLevel(state, tool);
  const bounce = hitStrength(tool, mine.mat[centre], (target.y - mine.surface[target.x]) / 4, pp, mine.genVersion, tipLevel(state, tool)) * bladeMul(mine, state, tool) < BOUNCE_LIMIT;
  const cells = [];
  forHitCells(mine, state, tool, target.x, target.y, target.dx, target.dy, (i, x, y, m, s) => cells.push({ i, hard: bounce || s < BOUNCE_LIMIT }));
  return { cells, bounce, tree: -1, cx: target.x, cy: target.y, assist: !!target.assist };
}

/**
 * First contact with a mother lode (v6): this hit's cell box overlaps the bounding box of a lode, and a cell of the lode's own mineral that this hit removed lies in the
 * lode's cell set. The lode id (its band) goes into state.mine.lodesSeen (saved with the state, reset with every new mine) and a 'lode' event fires once for the HUD.
 */
const lodeHit = { i: [], m: [] };   // cells (and their minerals) removed by the hit being applied
const lodeCells = new WeakMap();    // lode object -> Set of its cell indices (rebuilt on demand with planLode, never saved)
function cellsOf(mine, L) {
  let s = lodeCells.get(L);
  if (!s && L.core) { s = new Set(L.cells); lodeCells.set(L, s); }   // a meteorite core keeps its (small) cell list
  if (!s) {
    const g = mine.genOpts || {}, P = L.guaranteed ? planGuaranteedLode(g.seed >>> 0, mine.w, L.mat, DEPTH6) : planLode(g.seed >>> 0, mine.w, L.band, g.unlocked ? new Set(g.unlocked.map(Number)) : null, DEPTH6);
    s = new Set(P ? P.idx : []); lodeCells.set(L, s);
  }
  return s;
}
export function lodeContact(mine, state, x0, y0, x1, y1, hit) {
  const seen = state.mine.lodesSeen || (state.mine.lodesSeen = []);
  for (const L of mine.lodes) {
    if (x1 < L.x0 || x0 > L.x1 || y1 < L.y0 || y0 > L.y1 || !removedBuf[L.mat] || seen.includes(L.band)) continue;
    if (hit) { const cs = cellsOf(mine, L); let ok = false; for (let k = 0; k < hit.i.length && !ok; k++) ok = hit.m[k] === L.mat && cs.has(hit.i[k]); if (!ok) continue; }
    seen.push(L.band);
    bus.emit('lode', { band: L.band, mat: L.mat, rarity: L.rarity, n: L.n, core: !!L.core });
  }
}
/** lodeContact for cells removed outside hitCell (the wedge's split): `hit` = { i: [cells], m: [their minerals] }. */
export function lodeContactCells(mine, state, x0, y0, x1, y1, hit) {
  if (!mine.lodes || !mine.lodes.length) return;
  removedBuf.fill(0);
  for (const m of hit.m) removedBuf[m] = 1;
  lodeContact(mine, state, x0, y0, x1, y1, hit);
}
/** An event level (chunk 11) counts what was dug inside it (state.level.dug[mat]): only those units earn the event shop's bonus. */
export function noteEventDug(mine, state, m, got) {
  const lv = state.level;
  if (!(got > 0) || typeof m !== 'number' || !mine || mine.kind !== 'event' || !lv || lv.kind !== 'event') return;
  const d = lv.dug || (lv.dug = {});
  d[m] = Math.round(((d[m] || 0) + got) * 1000) / 1000;
}

/** Perform one hit with `tool` centred on cell (tx,ty), ellipse oriented along (dx,dy). Returns 'bounce' | 'ok'. */
export function hitCell(mine, state, tool, tx, ty, dx, dy) {
  const { w, h, mat, den, surface } = mine;
  const pp = powerLevel(state, tool);
  const cxm = tx + 0.5, cym = ty + 0.5;
  const centre = ty * w + tx;
  const s0 = hitStrength(tool, mat[centre], (ty - surface[tx]) / 4, pp, mine.genVersion, tipLevel(state, tool)) * bladeMul(mine, state, tool);
  if (s0 < BOUNCE_LIMIT) { toastTooHard(cxm, cym, tool.kind === 'hold'); return 'bounce'; }
  removedBuf.fill(0); lodeHit.i.length = 0; lodeHit.m.length = 0;
  const rt = mineLines(mine, state), drops = !!(rt.malmisade || rt.alkemia);
  if (drops) extraBuf.fill(0);
  const crumble = tool.kind === 'hold' ? CRUMBLE : 1;     // a power tool leaves no thin crust of rock behind (3 hits would otherwise leave a few density points)
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const crit = critRoll(mine, state, tool, tx, ty), cm = crit ? 2 : 1;   // Murtoisku: x2 strength on the cells that are diggable at all (a crit never breaks a cell a normal hit would bounce off)
  forHitCells(mine, state, tool, tx, ty, dx, dy, (i, x, y, m, s0i, q, qu) => {
    const sb = i === centre ? s0 : s0i;
    if (sb < BOUNCE_LIMIT) return;
    const s = sb * cm;
    const falloff = 1 - 0.6 * Math.sqrt(tool.kind === 'hold' ? qu : q);   // hold tools bore a clean tunnel: they fall off along the aim only, so the full width is cut
    if (!den[i]) { mat[i] = 0; }                     // heal cells left at density 0 by the old rounding bug: any hit clears them
    else {
      const rem = Math.min(den[i], removedDensity(s, falloff));
      if (rem <= 0) return;
      removedBuf[m] += rem; if (mine.lodes && mine.lodes.length) { lodeHit.i.push(i); lodeHit.m.push(m); }
      const left = Math.round(den[i] - rem);
      if (left < crumble) {
        mat[i] = 0; den[i] = 0;
        if (mine.collect) countCleared(state, mine, m);   // a cache level (chunk 11b): cleared seeded / host cells for "Tyhjennetty"
        if (drops) rollRockDrops(mine, rt, i, x, y, m, extraBuf);   // Mythic rules (chunk 6b): a cleared rock cell. The roll is a pure function of (mine seed, cell): digging the same cell again can never roll twice
      } else den[i] = left;   // never leave a solid cell with density 0
    }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  });
  if (x1 < 0) return 'ok';
  if (mine.lodes && mine.lodes.length) lodeContact(mine, state, x0, y0, x1, y1, lodeHit);
  touch(mine, x0, y0, x1, y1);
  if (mine.fog) fogDug(mine, tx, ty);
  const centreMat = mat[centre] || mineLastMat(removedBuf);
  const hold = tool.kind === 'hold';
  bus.emit('dig', { x: cxm, y: cym, mat: centreMat, s: s0, n: x1 - x0 + 1, hold, crit });
  for (let m = 1; m < removedBuf.length; m++) {
    if (!removedBuf[m]) continue;
    const amount = yieldAmount(removedBuf[m], m, mine.boosts);
    if (mine.collect) {                               // a cache level (chunk 11b): seeded minerals go straight to storage at the tool's yield, host rock gives nothing
      const got = collectGain(state, mine, m, amount);
      if (got > 0) { if (hold) queuePickup(mine, m, MATERIALS[m].id, got, got); else reportPickup(m, MATERIALS[m].id, got, got, true); }
      continue;
    }
    const got = addItem(state, m, amount);
    noteEventDug(mine, state, m, got);
    if (hold) queuePickup(mine, m, MATERIALS[m].id, amount, got); else reportPickup(m, MATERIALS[m].id, amount, got);
  }
  if (drops) for (let m = 1; m < extraBuf.length; m++) {
    if (!extraBuf[m]) continue;
    const amount = extraBuf[m], got = addItem(state, m, amount);
    noteEventDug(mine, state, m, got);
    if (hold) queuePickup(mine, m, MATERIALS[m].id, amount, got); else reportPickup(m, MATERIALS[m].id, amount, got);
  }
  return 'ok';
}
/** Every gain is reported: 'pickup' for what went into the backpack (lost = part that did not fit), 'pickupLost' when nothing fit. */
export function reportPickup(mat, id, amount, got, store = false) {
  const lost = Math.max(0, amount - got);
  if (got > 0) bus.emit('pickup', store ? { mat, id, amount: got, lost: 0, store: true } : { mat, id, amount: got, lost: lost > 1e-9 ? lost : 0 });   // store: went straight to storage (a cache level)
  else if (amount > 0) bus.emit('pickupLost', { mat, id, amount });
}
/**
 * Hold tools hit ~10 times a second: their pickups are collected per material and reported together every PICKUP_BATCH s of game time
 * (and at once when the button is released), so the HUD updates a few times a second instead of 10 x materials.
 */
export const PICKUP_BATCH = 0.25;
function queuePickup(mine, mat, id, amount, got) {
  const pend = mine.pend || (mine.pend = new Map());
  let e = pend.get(mat);
  if (!e) pend.set(mat, e = { id, got: 0, lost: 0 });
  e.got += got; e.lost += Math.max(0, amount - got);
}
export function flushPickups(mine) {
  const pend = mine.pend; mine.pendT = 0;
  if (!pend || !pend.size) return;
  for (const [mat, e] of pend) {
    if (e.got > 0) bus.emit('pickup', mine.collect ? { mat, id: e.id, amount: e.got, lost: 0, store: true } : { mat, id: e.id, amount: e.got, lost: e.lost > 1e-9 ? e.lost : 0 });
    else if (e.lost > 0) bus.emit('pickupLost', { mat, id: e.id, amount: e.lost });
  }
  pend.clear();
}
function mineLastMat(buf) { let best = 1, v = 0; for (let m = 1; m < buf.length; m++) if (buf[m] > v) { v = buf[m]; best = m; } return best; }

function hitTree(mine, state, i) {
  const t = mine.trees[i];
  t.hits = (t.hits || 0) + 1;
  bus.emit('dig', { x: t.x, y: t.y - 4, mat: 'wood', s: 0.5, n: 1 });
  if (t.hits >= TREE_HITS) {
    t.cut = true; mine.treesChanged = true;
    if (t.kind) return;                // a cactus / dead shrub is felled for nothing
    const got = addItem(state, 'wood', TREE_WOOD);
    reportPickup('wood', 'wood', TREE_WOOD, got);
  }
}

/** Hold-tool energy: heat (drill, 0..1, jams at 1 until 0) and air (jackhammer, 1 = full tank, 0 = sputtering). Plain numbers on mine.player. */
export function toolEnergy(p) { return { heat: p.heat || 0, jam: !!p.jam, air: p.air == null ? 1 : p.air }; }

/** Seconds without a hit before a hold tool starts to cool / refill (stops tap-drilling from dodging the heat). */
export const REST_DELAY = 0.3;
/** An empty jackhammer tank refills at this share of the normal rate while the trigger is still held (sputtering); it resumes at SPUTTER_END. */
export const SPUTTER_REFILL = 0.4, SPUTTER_END = 0.15;
const isSputter = (p) => (p.air == null ? 1 : p.air) <= 0 || !!p.sputter;

/**
 * One tick of the drill's cooling and the jackhammer's refill (the heat / air cost of a hit is charged in holdUpdate, per hit, so tapping
 * costs the same as holding). Nothing cools or refills until `p.restT` >= REST_DELAY s since the last hit; heat falls 1/4 per second, the tank
 * refills in `refill` s. `cutting` = the trigger is held on a target: an empty tank then refills at 40 % while the tool sputters.
 */
export function energyTick(mine, state, toolId, cutting, dt) {
  const p = mine.player, D = TOOLS.drill, J = TOOLS.jackhammer;
  p.restT = (p.restT || 0) + dt;
  const rested = p.restT >= REST_DELAY;
  let heat = p.heat || 0, air = p.air == null ? 1 : p.air;
  if (rested) heat -= D.heat.fall * dt * (p.jam ? perkValue(state, 'drillCool') || 1 : 1);   // Hätäjäähdytys: a jammed drill cools x1.5 (4.3 -> 3.0 s)
  if (heat <= 0) { heat = 0; p.jam = false; }
  p.heat = Math.min(1, heat);
  if (toolId === 'jackhammer' && cutting && isSputter(p)) { air = Math.min(1, air + dt * SPUTTER_REFILL / J.air.refill); if (air >= SPUTTER_END) p.sputter = false; }
  else if (rested) { air = Math.min(1, air + dt / J.air.refill); p.sputter = false; }
  p.air = air;
  if (p.jam) { p.steamT = (p.steamT || 0) - dt; if (p.steamT <= 0) { p.steamT = 0.35; bus.emit('steam', { x: p.x + p.facing * 2, y: p.y - 9 }); } }
}
/** Heat (drill) / air (jackhammer) cost of one hit that took `iv` s; a bounce adds the drill's extra heat. */
function chargeHit(p, state, tool, iv, bounced, sputter) {
  p.restT = 0;
  if (tool.heat) {
    const hot = (p.effHot || 0) >= CLIMATE.drillLevel ? HEAT.drillMul : 1;   // from effective hot level 2 the drill heats x1.5
    let heat = (p.heat || 0) + heatRise(tool, state) * iv * hot + (bounced ? tool.heat.bounce : 0);
    if (heat >= 1) { heat = 1; if (!p.jam) { p.jam = true; bus.emit('steam', { x: p.x, y: p.y - 9 }); bus.emit('toast', { key: 'mine.drillJam' }); } }
    p.heat = heat;
  }
  if (tool.air && !sputter) {
    p.air = Math.max(0, (p.air == null ? 1 : p.air) - iv / tankSeconds(tool, state));
    if (p.air <= 0) p.sputter = true;
  }
}

/** Hold tools (drill, jackhammer): rate-limited hits while `using`; heat / air are charged per successful hit. */
function holdUpdate(mine, state, tool, aim, using, dt) {
  const p = mine.player;
  if (p.expJam && using && (p.hotJamT = (p.hotJamT || 0) - dt) <= 0) { p.hotJamT = 2; bus.emit('steam', { x: p.x, y: p.y - 9 }); bus.emit('toast', { key: 'mine.powerJam' }); }   // exposure at a full meter: power tools stay jammed until the body has recovered
  const target = using && aim && !p.jam && !p.expJam ? findTarget(mine, state, tool, aim.x, aim.y) : null;
  const cell = target && target.kind === 'cell' ? target : null;
  energyTick(mine, state, tool.id, !!cell, dt);
  p.holding = !!cell && !p.jam && !p.expJam;
  if (!cell || p.jam || p.expJam || mine.digCd > 0) return;
  const sputter = !!tool.air && isSputter(p);
  const baseIv = sputter ? perkValue(state, 'hammerTank') || tool.air.sputterRate : toolRate(tool, state);   // Tasainen syöttö: 0.40 -> 0.30 / 0.22 s   // heat / air are charged for the base interval: exposure slows the hits, not the cost per block
  mine.digCd = baseIv / (p.toolMul || 1);
  const r = hitCell(mine, state, tool, cell.x, cell.y, cell.dx, cell.dy);
  chargeHit(p, state, tool, baseIv, r === 'bounce', sputter);
}

/**
 * Dig with the selected tool while `using`. aim = world cell coords {x,y} (already converted) or null.
 * Rate-limited by tool rate; digging never stops for a full backpack (addItem clamps and toasts).
 * Hold tools (kind 'hold') keep cutting while held; energy (heat / air) also recovers while another tool is selected.
 */
export function digUpdate(mine, state, toolId, aim, using, dt) {
  const tool = TOOLS[toolId];
  mine.digCd = Math.max(0, (mine.digCd || 0) - dt);
  mine.player.swing = Math.max(0, (mine.player.swing || 0) - dt);
  if (mine.pend && mine.pend.size) {            // collected hold-tool pickups: report every PICKUP_BATCH s, at once on release or tool change
    mine.pendT = (mine.pendT || 0) + dt;
    if (mine.pendT >= PICKUP_BATCH || !using || !tool || tool.kind !== 'hold') flushPickups(mine);
  }
  if (tool && tool.kind === 'hold') { holdUpdate(mine, state, tool, aim, using, dt); return; }
  if (tool && tool.kind === 'hook') { mine.player.holding = false; energyTick(mine, state, toolId, false, dt); return; }   // the hook is fired by a press, see updateMine
  if (tool && tool.kind === 'charge') { mine.player.holding = false; energyTick(mine, state, toolId, false, dt); return; }   // placing is edge-triggered, see updateMine
  mine.player.holding = false;
  energyTick(mine, state, toolId, false, dt);
  rhythmTick(mine.player, tool, dt);
  if (!tool || !using || !aim || mine.digCd > 0) return;
  const target = findTarget(mine, state, tool, aim.x, aim.y);
  if (!target) { rhythmReset(mine.player); return; }   // a swing at nothing breaks the chain
  mine.digCd = toolRate(tool, state) * rhythmMul(mine.player, tool, state) / (mine.player.toolMul || 1);   // exposure: slower dig rate; Rytmi: quicker from the 4th unbroken hit
  mine.player.swing = 0.25;
  if (target.kind === 'tree') {
    hitTree(mine, state, target.i); return;
  }
  if (target.kind === 'build') { if (mine.build[target.y * mine.w + target.x] === B_SHAFT) removeShaft(mine, state, target.x, target.y); else removeStructure(mine, state, target.x, target.y); return; }
  const r = hitCell(mine, state, tool, target.x, target.y, target.dx, target.dy);
  if (r === 'bounce') rhythmReset(mine.player); else rhythmHit(mine.player, tool);
}
/**
 * Rytmi (pickSpeed perk): runtime chain on mine.player.rhythm = { n, gap, id }, never saved. n = unbroken hits so far; from the 4th hit (n >= RHYTHM_FROM) the swing
 * interval is x(1 - c). The chain breaks on a miss, a bounce, a pause longer than RHYTHM_GAP s without a hit, or another tool.
 */
export const RHYTHM_FROM = 3, RHYTHM_GAP = 0.6;
export function rhythmReset(p) { p.rhythm = null; }
function rhythmTick(p, tool, dt) {
  const r = p.rhythm;
  if (!r) return;
  r.gap += dt;
  if (!tool || r.id !== tool.id || r.gap > RHYTHM_GAP) p.rhythm = null;
}
function rhythmHit(p, tool) {
  if (tool.speedLine !== 'pickSpeed') return;
  const r = p.rhythm || (p.rhythm = { n: 0, gap: 0, id: tool.id });
  r.n++; r.gap = 0;
}
/** Factor on the swing interval: 1, or 1 - c once RHYTHM_FROM hits are unbroken. */
export function rhythmMul(p, tool, state) {
  const r = p.rhythm;
  return r && tool.speedLine === 'pickSpeed' && r.n >= RHYTHM_FROM ? 1 - perkValue(state, 'pickSpeed') : 1;
}
