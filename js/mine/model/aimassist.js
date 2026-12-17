// Mineral aim assist (quality of life): a digging tool whose aim does not hit a mineral locks on the best exposed mineral
// in a cone around the aim direction. Pure model code, no rendering; used by findTarget (dig.js) so digging, the aim preview
// and the touch stick all agree.
import { MATERIALS, isFiller } from '../data/materials.js';
import { TOOLS, BOUNCE_LIMIT } from '../data/tools.js';
import { isSeen } from './fog.js';
import { tuning } from '../../shared/dev/tuning.js';

/** Stone that sells for at least this is a mineral too (same notion as the blast loot price: bog oak, marble, slate, soapstone). */
export const MINERAL_STONE_PRICE = TOOLS.dynamite.blast.lootPrice;
/** A locked cell is kept while it stays within this multiple of the cone (hysteresis), and a new pick must beat its score by SWITCH_MARGIN. */
export const KEEP_CONE = 1.35, SWITCH_MARGIN = 0.2;
const DEG = Math.PI / 180;

/** Valuable material: ore or gem class, or stone worth at least MINERAL_STONE_PRICE. Soil, granite, gravel and filler (`filler: true`: basalt, kimberlite, ash) are not. */
export function isMineralMat(m) {
  const mm = MATERIALS[m];
  return !!mm && !isFiller(mm) && (mm.cls === 'ore' || mm.cls === 'gem' || (mm.cls === 'stone' && mm.price >= MINERAL_STONE_PRICE));
}
export const assistOn = (state) => !!state && !!state.settings && state.settings.mineralAim !== false;
/** Only digging tools get assistance: swing / hold tools that cut ground (not the axe, dynamite, hook or builds). */
export const assistTool = (tool) => !!tool && !tool.treesOnly && (tool.kind === 'swing' || tool.kind === 'hold') && tool.power > 0;

/** Straight line chest -> cell centre crosses only air (structures are air in `mat`) before the cell itself: an exposed face. */
export function exposed(mine, px, py, cx, cy, dist) {
  const { w, mat } = mine;
  const ux = (cx + 0.5 - px) / dist, uy = (cy + 0.5 - py) / dist;
  for (let t = 0.5; t < dist - 0.3; t += 0.25) {
    const x = Math.floor(px + ux * t), y = Math.floor(py + uy * t);
    if (x === cx && y === cy) return true;
    if (x < 0 || y < 0 || x >= w || y >= mine.h) return false;
    if (mat[y * w + x] !== 0) return false;
  }
  return true;
}
/**
 * Hold tools (drill reach 10, jackhammer 9) get a wider assist than a plain ray: the assist searches HOLD_REACH_BONUS cells beyond the
 * tool's reach and its cone is HOLD_CONE_MUL times wider (28 -> ~50 deg half-angle by default), because a bore only chews up the aimed
 * face and used to leave single mineral cells ~45 deg off the aim line (the old 42 deg cone missed them). A cursor farther away than the
 * reach still aims in its direction (the ray and the cone are cut at the reach, not ignored). Partly dug mineral cells (density < 255)
 * score PARTIAL_BONUS better so a vein is finished before the bore moves on.
 */
export const HOLD_REACH_BONUS = 1.5, HOLD_CONE_MUL = 1.8, PARTIAL_BONUS = 0.15;
/** Hold tools admit a nearer cell at a wider angle (up to +NEAR_WIDEN of the cone right next to the chest, fading to 0 at the assist reach, never past 85 deg): near the chest the aim direction says little. */
export const NEAR_WIDEN = 0.6;
/** The reach the assist works within: the tool's own reach (reachOf, dig.js: includes the Pitkä kärki perk when `state` is given) plus the hold bonus. */
export const assistReach = (tool, state) => reachOf(tool, state) + (tool.kind === 'hold' ? HOLD_REACH_BONUS : 0);
const coneOf = (tool) => Math.max(1, tuning.aimCone) * (tool.kind === 'hold' ? HOLD_CONE_MUL : 1) * DEG;
const MAXDIST = (tool, state) => assistReach(tool, state) + 0.3;

/** Score of cell (cx,cy) for the aim direction (dx,dy) from the chest, or -1 when it is not a valid assist target. Lower is better. */
function scoreCell(mine, state, tool, px, py, dx, dy, cx, cy, maxDist, coneRad, admitRad = coneRad, maxAlong = Infinity) {
  const i = cy * mine.w + cx, m = mine.mat[i];
  if (!m || mine.prot[i] || !isMineralMat(m)) return -1;
  const vx = cx + 0.5 - px, vy = cy + 0.5 - py, dist = Math.hypot(vx, vy);
  if (dist > maxDist || dist < 0.5) return -1;
  if (vx * dx + vy * dy > maxAlong) return -1;    // never past a solid cell that the aim line hits first (findTarget: direct hit + ASSIST_SLACK)
  const ang = Math.acos(Math.max(-1, Math.min(1, (vx * dx + vy * dy) / dist)));
  const near = tool.kind === 'hold' ? Math.min(85 * DEG, admitRad * (1 + NEAR_WIDEN * Math.max(0, 1 - dist / assistReach(tool, state)))) : admitRad;
  if (ang > near) return -1;                       // admit test (the wider keep cone for a locked cell); the score always uses the plain cone
  const pp = (tool.powerLine && state.player.upgrades[tool.powerLine]) || 0;
  if (!isSeen(mine, cx, cy)) return -1;     // unrevealed blocks never lock (no leak of ore in the dark)
  if (hitStrengthOf(tool, m, (cy - mine.surface[cx]) / 4, pp, mine.genVersion, tipOf(state, tool)) < BOUNCE_LIMIT) return -1;   // a tool that would only bounce off is no good target
  if (!exposed(mine, px, py, cx, cy, dist)) return -1;
  return ang / coneRad + 0.6 * dist / assistReach(tool, state) + (mine.den[i] < 255 ? 0 : PARTIAL_BONUS);   // never negative (-1 = invalid)
}
let hitStrengthOf = () => 1, reachOf = (tool) => tool.reach, tipOf = () => 0;
/** dig.js injects hitStrength (it imports this module, so the reverse import would be circular). */
export function setHitStrength(fn, reach, tip) { hitStrengthOf = fn; if (reach) reachOf = reach; if (tip) tipOf = tip; }

/**
 * Pick the mineral cell to aim at, or null. (dx,dy) = unit aim direction from the chest (px,py); `direct` = what a plain ray found
 * ({kind:'cell',...} | null). `maxDist` caps the distance (the aim distance when smart aim is off); `maxAlong` caps the cell centre's
 * projection on the aim line (findTarget: the direct hit's + ASSIST_SLACK, so the assist never jumps over what lies between player and cursor).
 * Keeps `direct` when it is a mineral; keeps the previous lock (mine.aimLock) while valid unless a clearly better cell appears.
 */
export function assistTarget(mine, state, tool, px, py, dx, dy, direct, maxDist, maxAlong = Infinity) {
  if (!assistOn(state) || !assistTool(tool)) return null;
  if (direct && direct.kind === 'cell' && isMineralMat(mine.mat[direct.y * mine.w + direct.x])) { mine.aimLock = null; return null; }
  const cone = coneOf(tool), md = Math.min(MAXDIST(tool, state), maxDist);
  const lock = mine.aimLock;
  let lockScore = -1;
  if (lock && lock.tool === tool.id) lockScore = scoreCell(mine, state, tool, px, py, dx, dy, lock.x, lock.y, md, cone, cone * KEEP_CONE, maxAlong);
  let best = null, bestScore = Infinity;
  const R = Math.ceil(md), x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(mine.w - 1, Math.floor(px + R));
  const y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(mine.h - 1, Math.floor(py + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const s = scoreCell(mine, state, tool, px, py, dx, dy, x, y, md, cone, cone, maxAlong);
    if (s >= 0 && s < bestScore) { bestScore = s; best = { x, y }; }
  }
  let pick;
  if (lockScore >= 0 && (!best || bestScore + SWITCH_MARGIN >= lockScore)) pick = { x: lock.x, y: lock.y };
  else pick = best;
  if (!pick) { mine.aimLock = null; return null; }
  mine.aimLock = { tool: tool.id, x: pick.x, y: pick.y };
  const vx = pick.x + 0.5 - px, vy = pick.y + 0.5 - py, d = Math.hypot(vx, vy) || 1;
  return { kind: 'cell', x: pick.x, y: pick.y, dx: vx / d, dy: vy / d, assist: true };
}
