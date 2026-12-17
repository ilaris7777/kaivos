// Guest actions on the host (multiplayer M2/M4): everything a guest asks for outside its per-tick input. DOM-free.
//
// runAction(state, mine, playerId, name, params) validates the request (whitelisted name, typed parameters, where the player stands: the shop serves
// the player at it, the chest the player at it, ...) and runs the same model function a single player's UI calls, on that player's state view
// (playerCtx(state, id).state): its own backpack and upgrades, the team's money, storage and market. Purchases land in the cash log through spend().
// Host-only actions (they change things for the whole team) are refused from a guest with reason 'hostOnly'.
import * as E from '../shop/model/economy.js';
import { donate } from '../shop/model/museum.js';
import { deliver } from '../shop/model/orders.js';
import { lineDef } from '../shop/data/upgrades.js';
import { MATERIALS } from '../mine/data/materials.js';
import { nearShop, nearChest, nearBeacon, nearMuseum, teleportToShop, teleportToBeacon } from '../mine/model/mine.js';
import { nearElevator, callElevator } from '../mine/model/elevator.js';
import { isLevelMine } from '../mine/data/level.js';
import { playerCtx, HOST_ID } from '../shared/party.js';
import { playerIndex } from '../mine/model/players.js';
import { int, num, str } from './protocol.js';
import { TOOLS, ownsTool } from '../mine/data/tools.js';
import { RECIPE_INDEX } from '../mine/data/recipes.js';
import { dropItem } from '../mine/model/backpack.js';
import { bus } from '../shared/bus.js';

/** Actions only the host may take (decision 5): the map token, bridges, the next mine, levels, map steps, the museum's grants (paid once per world, by donation). */
export const HOST_ONLY = Object.freeze(['newMine', 'mapMove', 'buildBridge', 'enterLevel', 'buySteps', 'claim', 'museumGrant', 'acceptOffer', 'buyStepPack']);

const mat = (v) => { const m = int(v, 1, MATERIALS.length - 1); return m != null && MATERIALS[m].price > 0 ? m : null; };
const count = (v, max = 100) => int(v, 1, max);
const src = (v) => (v === 'storage' ? 'storage' : 'backpack');
const fail = (reason) => ({ ok: false, reason });
/** A guest's own hotbar layout (inventory drag, crafting menu): same length, each slot empty or an owned tool / a recipe, no item twice. */
function cleanHotbar(s, p) {
  const cur = s.player.hotbar, hb = p.hotbar;
  if (!Array.isArray(hb) || hb.length !== cur.length) return null;
  const seen = new Set(), out = [];
  for (const v of hb) {
    if (v === null) { out.push(null); continue; }
    if (typeof v !== 'string' || v.length > 16 || seen.has(v) || !((TOOLS[v] && ownsTool(s, v)) || Object.prototype.hasOwnProperty.call(RECIPE_INDEX, v))) return null;
    seen.add(v); out.push(v);
  }
  return out;
}

// where: 'shop' | 'chest' | 'museum' | 'beacon' | 'elevator' | null (anywhere in the home mine)
const ACTIONS = {
  sellAll: { where: 'shop', run: (s, p) => ({ ok: true, ...E.sellAll(s, src(p.source)) }) },
  sell: { where: 'shop', run: (s, p) => { const m = mat(p.mat); if (m == null) return fail('param'); const n = p.n === 'all' ? Infinity : num(p.n, 0.01, 1e6, NaN); if (!(n > 0)) return fail('param'); return { ok: true, ...E.sell(s, src(p.source), m, n) }; } },
  buyUpgrade: { where: 'shop', run: (s, p) => { const line = str(p.line, 24); if (!lineDef(line) || !E.visibleLines(s).includes(line)) return fail('param'); const picks = Array.isArray(p.picks) ? p.picks.slice(0, 6).map((v) => int(v, 0, 9, 0)) : []; return E.buyUpgrade(s, line, picks); } },
  buyWood: { where: 'shop', run: (s, p) => { const n = count(p.n); return n ? E.buyWood(s, n) : fail('param'); } },
  buyRope: { where: 'shop', run: (s, p) => { const n = count(p.n); return n ? E.buyRope(s, n) : fail('param'); } },
  buySticks: { where: 'shop', run: (s, p) => { const n = count(p.n, 50); return n ? E.buySticks(s, n) : fail('param'); } },
  buyBeacon: { where: 'shop', run: (s) => E.buyBeacon(s) },
  buyElevator: { where: 'shop', run: (s) => E.buyElevator(s) },
  buyElevChest: { where: 'shop', run: (s) => E.buyElevChest(s) },
  buyTool: { where: 'shop', run: (s, p) => E.buyTool(s, str(p.id, 16)) },
  buyGadget: { where: 'shop', run: (s, p) => E.buyGadget(s, str(p.id, 16)) },
  deliverOrder: { where: 'shop', run: (s, p) => { const id = int(p.id, 0, 1e9); if (id == null) return fail('param'); const r = deliver(s, id); return r.given > 0 ? { ok: true, ...r } : fail('none'); } },
  storeAll: { where: ['chest', 'shop'], run: (s) => { E.storeAll(s); return { ok: true }; } },
  storeOne: { where: 'shop', run: (s, p) => { const m = mat(p.mat); return m == null ? fail('param') : { ok: true, moved: E.storeOne(s, m) }; } },
  buyUpgradesMax: { where: 'shop', run: (s, p) => { const line = str(p.line, 24); if (!lineDef(line) || !E.visibleLines(s).includes(line)) return fail('param'); const prefer = Array.isArray(p.prefer) ? p.prefer.slice(0, 6).map((v) => int(v, 0, MATERIALS.length - 1, null)) : []; return E.buyUpgradesMax(s, line, prefer); } },
  drop: { where: null, level: true, run: (s, p) => { const k = str(p.key, 24); if (!k || !Object.prototype.hasOwnProperty.call(s.backpack.items, k)) return fail('param'); const n = p.n === 'all' || p.n === undefined ? Infinity : num(p.n, 0.001, 1e9, NaN); if (!(n > 0)) return fail('param'); return { ok: true, dropped: dropItem(s, k, n) }; } },
  setHotbar: { where: null, level: true, run: (s, p) => { const hb = cleanHotbar(s, p); if (!hb) return fail('param'); s.player.hotbar = hb; const sel = int(p.sel, 0, hb.length - 1); if (sel != null) s.player.sel = sel; return { ok: true }; } },
  takeFromStorage: { where: 'chest', run: (s) => ({ ok: true, moved: E.takeFromStorage(s) }) },
  donate: { where: 'museum', run: (s, p) => { const m = mat(p.mat); return m == null ? fail('param') : donate(s, m); } },
  beaconHome: { where: 'beacon', run: (s, p, mine, body) => { teleportToShop(mine, body); return { ok: true }; } },
  beaconGo: { where: 'shop', run: (s, p, mine, body) => { const i = int(p.i, 0, 7); if (i == null || !mine.beacons[i]) return fail('param'); teleportToBeacon(mine, i, body); return { ok: true }; } },
  callElevator: { where: 'elevator', run: (s, p, mine, body) => { callElevator(mine, body); return { ok: true }; } },
  ping: { where: null, level: true, run: (s, p) => { const q = int(p.q, -1e6, 1e6), r = int(p.r, -1e6, 1e6); return q == null || r == null ? fail('param') : { ok: true, q, r }; } },
};
export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));

function at(mine, where, body) {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((w) => at(mine, w, body));
  if (where === 'shop') return nearShop(mine, body);
  if (where === 'chest') return nearChest(mine, body);
  if (where === 'museum') return nearMuseum(mine, body);
  if (where === 'beacon') return nearBeacon(mine, body) >= 0;
  if (where === 'elevator') return !!mine.elevator && nearElevator(mine, body);
  return false;
}

/**
 * Run a player's action on the host. Returns the model's result ({ ok, ... } or { ok: false, reason }); reasons added here: 'unknown', 'hostOnly',
 * 'notThere' (not standing at the shop / chest / ...), 'level' (in a level scene), 'param', 'gone' (no body).
 */
export function runAction(state, mine, id, name, params) {
  if (typeof name !== 'string') return fail('unknown');
  if (HOST_ONLY.includes(name) && id !== HOST_ID) return fail('hostOnly');
  const A = Object.prototype.hasOwnProperty.call(ACTIONS, name) ? ACTIONS[name] : null;
  if (!A) return fail('unknown');
  const i = playerIndex(mine, id);
  if (i < 0) return fail('gone');
  if (!A.level && isLevelMine(mine)) return fail('level');
  const body = mine.players[i];
  if (!at(mine, A.where, body)) return fail('notThere');
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const prev = bus.actor;
  bus.actor = id;                                   // what the model says while running it (a toast, a pickup popup) is this player's: the host sends a guest's toasts to that guest
  try { return A.run(playerCtx(state, id).state, p, mine, body) || fail('none'); } catch (e) { console.error(e); return fail('error'); }
  finally { bus.actor = prev; }
}
