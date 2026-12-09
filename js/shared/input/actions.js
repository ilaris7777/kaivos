// Input core (pure, testable) + createInput(canvas, settings) that wires DOM sources to it.
import { resolveBindings, buildKeyMap, HOTBAR_ACTIONS } from './bindings.js';
import { attachKeyboard } from './keyboard.js';
import { attachPointer } from './pointer.js';
import { attachTouch } from './touch.js';
import { attachWheel } from './wheel.js';

const EDGE = ['jump', 'inventory', 'craft', 'interact', 'pause', 'scan', 'hookRelease'];
const newPending = () => ({ jump: false, jumpKey: false, inventory: false, craft: false, interact: false, pause: false, scan: false, hook: false, hookRelease: false, hotbar: null, wheel: 0, tap: false });

export function createInputCore(settings = {}) {
  let keymap = buildKeyMap(resolveBindings(settings.bindings));
  const downCodes = new Set();
  const held = { left: false, right: false, jump: false, up: false, crouch: false };
  let pending = newPending();
  const mouse = { use: false, aim: null };
  const touch = { x: 0, y: 0, crouch: false, use: false, aim: null };
  let lastKind = 'mouse';
  let mode = 'play';
  let capture = null;

  function fire(action, value) {
    if (action === 'hotbar') pending.hotbar = value;
    else if (EDGE.includes(action)) pending[action] = true;
  }

  const core = {
    keyDown(code, repeat = false) {
      if (capture) { const cb = capture; capture = null; cb(code); return true; }
      if (downCodes.has(code) || repeat) return keymap.has(code);
      downCodes.add(code);
      const a = keymap.get(code);
      if (!a) return false;
      lastKind = 'mouse';
      if (a in held) { held[a] = true; if (a === 'jump') { fire('jump'); pending.jumpKey = true; } else if (a === 'up') fire('jump'); }   // up = jump when free, reel when hooked; only the jump key lets go
      else if (a.startsWith('hotbar')) fire('hotbar', HOTBAR_ACTIONS.indexOf(a));
      else fire(a);
      return true;
    },
    keyUp(code) {
      downCodes.delete(code);
      const a = keymap.get(code);
      if (a && a in held) held[a] = [...downCodes].some((c) => keymap.get(c) === a);
    },
    releaseAll() {
      downCodes.clear();
      for (const k of Object.keys(held)) held[k] = false;
      mouse.use = false; touch.x = touch.y = 0; touch.crouch = false; touch.use = false; touch.aim = null;
    },
    setBindings(custom) { keymap = buildKeyMap(resolveBindings(custom)); },
    captureNextKey(cb) { capture = cb; },
    cancelCapture() { capture = null; },
    isCapturing: () => !!capture,
    // mouse
    mouseUse(on) { mouse.use = on; lastKind = 'mouse'; },
    mouseAim(pt) { mouse.aim = pt; lastKind = 'mouse'; },
    mouseHook() { pending.hook = true; lastKind = 'mouse'; },                 // right mouse button: fire the hook toward the cursor
    // touch sticks. left: x/y in -1..1 (y<0 up). right: use + aim point (screen px) or null.
    touchMove(x, y) { touch.x = x; touch.y = y; lastKind = 'touch'; },
    touchJump(letGo = true) { fire('jump'); if (letGo) pending.jumpKey = true; },   // a jump button lets go of the hook; the left stick's up edge (letGo false) is a W: jump when free, reel when hooked
    touchCrouch(on) { touch.crouch = on; },
    touchTap(aim) { pending.tap = aim || true; lastKind = 'touch'; },     // a quick tap of the right stick that never pushed out: places a charge along the facing
    touchUse(on, aim) { touch.use = on; touch.aim = aim || null; lastKind = 'touch'; },
    // buttons (HUD) and programmatic triggers
    trigger(name, value) { fire(name, value); },
    wheel(steps) { if (mode === 'play') pending.wheel = Math.max(-3, Math.min(3, pending.wheel + steps)); },   // + = next slot (wheel down)
    setMode(m) { mode = m; if (m === 'ui') { core.releaseAll(); } },
    getMode: () => mode,
    frame() {
      const p = pending;
      pending = newPending();
      const ui = mode === 'ui';
      const clamp = (v) => Math.max(-1, Math.min(1, v));
      const moveX = ui ? 0 : clamp((held.right ? 1 : 0) - (held.left ? 1 : 0) + touch.x);
      const crouch = !ui && (held.crouch || touch.crouch);
      const moveY = ui ? 0 : clamp((held.crouch ? 1 : 0) - ((held.jump || held.up) ? 1 : 0) + touch.y);
      const use = !ui && (mouse.use || touch.use);
      let aim = null;
      if (!ui) aim = lastKind === 'touch' ? touch.aim : mouse.aim;
      return {
        moveX, moveY, jump: !ui && p.jump, crouch, use, aim,
        jumpKey: !ui && p.jumpKey,        // a press of the jump key / button: lets go of the hook (up / W reels, never lets go)
        hook: !ui && p.hook, hookRelease: !ui && p.hookRelease, scan: !ui && p.scan,
        // Shift held = precise digging (no mineral aim assist); not when the player bound a Shift key to an action
        precise: !ui && (downCodes.has('ShiftLeft') && !keymap.has('ShiftLeft') || downCodes.has('ShiftRight') && !keymap.has('ShiftRight')),
        touch: lastKind === 'touch',   // auto-jump only for touch play; keyboard players jump themselves
        // held jump (variable jump height)
        jumpHeld: !ui && (held.jump || held.up || touch.y < -0.3),
        hotbar: ui ? null : p.hotbar, wheel: ui ? 0 : p.wheel, tap: !ui && !!p.tap, tapAim: !ui && p.tap && p.tap !== true ? p.tap : null,
        inventory: p.inventory, craft: p.craft, interact: !ui && p.interact, pause: p.pause,
      };
    },
  };
  return core;
}

// Wires keyboard, mouse and touch sources to a core and returns the public input object.
export function createInput(canvas, settings) {
  const core = createInputCore(settings);
  const detach = [];
  let playerScreen = () => ({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
  detach.push(attachKeyboard(window, core));
  detach.push(attachPointer(canvas, core));
  detach.push(attachWheel(canvas, core));
  const touch = attachTouch(canvas, core, () => playerScreen());
  detach.push(touch.detach);
  return Object.assign(core, {
    // main.js tells the input where the player is on screen (CSS px) so the right stick can aim relative to it
    setPlayerScreen(fn) { playerScreen = fn; },
    refreshBindings() { core.setBindings(settings.bindings); },
    destroy() { detach.forEach((d) => d && d()); },
  });
}
