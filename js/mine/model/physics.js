// Player physics. Player = AABB 3 wide x 8 tall cells; p.x = horizontal centre, p.y = feet (bottom edge), in cells.
// Cell (cx,cy) covers [cx,cx+1) x [cy,cy+1). y grows downward.
import { tuning } from '../../shared/dev/tuning.js';
import { hasRelic } from './backpack.js';
import { MATERIALS } from '../data/materials.js';
import { touch } from './sand.js';
import { HOOK, pivotOf, hookMaxLen, anchorHolds, detachHook } from './hook.js';
import { cabinLand, cabinHolds } from './elevator.js';
import { TOOLS } from '../data/tools.js';
import { sweep } from './throw.js';

export const PW = 3, PH = 8, EPS = 1e-4;

/** Solid for movement: terrain cells and world sides/bottom. Platforms handled separately (one-way). */
export function solid(mine, cx, cy) {
  if (cx < 0 || cx >= mine.w || cy >= mine.h) return true;
  if (cy < 0) return false;
  return mine.mat[cy * mine.w + cx] !== 0;
}
function platform(mine, cx, cy) { return cy >= 0 && cy < mine.h && cx >= 0 && cx < mine.w && mine.build[cy * mine.w + cx] === 2 && !mine.mat[cy * mine.w + cx]; }

/** Does the body box at (x,y) overlap solid terrain? */
export function blocked(mine, x, y) {
  const x0 = Math.floor(x - PW / 2 + EPS), x1 = Math.floor(x + PW / 2 - EPS);
  const y0 = Math.floor(y - PH + EPS), y1 = Math.ceil(y - EPS) - 1;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) if (solid(mine, cx, cy)) return true;
  return false;
}
/** Is there a platform cell the feet at y would land on (feet within the cell's top edge)? */
function platformBelow(mine, x, oldY, newY) {
  const x0 = Math.floor(x - PW / 2 + EPS), x1 = Math.floor(x + PW / 2 - EPS);
  const row = Math.ceil(newY - EPS) - 1;            // bottom body row at the new position
  if (row < Math.floor(oldY - EPS) || oldY > row + EPS) return -1;
  for (let cx = x0; cx <= x1; cx++) if (platform(mine, cx, row)) return row;
  return -1;
}
/** Overlaps a ladder/rope cell in the centre column? */
export function onClimbable(mine, x, y) {
  const cx = Math.floor(x), y0 = Math.floor(y - PH + EPS), y1 = Math.ceil(y - EPS) - 1;
  if (cx < 0 || cx >= mine.w) return false;
  for (let cy = Math.max(0, y0); cy <= Math.min(mine.h - 1, y1); cy++) {
    const b = mine.build[cy * mine.w + cx]; if (b === 1 || b === 3 || b === 5) return true;   // ladder, rope, elevator rails
  }
  return false;
}
function standingOn(mine, x, y, ignorePlat) {
  const x0 = Math.floor(x - PW / 2 + EPS), x1 = Math.floor(x + PW / 2 - EPS), row = Math.floor(y + EPS);
  for (let cx = x0; cx <= x1; cx++) {
    if (solid(mine, cx, row)) return true;
    if (!ignorePlat && Math.abs(y - row) < 2 * EPS && platform(mine, cx, row)) return true;
  }
  return cabinHolds(mine, x, y);              // the elevator floor holds a climber too (never passed on the way down)
}

/** Height in cells (1..max) of the ledge in front, or 0 if there is no free spot within max cells up. */
function ledgeHeight(mine, p, nx, max) {
  for (let k = 1; k <= max; k++) if (!blocked(mine, nx, p.y - k) && !blocked(mine, p.x, p.y - k)) return k;
  return 0;
}

// per-player runtime state (never saved): p.bumps = collisions (and rope jerks) since the counter was last cleared: a swing that touched rock is not
// energy-corrected; p.jerkMin = outward speed below this (two frames of gravity) is the swing's own curvature, not the rope catching a falling body

function moveX(mine, p, dx) {
  if (!dx) return;
  const nx = p.x + dx;
  if (!blocked(mine, nx, p.y)) { p.x = nx; return; }
  if (p.onGround || p.climbing) {
    const maxStep = p.touchPlay ? tuning.stepUp : 1;   // keyboard: only 1-cell steps are automatic, the player jumps the rest
    for (let k = 1; k <= maxStep; k++) if (!blocked(mine, nx, p.y - k) && !blocked(mine, p.x, p.y - k)) { p.x = nx; p.y -= k; return; }
    // auto-jump: a ledge that a jump clears (Terraria-style, makes touch running forgiving)
    if (p.onGround && tuning.autoJump && p.touchPlay && ledgeHeight(mine, p, nx, 8) > 0) p.autoJump = true;
  }
  // slide up to the wall in sub-steps
  const dir = dx > 0 ? 1 : -1;
  for (let s = 0; s < 8; s++) { const t = p.x + dir * 0.125; if (blocked(mine, t, p.y)) break; p.x = t; }
  p.vx = 0; p.bumps = (p.bumps || 0) + 1;
}

function moveY(mine, p, dy, dropping) {
  let left = dy;
  while (Math.abs(left) > 1e-6) {
    const step = Math.max(-0.5, Math.min(0.5, left)); left -= step;
    const ny = p.y + step;
    if (blocked(mine, p.x, ny)) {
      if (step > 0) { p.y = Math.max(p.y, Math.ceil(ny - EPS) - 1); p.onGround = true; } // land on top of the cell row
      p.vy = 0; p.bumps = (p.bumps || 0) + 1; return;
    }
    if (step > 0) {                                   // the cabin floor: a moving one-way platform (the elevator carries the body before this runs, so landing is exact)
      const fy = cabinLand(mine, p.x, p.y, ny);
      if (fy !== null) { p.y = fy; p.vy = 0; p.onGround = true; return; }
    }
    if (step > 0 && !dropping) {
      const row = platformBelow(mine, p.x, p.y, ny);
      if (row >= 0) { p.y = row; p.vy = 0; p.onGround = true; return; }
    }
    p.y = ny;
  }
}

/**
 * Advance one player's body `p` (default mine.player) by dt seconds. input: { moveX, moveY (negative = up), jump, crouch }.
 * Climbing: up/jump climbs, down/crouch descends on ladder/rope cells. Crouch on a platform drops through it.
 */
export function updatePlayer(mine, state, input, dt, p = mine.player) {
  p.touchPlay = !!input.touch;
  dt = Math.min(dt, 1 / 30);
  const stunned = p.stun > 0;               // knocked out by a blast: no input at all until it wears off, the body just slides
  if (stunned) { p.stun = Math.max(0, p.stun - dt); input = { ...input, moveX: 0, moveY: 0, jump: false, jumpKey: false, hookRelease: false, crouch: false, jumpHeld: false }; }
  const up = input.moveY < -0.3 || input.jump, down = input.moveY > 0.3 || input.crouch;
  const mx = Math.max(-1, Math.min(1, input.moveX || 0));
  const near = onClimbable(mine, p.x, p.y);

  // hook: let go when the anchor is gone (no kick) or on the jump key / release button (small upward kick). W / up are reel keys while hooked: only `jumpKey` (Space) lets go.
  let letGo = false;                                // the hook was released by the jump key this frame: that press must not also buffer a jump
  if (p.hook && !anchorHolds(mine, p.hook)) p.hook = null;
  else if (p.hook && (input.jumpKey || input.hookRelease)) { detachHook(mine, true, p); letGo = true; }
  const hooked = !!p.hook;
  if (hooked) {                                     // reel: up / W shortens, down / S lengthens (up to the rope's longest)
    const h = p.hook;
    if (input.moveY < -0.3) { const L0 = h.len; h.len = Math.max(HOOK.minLen, h.len - HOOK.reel * dt); spinUp(p, L0, h.len); }
    else if (input.moveY > 0.3) h.len = Math.min(hookMaxLen(state), h.len + HOOK.reel * dt);
  }

  // unstick (rare now that sand treats the body as an obstacle): a small nudge up, never a long pop-up through the ground.
  // Still stuck: clear the loose sand inside the body instead of teleporting the player.
  if (blocked(mine, p.x, p.y)) {
    let freed = false;
    for (let k = 1; k <= 2 && !freed; k++) if (!blocked(mine, p.x, p.y - k)) { p.y -= k; freed = true; }
    if (!freed) clearBody(mine, p);
    if (blocked(mine, p.x, p.y)) for (let k = 0; k < 16 && blocked(mine, p.x, p.y); k++) p.y -= 1;   // last resort (solid, not sand)
  }

  if (near && (up || down) && !hooked) p.climbing = true;
  if (!near || hooked) p.climbing = false;

  if (mx) p.facing = mx > 0 ? 1 : -1;
  if (p.dropT > 0) p.dropT -= dt;

  if (p.climbing) {
    const speed = tuning.climbSpeed * (hasRelic(state, 'climber') ? 1.2 : 1) * (p.moveMul || 1);   // overheated: slower
    p.vy = up && !down ? -speed : down && !up ? speed : 0;
    p.vx = mx * tuning.runSpeed * 0.5 * (p.moveMul || 1);
    p.onGround = false;
    moveX(mine, p, p.vx * dt);
    if (p.vy < 0 && !onClimbable(mine, p.x, p.y + p.vy * dt)) p.vy = 0;   // hang at the top end of the ladder
    moveY(mine, p, p.vy * dt, true);
    if (p.vy > 0 && standingOn(mine, p.x, p.y, true)) { p.climbing = false; p.onGround = true; }
    return;
  }

  // ground / air: acceleration towards the target speed, coyote time, jump buffer, variable jump height, auto-jump
  const wasGround = p.onGround;
  if (wasGround && down && !up && platformStanding(mine, p)) p.dropT = 0.25;
  // mud: slow walking, a lower jump, and the slowness lingers for MUD_LINGER s in the air (jumping off the mud does not speed you up)
  const onM = wasGround && onMud(mine, p);
  if (onM) p.mudT = MUD_LINGER; else p.mudT = Math.max(0, (p.mudT || 0) - dt);
  const target = mx * tuning.runSpeed * (onM || p.mudT > 0 && !wasGround ? MUD_SPEED : 1) * (p.moveMul || 1);
  const slow = stunned ? 0.4 : 1;
  if (hooked && !wasGround) swingForces(p, mx, dt);                  // swinging: A / D pump the pendulum along its path, the air drags
  else if (wasGround) groundControl(p, mx, target, dt, slow);
  else airControl(p, mx, target, dt, slow);
  if (wasGround) p.coyote = tuning.coyote; else p.coyote = Math.max(0, (p.coyote || 0) - dt);
  if (input.jump && !hooked && !letGo) p.jumpBuf = tuning.jumpBuffer; else p.jumpBuf = Math.max(0, (p.jumpBuf || 0) - dt);
  const manual = p.jumpBuf > 0 && !hooked, auto = p.autoJump && mx !== 0 && !hooked;
  p.autoJump = false;
  if ((manual || auto) && (wasGround || p.coyote > 0) && p.vy >= -1) {
    p.vy = -tuning.jumpVel * (onM || (!wasGround && p.mudT > 0) ? MUD_JUMP : 1); p.jumpBuf = 0; p.coyote = 0; p.jumping = manual && !auto;   // only a pure manual jump can be cut short (auto-jump must clear the ledge)
  }
  if (p.jumping && p.vy < 0 && input.jumpHeld === false && !hooked) { p.vy *= tuning.jumpCut; p.jumping = false; }   // released early: lower jump
  if (p.vy >= 0) p.jumping = false;
  // gravity: a taut rope is a true pendulum (plain gravity both ways, so a swing neither gains nor loses height by itself); free flight falls faster than it rises
  const pend = hooked && !wasGround && ropeTaut(p), eRef = pend ? 0.5 * (p.vx * p.vx + p.vy * p.vy) - tuning.gravity * p.y : 0;   // swing energy (y grows down)
  p.vy = Math.min(tuning.maxFall, p.vy + tuning.gravity * (p.vy > 0 && !pend ? tuning.fallMul : 1) * dt);
  if (hooked) {
    clampSwing(p); p.bumps = 0; hookMove(mine, state, p, dt);
    if (p.hook) { p.hook.age = (p.hook.age || 0) + dt; if (ropeTaut(p)) p.hook.taut = true; }   // the release boost needs a rope that held the body
    // a clean swing step (taut before and after, no rock touched, no jerk): give the speed exactly the energy it had, so the step rate and the rope
    // constraint neither pump nor bleed the pendulum. Pump and drag were applied before eRef was taken.
    if (pend && p.hook && !p.bumps && !p.onGround && Math.abs(input.moveY) <= 0.3 && ropeTaut(p)) {   // not while reeling: the winch does work (spinUp)
      const v = Math.hypot(p.vx, p.vy), want = Math.sqrt(Math.max(0, 2 * (eRef + tuning.gravity * p.y)));
      if (v > 1e-6) { const k = Math.max(0.8, Math.min(1.25, want / v)); p.vx *= k; p.vy *= k; }   // bounded: near the top v -> 0 and want / v would blow up or freeze
      clampSwing(p);
    }
  }
  else {
    // sub-steps of at most half a cell (a flung body is fast: never tunnel through a 1-cell wall); x before y and before clearing onGround, so step-up
    // and auto-jump know we stand on ground. A wall kills only vx, a floor / ceiling only vy: the body slides along.
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) * dt / 0.5)), sdt = dt / n;
    for (let s = 0; s < n; s++) {
      moveX(mine, p, p.vx * sdt);
      if (s === 0) p.onGround = false;
      moveY(mine, p, p.vy * sdt, p.dropT > 0);
    }
  }
  if (!p.onGround && p.vy >= 0 && standingOn(mine, p.x, p.y, p.dropT > 0) && p.vy < tuning.gravity * dt * 1.5) { p.onGround = true; }
  if (p.onGround && p.vy > 0) p.vy = 0;
  const lo = PW / 2 + 2, hi = mine.w - PW / 2 - 2;
  if (p.x <= lo && p.vx < 0 || p.x >= hi && p.vx > 0) p.vx = 0;                   // the world's side is a wall too
  p.x = Math.max(lo, Math.min(hi, p.x));
}

/**
 * On the ground: acceleration towards the target speed. A body faster than the run speed (landing from a swing) skids: ground friction brakes it slowly
 * (skidFriction) while the input is idle or the same way; pressing the other way brakes with the full ground acceleration.
 */
function groundControl(p, mx, target, dt, slow) {
  const sp = Math.abs(p.vx), dir = Math.sign(p.vx);
  if (sp > tuning.runSpeed && (!mx || Math.sign(mx) === dir)) { p.vx = dir * Math.max(tuning.runSpeed, sp - tuning.skidFriction * dt * slow); return; }
  const acc = tuning.accelGround * dt * slow;
  p.vx = p.vx < target ? Math.min(target, p.vx + acc) : Math.max(target, p.vx - acc);
}
/**
 * In the air the body keeps its momentum. Input only steers with airAccel towards the target speed: it can add speed up to the run speed in its direction,
 * it never takes away speed above that (a flung body keeps flying), and pressing the other way slows the body gradually. With no input a body at or below
 * the run speed brakes gently (airBrake). Then a light air drag.
 */
function airControl(p, mx, target, dt, slow) {
  if (mx) {
    const s = mx > 0 ? 1 : -1, v = p.vx * s, T = Math.abs(target);
    if (v < T) p.vx = s * Math.min(T, v + tuning.airAccel * dt * slow);
  } else if (Math.abs(p.vx) <= tuning.runSpeed) p.vx = Math.sign(p.vx) * Math.max(0, Math.abs(p.vx) - tuning.airBrake * dt);   // no input: a gentle brake (above the run speed: momentum, drag only)
  p.vx *= Math.exp(-tuning.airDrag * dt);
}
/** Is the rope taut (the body on its circle)? A slack rope is free flight. */
function ropeTaut(p) {
  const o = pivotOf(p);
  return Math.hypot(o.x - p.hook.ax, o.y - p.hook.ay) >= p.hook.len - 0.3;
}
/** Reeling in on a taut rope keeps (most of) the angular momentum: the speed across the rope grows as len shrinks (bounded by clampSwing). */
function spinUp(p, L0, L1) {
  if (L1 >= L0 || !ropeTaut({ ...p, hook: { ...p.hook, len: L0 } })) return;
  const o = pivotOf(p), rx = o.x - p.hook.ax, ry = o.y - p.hook.ay, d = Math.hypot(rx, ry);
  if (d < 1e-6) return;
  const tx = -ry / d, ty = rx / d, vt = p.vx * tx + p.vy * ty, k = Math.min(1.1, L0 / Math.max(L1, 1e-6)) - 1;
  p.vx += vt * k * tx; p.vy += vt * k * ty;
}

/** A / D while swinging: the push is the horizontal input projected on the rope's tangent (so it only adds speed along the path), then air drag. */
function swingForces(p, mx, dt) {
  const o = pivotOf(p), rx = o.x - p.hook.ax, ry = o.y - p.hook.ay, d = Math.hypot(rx, ry);
  if (!ropeTaut(p)) { airControl(p, mx, mx * tuning.runSpeed, dt, 1); return; }   // a slack rope is free flight: the air rules
  if (d > 1e-6 && mx) { const tx = -ry / d, ty = rx / d, a = mx * tx * tuning.hookPump * dt; p.vx += a * tx; p.vy += a * ty; }
  const k = Math.exp(-tuning.hookDrag * dt); p.vx *= k; p.vy *= k;
}
/**
 * Energy cap while hooked: the swing may carry the body at most HOOK.over x len above the anchor (v^2 <= 2 g (depth below the anchor + over x len), with a
 * floor of 2 g len / 4 so a body above its anchor is never frozen), never faster than hookMaxSpeed. So pumping cannot loop the rope or climb for ever,
 * and a release flies at most about that high plus the kick.
 */
function clampSwing(p) {
  const h = p.hook, depth = pivotOf(p).y - h.ay;
  const e = 2 * tuning.gravity * Math.max(depth + HOOK.over * h.len, 0.25 * h.len);
  const vmax = Math.min(Math.sqrt(e), tuning.hookMaxSpeed), v = Math.hypot(p.vx, p.vy);
  if (v > vmax) { p.vx *= vmax / v; p.vy *= vmax / v; }
}

/**
 * Hooked movement: the step is cut into sub-steps of at most half a cell (a swing is fast, a reel pulls through thin walls), and after each one the rope
 * pulls the body back onto the circle round the anchor: the outward part of the velocity is removed (a natural pendulum), the pull itself goes through the
 * normal collision moves, so the body never clips into rock. When rock blocks the pull the rope gives (len = distance, never above the longest rope).
 */
function hookMove(mine, state, p, dt) {
  const n = Math.max(1, Math.ceil((Math.hypot(p.vx, p.vy) + HOOK.reel) * dt / 0.5)), sdt = dt / n, max = hookMaxLen(state);
  p.jerkMin = 2 * tuning.gravity * dt;
  p.onGround = false;
  for (let s = 0; s < n && p.hook; s++) {
    moveX(mine, p, p.vx * sdt);
    moveY(mine, p, p.vy * sdt, p.dropT > 0);
    constrainHook(mine, p, max);
  }
  if (!p.onGround && p.vy >= 0 && standingOn(mine, p.x, p.y, p.dropT > 0) && p.vy < tuning.gravity * dt * 1.5) p.onGround = true;
}
function constrainHook(mine, p, max) {
  const h = p.hook;
  for (let it = 0; it < 8; it++) {
    const o = pivotOf(p), rx = o.x - h.ax, ry = o.y - h.ay, d = Math.hypot(rx, ry);
    if (d <= h.len + 1e-6) return;
    const ux = rx / d, uy = ry / d, vr = p.vx * ux + p.vy * uy;
    if (vr > 0) { if (vr > 0.25 * Math.hypot(p.vx, p.vy) && vr > p.jerkMin) p.bumps = (p.bumps || 0) + 1; p.vx -= vr * ux; p.vy -= vr * uy; }   // no outward speed on a taut rope (a big outward part: a jerk)
    const over = Math.min(d - h.len, 0.5), x0 = p.x, y0 = p.y;
    moveX(mine, p, -ux * over); moveY(mine, p, -uy * over, p.dropT > 0);
    if (p.x === x0 && p.y === y0) break;                              // blocked by rock
  }
  const o = pivotOf(p), d = Math.hypot(o.x - h.ax, o.y - h.ay);
  if (d > h.len) { if (d > max) p.hook = null; else h.len = d; }    // rock in the way: the rope gives instead of the body clipping
}

/**
 * Dynamite blast impulse (B3): no damage, no stun. ADDS to the current velocity, away from the blast centre (c), scaled by distance (full inside `near`, zero at rk x r)
 * and by confinement H (0.42 open .. 0.95 drill hole), cut to `los` when rock is in the line after the crush. An upward bias makes blasts lift; a grounded body always leaves the floor.
 * The hook stays attached (the rope and clampSwing handle the rest); a ladder / the cabin is let go. |v| is capped at tuning.blastVCap. Returns the impulse J (0 = out of range).
 */
export function blastImpulse(mine, cx, cy, r, H, p = mine.player) {
  const I = TOOLS.dynamite.blast.impulse;
  const ex = p.x, ey = p.y - 4, dx = ex - cx, dy = ey - cy, d = Math.hypot(dx, dy), Rk = I.rk * r;
  if (d > Rk) return 0;
  const f = d <= I.near ? 1 : Math.max(0, 1 - (d - I.near) / (Rk - I.near));
  const los = sweep(mine, cx, cy, ex, ey) ? I.los : 1;
  const J = tuning.blastJ * f * (I.cMin + I.cH * H) * los;
  if (!(J > 0)) return 0;
  const ux = d > 0.5 ? dx / d : 0, uy = d > 0.5 ? dy / d : -1;
  let jy = uy * J - I.bias * J;
  if (p.onGround && jy > -I.lift * J) jy = -I.lift * J;
  p.vx = (p.vx || 0) + ux * J; p.vy = (p.vy || 0) + jy;
  const v = Math.hypot(p.vx, p.vy);
  if (v > tuning.blastVCap) { p.vx *= tuning.blastVCap / v; p.vy *= tuning.blastVCap / v; }
  p.onGround = false; p.climbing = false; p.jumping = false; p.coyote = 0; p.jumpBuf = 0;
  return J;
}

/**
 * Magma knockback (the dynamite no longer uses this): a player within `range` cells of the blast centre is thrown away from it (`speed` cells/s at the centre, falling to 40 % at the edge,
 * plus a small hop) and stunned for `stun` s. No damage. Returns true when it hit.
 */
export function knockPlayer(mine, cx, cy, range, speed, stun, p = mine.player) {
  const dx = p.x - cx, dy = p.y - 4 - cy, d = Math.hypot(dx, dy);
  if (d > range) return false;
  const k = speed * (1 - 0.6 * d / range), ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : -1;
  p.vx = ux * k; p.vy = Math.max(-tuning.maxFall, Math.min(tuning.maxFall, uy * k * 0.8 - 12));
  p.onGround = false; p.climbing = false; p.jumping = false; p.coyote = 0; p.jumpBuf = 0; p.stun = stun; p.hook = null;
  return true;
}

export const MUD_SPEED = 0.7;     // walking speed on mud (bog surface)
export const MUD_JUMP = 0.85;     // jump velocity multiplier on mud
export const MUD_LINGER = 0.3;    // seconds the mud keeps its grip after the feet left it
const MUD = MATERIALS.findIndex(m => m.id === 'mud');
/** Is the player standing on a mud cell (any cell under the feet)? */
export function onMud(mine, p) {
  const x0 = Math.floor(p.x - PW / 2 + EPS), x1 = Math.floor(p.x + PW / 2 - EPS), row = Math.floor(p.y + EPS);
  if (row < 0 || row >= mine.h) return false;
  for (let cx = x0; cx <= x1; cx++) if (cx >= 0 && cx < mine.w && mine.mat[row * mine.w + cx] === MUD) return true;
  return false;
}

function clearBody(mine, p) {
  const x0 = Math.floor(p.x - PW / 2 + EPS), x1 = Math.floor(p.x + PW / 2 - EPS), y0 = Math.floor(p.y - PH + EPS), y1 = Math.floor(p.y - EPS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * mine.w + x;
    if (x >= 0 && y >= 0 && x < mine.w && y < mine.h && mine.mat[i] && MATERIALS[mine.mat[i]] && MATERIALS[mine.mat[i]].granular) { mine.mat[i] = 0; mine.den[i] = 0; }
  }
  if (mine.dirtyChunk) touch(mine, x0, y0, x1, y1);
}

function platformStanding(mine, p) {
  const x0 = Math.floor(p.x - PW / 2 + EPS), x1 = Math.floor(p.x + PW / 2 - EPS), row = Math.floor(p.y + EPS);
  for (let cx = x0; cx <= x1; cx++) { if (solid(mine, cx, row)) return false; }
  for (let cx = x0; cx <= x1; cx++) if (platform(mine, cx, row)) return true;
  return false;
}
