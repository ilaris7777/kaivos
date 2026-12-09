// Mouse source (pointerType 'mouse' only): left = use/aim, right = fire the grappling hook toward the cursor (T3; jump is a key only).
// A second button pressed while one is held arrives as a pointermove / pointerup with a changed `buttons`, not as a pointerdown: every event is synced from `buttons`.
export function attachPointer(canvas, core) {
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  let prev = 0, using = false;                       // buttons bitmask seen last; is the left button's press ours (started on the canvas)?
  const sync = (e, onCanvas) => {
    const b = e.buttons | 0;
    if ((b & 1) && !(prev & 1) && onCanvas) using = true;
    if (!(b & 1)) using = false;
    if ((b & 2) && !(prev & 2) && onCanvas) core.mouseHook();
    prev = b;
    core.mouseUse(using);
  };
  const down = (e) => {
    if (e.pointerType !== 'mouse') return;
    core.mouseAim(pos(e));
    sync(e, true);
  };
  const move = (e) => {
    if (e.pointerType !== 'mouse') return;
    core.mouseAim(pos(e));
    sync(e, e.target === canvas);
  };
  const up = (e) => { if (e.pointerType === 'mouse') sync(e, false); };
  const cancel = (e) => { if (e.pointerType === 'mouse') { prev = 0; using = false; core.mouseUse(false); } };
  const ctx = (e) => e.preventDefault();
  const leave = (e) => { if (e.pointerType === 'mouse' && !mouseHeld(e)) core.mouseAim(null); };   // hide the aim preview off-canvas
  const mouseHeld = (e) => (e.buttons & 1) === 1;
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  canvas.addEventListener('contextmenu', ctx);
  const hud = typeof document !== 'undefined' ? document.getElementById('hud') : null;     // right click on the HUD layer (hotbar, gaps) must not open the browser menu either
  if (hud) hud.addEventListener('contextmenu', ctx);
  return () => {
    canvas.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('contextmenu', ctx); if (hud) hud.removeEventListener('contextmenu', ctx); canvas.removeEventListener('pointerleave', leave);
  };
}
