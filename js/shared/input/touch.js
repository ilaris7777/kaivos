// Touch sources: floating left stick (move/jump/crouch) and floating right stick (aim + use).
// Listens on the canvas only, so DOM buttons above it never start a stick.
export const STICK_RADIUS = 56;      // CSS px of full deflection
export const AIM_DISTANCE = 60;      // aim point = player screen pos + direction * 60 px
export const DEAD = 0.2;
export const JUMP_AT = 0.6;
export const USE_AT = 0.3;
export const AIM_AT = 0.12;          // from here the stick aims (preview shown); from USE_AT it also digs

// Pure stick maths. Returns { x, y, mag } with x,y in -1..1 (length clamped to 1).
export function stickVector(ox, oy, px, py, radius = STICK_RADIUS) {
  let dx = (px - ox) / radius, dy = (py - oy) / radius;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  return { x: dx, y: dy, mag: Math.min(len, 1) };
}

// Left stick -> { moveX, moveY, jumpEdge, crouch } given the previous "up past threshold" state.
// Horizontal response: past the dead zone it ramps to full speed by FULL_AT, so a short thumb push already runs.
export const FULL_AT = 0.55;
export function leftStick(v, wasUp) {
  const ax = Math.abs(v.x);
  const moveX = ax < DEAD ? 0 : Math.sign(v.x) * Math.min(1, (ax - DEAD) / (FULL_AT - DEAD) * 0.7 + 0.3);
  const moveY = Math.abs(v.y) < DEAD ? 0 : v.y;
  const up = v.y < -JUMP_AT;
  return { moveX, moveY, up, jumpEdge: up && !wasUp, crouch: v.y > JUMP_AT };
}

// Right stick -> { use, aim } where aim is a screen point relative to the player.
export function rightStick(v, player) {
  if (v.mag < AIM_AT) return { use: false, aim: null };
  const n = Math.hypot(v.x, v.y) || 1;
  return { use: v.mag >= USE_AT, aim: { x: player.x + (v.x / n) * AIM_DISTANCE, y: player.y + (v.y / n) * AIM_DISTANCE } };
}

export function attachTouch(canvas, core, getPlayer) {
  const layer = document.createElement('div');
  layer.className = 'stick-layer';
  const mk = () => {
    const ring = document.createElement('div'); ring.className = 'stick-ring';
    const knob = document.createElement('div'); knob.className = 'stick-knob';
    ring.append(knob); layer.append(ring); return { ring, knob };
  };
  const vis = { left: mk(), right: mk() };
  canvas.parentNode.append(layer);
  const sticks = new Map();        // pointerId -> { side, ox, oy }
  let wasUp = false;

  const show = (side, ox, oy, v) => {
    const s = vis[side]; s.ring.classList.add('on');
    s.ring.style.transform = `translate(${ox - STICK_RADIUS}px, ${oy - STICK_RADIUS}px)`;
    s.knob.style.transform = `translate(${(v ? v.x : 0) * STICK_RADIUS}px, ${(v ? v.y : 0) * STICK_RADIUS}px)`;
  };
  const hide = (side) => { const s = vis[side]; s.ring.classList.remove('on'); s.ring.style.transform = ''; s.knob.style.transform = ''; };

  const apply = (st, e) => {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const v = stickVector(st.ox, st.oy, px, py);
    show(st.side, st.ox, st.oy, v);
    if (st.side === 'left') {
      const l = leftStick(v, wasUp);
      wasUp = l.up;
      core.touchMove(l.moveX, l.moveY);
      core.touchCrouch(l.crouch);
      if (l.jumpEdge) core.touchJump(false);       // stick up = W: reels when hooked, never lets go
    } else {
      const rs = rightStick(v, getPlayer());
      if (rs.use) st.used = true;
      if (rs.aim) st.aim = rs.aim;                 // remember the last aim: a gentle push then release still places along it
      core.touchUse(rs.use, rs.aim);
    }
  };
  const release = (st) => {
    hide(st.side);
    if (st.side === 'left') { wasUp = false; core.touchMove(0, 0); core.touchCrouch(false); }
    else core.touchUse(false, null);
  };

  const down = (e) => {
    if (e.pointerType === 'mouse') return;
    if (core.getMode() !== 'play') return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const side = x < r.width / 2 ? 'left' : 'right';
    // a new touch on a side always wins: if the old one's release was lost (iOS can drop pointerup/cancel),
    // the side would otherwise stay dead and its ring stuck on screen
    for (const [id, s] of sticks) if (s.side === side) { sticks.delete(id); release(s); }
    const st = { side, ox: x, oy: y, cx: e.clientX, cy: e.clientY, t0: performance.now(), used: false };
    sticks.set(e.pointerId, st);
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    apply(st, e);
    e.preventDefault();
  };
  const move = (e) => {
    if (core.getMode() !== 'play') return;
    let st = sticks.get(e.pointerId);
    if (!st && e.pointerType !== 'mouse' && e.buttons) {
      // a finger still down whose stick was dropped (false release): adopt it if its side is free
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const side = x < r.width / 2 ? 'left' : 'right';
      if ([...sticks.values()].some((s) => s.side === side)) return;
      st = { side, ox: x, oy: y, cx: e.clientX, cy: e.clientY };
      sticks.set(e.pointerId, st);
    }
    if (st) { st.cx = e.clientX; st.cy = e.clientY; apply(st, e); e.preventDefault(); }
  };
  const TAP_MS = 350;
  const up = (e) => {
    const st = sticks.get(e.pointerId);
    if (st) {
      sticks.delete(e.pointerId); release(st);
      if (e.type === 'pointerup' && st.side === 'right' && !st.used && performance.now() - st.t0 < TAP_MS) core.touchTap(st.aim);   // tap without pushing the stick out
    }
  };
  const releaseAll = () => { for (const s of sticks.values()) release(s); sticks.clear(); wasUp = false; };
  // Backstop for lost pointer releases: native touch events say which fingers are really still down.
  const touchCheck = (e) => {
    if (!sticks.size) return;
    const fingers = Array.from(e.touches || []);
    for (const [id, s] of sticks) {
      if (!fingers.some((t) => Math.hypot(t.clientX - s.cx, t.clientY - s.cy) < 150)) { sticks.delete(id); release(s); }
    }
  };
  const onHidden = () => { if (document.hidden) releaseAll(); };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);
  window.addEventListener('touchstart', touchCheck, true);     // a new touch also clears phantom sticks
  window.addEventListener('touchend', touchCheck, true);
  window.addEventListener('touchcancel', touchCheck, true);
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onHidden);
  // when main switches to ui mode, core.releaseAll() zeroes values; also hide rings
  const poll = setInterval(() => { if (core.getMode() !== 'play' && sticks.size) releaseAll(); }, 200);
  return {
    detach() {
      clearInterval(poll); layer.remove();
      canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('lostpointercapture', up);
      releaseAll(); window.removeEventListener('touchstart', touchCheck, true);
      window.removeEventListener('touchend', touchCheck, true); window.removeEventListener('touchcancel', touchCheck, true);
      window.removeEventListener('blur', releaseAll); document.removeEventListener('visibilitychange', onHidden);
    },
  };
}
