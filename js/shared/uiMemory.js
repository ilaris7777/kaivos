// Remembers where the player was in each menu (shop tab, scroll per tab/menu) so it reopens there.
// Kept in localStorage (best effort); UI-only, not part of the save.
const KEY = 'kaivos.ui.v1';
let mem = {};
try { mem = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { mem = {}; }
let timer = 0;
function persist() { clearTimeout(timer); timer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* private mode */ } }, 200); }
export function uiGet(k, def) { return mem[k] !== undefined ? mem[k] : def; }
export function uiSet(k, v) { if (mem[k] === v) return; mem[k] = v; persist(); }
