// Grappling hook (plan-tools.md T3). Pure model, DOM-free. State lives in mine.player (runtime only, never saved):
//   p.hook     = { cx, cy, ax, ay, len, kind }   anchor cell, anchor point (cells), rope length (cells), what it caught
//   p.hookMiss = { x0, y0, x1, y1, t }           a shot that caught nothing: the rope flicks out for `flick` s
//   p.hookFire = seconds left of the "arm up" pose after a shot
// The rope is a distance constraint from the anchor to the body's chest point (pivot); physics.js applies it after every substep.
import { TOOLS } from '../data/tools.js';
import { tuning } from '../../shared/dev/tuning.js';
import { MAT_INDEX } from '../data/materials.js';
import { isSeen, revealCircle } from './fog.js';
import { B_LADDER, B_PLATFORM, B_ROPE } from './build.js';
import { maxLevelOf } from '../../shop/data/upgrades.js';
import { perkValue } from '../../shop/data/perks.js';

export const HOOK = TOOLS.hook.hook;
/** Fog radius (cells) a catch lights up; Valokoukku (hookLen perk) makes it 6. */
export const CATCH_REVEAL = 2;
const HOOK_MIN_HOLD = 0.25;   // s the hook must have been attached (and taut at some point) before the release boost applies
/** Chest point of the body: the rope's constraint point and the aim origin. */
export const pivotOf = (p) => ({ x: p.x, y: p.y - 5 });
/** Longest rope in cells: 32 (8 m) + 4.8 (1.2 m) per level of Pituus (56 = 14 m at level 5, 80 = 20 m at level 10). */
export function hookMaxLen(state) {
  const lv = Math.max(0, Math.min(maxLevelOf(HOOK.lenLine), (state && state.player && state.player.upgrades && state.player.upgrades[HOOK.lenLine]) || 0));
  return HOOK.baseLen + HOOK.lenPer * lv;
}
/** What a cell offers the hook: 'solid' (any terrain cell, bedrock too), 'structure' (ladder / platform / rope) or null (air). */
export function catchKind(mine, cx, cy) {
  const i = cy * mine.w + cx;
  if (mine.mat[i] === MAT_INDEX.magma) return null;      // molten rock holds nothing
  if (mine.mat[i]) return 'solid';
  const b = mine.build[i];
  return b === B_LADDER || b === B_PLATFORM || b === B_ROPE ? 'structure' : null;
}
/** Does the anchor cell still hold? (dug, blasted or burnt away -> the hook lets go) */
export const anchorHolds = (mine, hk) => hk.cx >= 0 && hk.cx < mine.w && hk.cy >= 0 && hk.cy < mine.h && !!catchKind(mine, hk.cx, hk.cy);

/**
 * Instant ray from (ox, oy) along (dx, dy) over cells, up to maxLen: first solid cell or structure. Stops at the world's sides and at maxLen;
 * air is never caught and the ray never passes a solid cell. Returns { cx, cy, t, x, y, kind } or { miss: true, t } (t = distance the ray reached).
 */
export function raycast(mine, ox, oy, dx, dy, maxLen) {
  const n = Math.hypot(dx, dy);
  if (n < 1e-9) return { miss: true, t: 0 };
  dx /= n; dy /= n;
  let cx = Math.floor(ox), cy = Math.floor(oy);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const tdx = dx === 0 ? Infinity : Math.abs(1 / dx), tdy = dy === 0 ? Infinity : Math.abs(1 / dy);
  let tmx = dx === 0 ? Infinity : (dx > 0 ? cx + 1 - ox : ox - cx) * tdx, tmy = dy === 0 ? Infinity : (dy > 0 ? cy + 1 - oy : oy - cy) * tdy;
  let t = 0;
  for (let i = 0; i < 4096; i++) {
    let tn;
    if (tmx < tmy) { tn = tmx; if (tn > maxLen) break; t = tn; cx += sx; tmx += tdx; } else { tn = tmy; if (tn > maxLen) break; t = tn; cy += sy; tmy += tdy; }
    if (cx < 0 || cx >= mine.w || cy >= mine.h) return { miss: true, t };      // world side / floor: nothing to catch, nothing past it
    if (cy < 0) continue;                                                       // open sky above the surface
    if (mine.mat[cy * mine.w + cx] === MAT_INDEX.magma) return { miss: true, t };   // the rope stops at magma
    const kind = catchKind(mine, cx, cy);
    if (kind) return { cx, cy, t, x: ox + dx * t, y: oy + dy * t, kind };
  }
  return { miss: true, t: Math.min(maxLen, t || maxLen) };
}

/**
 * Let the hook go. The body keeps the swing's velocity exactly (Tarzan: the arc carries on in the air). `boost` (Space / release button, not when the
 * anchor vanished): a small upward kick on top, at least a jump of HOOK.boost x the jump speed, at most HOOK.vyCap x the jump speed upwards.
 */
export function detachHook(mine, boost = false) {
  const p = mine.player;
  if (!p.hook) return false;
  const held = p.hook.taut && (p.hook.age || 0) >= HOOK_MIN_HOLD;   // a rope that never held the body (fire + Space spam) gives no kick
  p.hook = null;
  if (boost && held) { p.vy = Math.max(-tuning.jumpVel * HOOK.vyCap, Math.min(p.vy - tuning.releaseKick, -tuning.jumpVel * HOOK.boost)); p.onGround = false; p.jumping = false; p.coyote = 0; p.jumpBuf = 0; }
  return true;
}

/**
 * The ray for an aim angle. With `assist` (a thumb on a touch stick is not precise): when the exact angle catches nothing the shot fans out, a step at a time
 * (HOOK.assist rad, up to HOOK.assistMax), and takes the closest angle that does; of two equally close angles the higher anchor wins (climbing).
 * Returns { r, a }: the ray result and the angle used (the exact miss when nothing catches).
 */
export function aimRay(mine, o, base, max, assist) {
  const cast = (a) => {                                   // a catch more than a cell below the chest and within nearDown cells is the floor / dig face next to you: no tether
    const r = raycast(mine, o.x, o.y, Math.cos(a), Math.sin(a), max);
    return !r.miss && r.y > o.y + 1 && r.t < HOOK.nearDown ? { miss: true, t: r.t } : r;
  };
  const exact = cast(base);
  if (!assist || !exact.miss) return { r: exact, a: base };
  for (let k = 1; k * HOOK.assist <= HOOK.assistMax + 1e-9; k++) {
    let best = null;
    for (const sgn of [1, -1]) {
      const a = base + sgn * k * HOOK.assist, r = cast(a);
      if (!r.miss && (!best || r.y < best.r.y)) best = { r, a };
    }
    if (best) return best;
  }
  return { r: exact, a: base };
}
/**
 * Fire along `aim` (world cells). Already hooked: the shot re-aims (a hit re-attaches; a miss keeps the current anchor, only the jump key / release button lets go). Returns 'hit' | 'miss' | 'cooldown'.
 */
export function fireHook(mine, state, aim, assist = false) {
  const p = mine.player, o = pivotOf(p), max = hookMaxLen(state);
  if (p.hookCd > 0) return 'cooldown';                    // fire rate: TOOLS.hook.rate
  p.hookCd = TOOLS.hook.rate;
  const { r, a } = aimRay(mine, o, Math.atan2(aim.y - o.y, aim.x - o.x), max, assist);
  p.hookFire = 0.3;
  if (r.miss) {
    const len = r.t > 0.5 ? r.t : max;
    p.hookMiss = { x0: o.x, y0: o.y, x1: o.x + Math.cos(a) * len, y1: o.y + Math.sin(a) * len, t: HOOK.flick };
    return 'miss';
  }
  p.hook = { cx: r.cx, cy: r.cy, ax: r.x, ay: r.y, len: Math.max(HOOK.minLen, Math.min(max, r.t)), kind: r.kind };
  p.hookMiss = null; p.climbing = false;
  if (mine.fog) { revealCircle(mine, r.x, r.y, perkValue(state, 'hookLen') || CATCH_REVEAL); mine.fog.pend = true; }   // the catch lights its surroundings (no sonar from the aim ghost, see previewHook)
  return 'hit';
}
/** Where a shot along `aim` would land, for the aim ghost: { x, y, ok } ( ok = something to catch ). Same rays as fireHook. */
export function previewHook(mine, state, aim, assist = false) {
  const o = pivotOf(mine.player), max = hookMaxLen(state), { r, a } = aimRay(mine, o, Math.atan2(aim.y - o.y, aim.x - o.x), max, assist);
  const x = r.miss ? o.x + Math.cos(a) * r.t : r.x, y = r.miss ? o.y + Math.sin(a) * r.t : r.y;
  if (!isSeen(mine, x, y)) return { x, y, ok: null };       // fog of reveal: the ghost tells nothing about unseen ground (neutral ring)
  return { x, y, ok: !r.miss };
}
/** Count down the cosmetic timers (call once per sim step). */
export function tickHookFx(p, dt) {
  if (p.hookCd > 0) p.hookCd = Math.max(0, p.hookCd - dt);
  if (p.hookFire > 0) p.hookFire = Math.max(0, p.hookFire - dt);
  if (p.hookMiss) { p.hookMiss.t -= dt; if (p.hookMiss.t <= 0) p.hookMiss = null; }
}
