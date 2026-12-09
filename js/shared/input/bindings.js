// Key bindings. Actions map to arrays of KeyboardEvent.code values. settings.bindings = null means defaults.
export const HOTBAR_SIZE = 10;   // keys 1-9 and 0
export const HOTBAR_ACTIONS = Array.from({ length: HOTBAR_SIZE }, (_, i) => 'hotbar' + (i + 1));

export const DEFAULT_BINDINGS = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],            // always lets go of the hook
  up: ['KeyW', 'ArrowUp'],    // jump when free, reel in when hooked
  crouch: ['KeyS', 'ArrowDown'],
  inventory: ['Tab', 'KeyI'],
  craft: ['KeyC'],
  interact: ['KeyE'],
  pause: ['Escape'],
  scan: ['KeyQ'],
  ...Object.fromEntries(HOTBAR_ACTIONS.map((a, i) => [a, ['Digit' + ((i + 1) % 10)]])),
};

// Actions shown in the rebinding list (hotbar numbers stay fixed to digits).
export const REBINDABLE = ['left', 'right', 'jump', 'up', 'crouch', 'inventory', 'craft', 'interact', 'scan', 'pause'];

// Merge custom bindings over defaults (unknown actions ignored). Never two actions on one key: the first action in
// DEFAULT_BINDINGS order keeps a doubled key, and an action left with no key falls back to its first free default.
export function resolveBindings(custom) {
  if (custom && Array.isArray(custom.jump) && !Array.isArray(custom.up)) custom = migrateLegacy(custom);
  const out = {}, claimed = new Set();
  for (const a of Object.keys(DEFAULT_BINDINGS)) {
    const c = custom && Array.isArray(custom[a]) ? custom[a] : null;
    out[a] = c ? c.filter((k, i) => !claimed.has(k) && c.indexOf(k) === i) : [];
    for (const k of out[a]) claimed.add(k);
    if (!c) out[a] = null;                       // no saved entry: default, resolved below once every saved key is known
  }
  return fillEmpty(out, claimed);
}

// Actions with nothing bound (null = never saved, [] = lost its keys) take their first free default; jump and up also try each other's
// defaults (jump gets Space, else W / Up), then any free default key of another rebindable action. Hotbar digits only try their own.
function fillEmpty(out, claimed) {
  for (const a of Object.keys(DEFAULT_BINDINGS)) {
    if (out[a] && out[a].length) continue;
    const own = DEFAULT_BINDINGS[a], pair = a === 'jump' ? DEFAULT_BINDINGS.up : a === 'up' ? DEFAULT_BINDINGS.jump : [];
    const pool = REBINDABLE.includes(a) ? [...own, ...pair, ...REBINDABLE.flatMap((x) => DEFAULT_BINDINGS[x])] : own;
    const free = pool.filter((k) => !claimed.has(k));
    out[a] = own.every((k) => !claimed.has(k)) ? own.slice() : free.slice(0, 1);   // the whole default set if it is free, else one free key
    for (const k of out[a]) claimed.add(k);
  }
  return out;
}

// Old saves had one `jump` action holding Space + W + Up. Split it: the W / Up codes become `up`, the rest stays `jump`; a key the
// player gave to another action is not taken back (an emptied action falls back to a free key in resolveBindings).
function migrateLegacy(custom) {
  return { ...custom, jump: custom.jump.filter((c) => !LEGACY_UP.includes(c)), up: custom.jump.filter((c) => LEGACY_UP.includes(c)) };
}
const LEGACY_UP = ['KeyW', 'ArrowUp'];

// code -> action
export function buildKeyMap(bindings) {
  const map = new Map();
  for (const [action, codes] of Object.entries(bindings)) for (const c of codes) map.set(c, action);
  return map;
}

// Returns a new custom-bindings object where `code` is the only key for `action`
// (and is removed from any other action so keys never clash). An action that loses its last key gets a free default back.
export function rebind(custom, action, code) {
  const cur = resolveBindings(custom), claimed = new Set([code]);
  for (const a of Object.keys(cur)) { if (a !== action) cur[a] = cur[a].filter((c) => c !== code); }
  cur[action] = [code];
  for (const a of Object.keys(cur)) for (const c of cur[a]) claimed.add(c);
  return fillEmpty(cur, claimed);
}

// Short readable label for a key code ('KeyA' -> 'A').
export function codeLabel(code) {
  if (!code) return '';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return { Up: '↑', Down: '↓', Left: '←', Right: '→' }[code.slice(5)] || code;
  return code;
}
