// Players in one mine (multiplayer step M2, network-independent). Pure and DOM-free.
//
// mine.players = [body, ...]: one physics body per player ({ id, x, y, vx, vy, onGround, climbing, facing, hook, heat, air, heatE, coldE, ... }).
// mine.player is an accessor: the body of the player whose context is active (mine.pi). Outside updateMine the active context is always the LOCAL
// player (mine.localIndex, 0 by default), so the renderer, the HUD, near* checks and every single-player caller keep reading mine.player.
//
// Per-player runtime fields that the tool code keeps on the mine object (dig cooldown, the use edge, previews, throw charge, scanner, climate sample, ...)
// are listed in PLAYER_RT. Inside updateMine each player is stepped in its own context: enterPlayer swaps those fields (and the fog's per-player ray
// bookkeeping) in and out, so dig / build / wedge / scanner / climate code reads "the active player" unchanged. With one player nothing is ever swapped.
import { bus } from '../../shared/bus.js';

const HOST_ID = 'p0';   // = shared/party.js HOST_ID (not imported: party.js pulls in the state module, which would make an import cycle through elevator.js)

/** Mine fields that belong to the active player (swapped by enterPlayer). */
export const PLAYER_RT = Object.freeze([
  'digCd', 'buildCd', 'lastUse', 'precise', 'pend', 'pendT', 'aimLock', 'throwHold', 'throwAim',
  'aimPreview', 'buildPreview', 'throwPreview', 'chargePreview', 'hookPreview', 'elevRode', 'elevDriven',
  'scan', 'wedge', 'wedgeNote', 'climN', 'climSample', 'climLocal', 'climCool',
]);
/** Fog fields that track one player's lamp (last cell, pending ray fan, last fan tick). */
export const FOG_RT = Object.freeze(['lcx', 'lcy', 'pend', 'last']);

export const newBody = (id = HOST_ID) => ({ id, x: 0, y: 0, vx: 0, vy: 0, onGround: false, climbing: false, facing: 1, dropT: 0, swing: 0 });

/** Give a mine its players list (called by assemble): the single player is players[0] with id HOST_ID. */
export function initPlayers(mine, body = newBody()) {
  mine.players = [body]; mine.pi = 0; mine.localIndex = 0;
  Object.defineProperty(mine, 'player', {
    get() { return this.players ? this.players[this.pi | 0] : undefined; },
    set(v) { this.players[this.pi | 0] = v; },
    enumerable: true, configurable: true,
  });
  return mine;
}

/** The bodies to treat as obstacles / blast targets: every player, or just mine.player for a hand-built (test) mine or a single player. */
export function bodies(mine) {
  const ps = mine.players;
  if (ps && ps.length > 1) return ps;
  const p = mine.player;
  return p ? [p] : [];
}
export const isMulti = (mine) => !!(mine.players && mine.players.length > 1);
export const localPlayer = (mine) => (mine.players ? mine.players[mine.localIndex | 0] : mine.player);
export const playerIndex = (mine, id) => (mine.players ? mine.players.findIndex((p) => p.id === id) : -1);

/**
 * Switch the active player context to players[i]: stash the current player's PLAYER_RT / FOG_RT fields on its body (body.rt), load the new one's.
 * Sets bus.actor so the UI can ignore toasts / pickups of other players. No-op when i is already active.
 */
export function enterPlayer(mine, i) {
  const cur = mine.pi | 0;
  if (cur === i || !mine.players) return;
  const from = mine.players[cur], to = mine.players[i], f = mine.fog;
  if (from) {
    const rt = from.rt || (from.rt = {});
    for (const k of PLAYER_RT) rt[k] = mine[k];
    if (f) { const fr = rt.fog || (rt.fog = {}); for (const k of FOG_RT) fr[k] = f[k]; }
  }
  const rt = to.rt || {};
  for (const k of PLAYER_RT) mine[k] = rt[k];
  if (f) { const fr = rt.fog; f.lcx = fr ? fr.lcx : -9; f.lcy = fr ? fr.lcy : -9; f.pend = fr ? !!fr.pend : false; f.last = fr ? fr.last : -99; }
  mine.pi = i;
  bus.actor = isMulti(mine) ? to.id : null;
}
/** Back to the local player's context (bus.actor cleared). */
export function leavePlayers(mine) {
  if (!mine.players) return;
  enterPlayer(mine, mine.localIndex | 0);
  bus.actor = null;
}

/** Add a player body (placed where `at` says, else on top of the local player). Returns the body. Ids are unique. */
export function addPlayer(mine, id, at) {
  if (!mine.players) initPlayers(mine, mine.player || newBody());
  id = String(id);
  if (playerIndex(mine, id) >= 0) throw new Error('player id taken: ' + id);
  const b = newBody(id), src = at || localPlayer(mine);
  b.x = src.x; b.y = src.y; b.rt = {};
  mine.players.push(b);
  bus.local = localPlayer(mine).id;
  return b;
}
/** Remove a player body (never the local one). Returns true when removed. */
export function removePlayer(mine, id) {
  const i = playerIndex(mine, id);
  if (i < 0 || i === (mine.localIndex | 0)) return false;
  leavePlayers(mine);
  const local = mine.players[mine.localIndex | 0];
  mine.players.splice(i, 1);
  mine.localIndex = mine.players.indexOf(local); mine.pi = mine.localIndex;
  return true;
}
/** Make players[i] the one this screen follows (camera, HUD, input). */
export function setLocalPlayer(mine, i) {
  if (!mine.players || i < 0 || i >= mine.players.length) return;
  leavePlayers(mine);
  enterPlayer(mine, i);
  mine.localIndex = i; bus.local = mine.players[i].id; bus.actor = null;
}
