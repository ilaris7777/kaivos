// Mouse wheel on the hotbar (pure helpers + the DOM hookup). Wheel down = next slot, wheel up = previous; empty slots are skipped, the bar wraps.

/** Slot reached from `sel` by one step (dir > 0 next, dir < 0 previous) over the filled slots of `hotbar`; `sel` itself when no other slot is filled. */
export function nextSlot(hotbar, sel, dir) {
  const n = hotbar.length, d = dir < 0 ? -1 : 1;
  for (let k = 1; k <= n; k++) {
    const i = (((sel + d * k) % n) + n) % n;
    if (i !== sel && hotbar[i]) return i;
  }
  return sel;
}

/** Wheel pixels per step: one mouse notch is 100 px in Chrome; a trackpad adds up small deltas until it reaches a step. */
export const WHEEL_STEP = 100;
/** A wheel that stops for this long (ms) starts afresh; in pixel mode at most one step per WHEEL_GAP ms (a fast trackpad flick is one step, not ten). */
export const WHEEL_IDLE = 200, WHEEL_GAP = 100;
/** Wheel event -> whole steps, carrying the remainder: { steps (signed), acc }. deltaMode 1 = lines, 2 = pages (one page = one step). */
export function wheelSteps(acc, deltaY, deltaMode = 0) {
  if (deltaMode === 2) return { steps: Math.sign(deltaY), acc: 0 };
  const px = deltaY * (deltaMode === 1 ? 33 : 1);
  if (acc && px && Math.sign(acc) !== Math.sign(px)) acc = 0;     // turning the wheel round starts afresh
  acc += px;
  const steps = Math.trunc(acc / WHEEL_STEP);
  return { steps, acc: acc - steps * WHEEL_STEP };
}
/** Stateful wheel feed: `st` = { acc, t, stepT } (create with {acc:0,t:-1e9,stepT:-1e9}); `now` in ms. Returns the signed steps for this event. */
export function wheelFeed(st, deltaY, deltaMode, now) {
  if (now - st.t > WHEEL_IDLE) st.acc = 0;                         // idle: forget the remainder
  st.t = now;
  const r = wheelSteps(st.acc, deltaY, deltaMode);
  let steps = r.steps; st.acc = r.acc;
  if (deltaMode === 0 && steps) {
    if (now - st.stepT < WHEEL_GAP) { st.acc = Math.max(-WHEEL_STEP + 1, Math.min(WHEEL_STEP - 1, st.acc + steps * WHEEL_STEP)); steps = 0; }   // too soon: keep it pending, but never more than a step
    else steps = Math.sign(steps);                                  // one step at most
  }
  if (steps) st.stepT = now;
  return steps;
}

/**
 * Hooks the wheel to `core.wheel(steps)` on the canvas and the HUD layer only (the hotbar and HUD sit on top of the canvas); a scrollable panel
 * (shop, inventory, settings, dev panel, map) keeps its own scrolling. Ctrl + wheel is left to the browser. The listeners are non-passive but call
 * preventDefault (so the page does not scroll under the game) only once the player has used the game (first pointerdown / key / touch);
 * before that the wheel is left alone.
 */
export function attachWheel(canvas, core, hud = (typeof document !== 'undefined' ? document.getElementById('hud') : null)) {
  const st = { acc: 0, t: -1e9, stepT: -1e9 };
  let used = false;
  const mark = () => { used = true; };
  const onWheel = (e) => {
    if (!used || e.ctrlKey || e.metaKey || e.deltaY === 0 || core.getMode() !== 'play') return;
    e.preventDefault();
    const steps = wheelFeed(st, e.deltaY, e.deltaMode, e.timeStamp || (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    if (steps) core.wheel(steps);
  };
  const els = [canvas, hud].filter(Boolean);
  for (const el of els) el.addEventListener('wheel', onWheel, { passive: false });
  const marks = ['pointerdown', 'keydown', 'touchstart'];
  for (const ev of marks) window.addEventListener(ev, mark, { capture: true, passive: true, once: false });
  return () => { for (const el of els) el.removeEventListener('wheel', onWheel); for (const ev of marks) window.removeEventListener(ev, mark, { capture: true }); };
}
