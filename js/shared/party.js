// Party: the per-player slices of the game state (multiplayer step M2, network-independent). Pure and DOM-free.
//
// Boundary (see docs/moninpeli-rakenne.md):
//  - PER PLAYER: state.player (hotbar, sel, upgrades, owned tools, gadgets) and state.backpack. In single player the one slice IS state.player /
//    state.backpack, so the save shape does not change.
//  - SHARED (team): everything else on state (money, storage, map, market, orders, contracts, museum, mine, stats, settings). Inside a player slice the
//    team-wide sub-objects are the HOST's objects by reference: beacons (one set per team), relics, gear tiers and the elevator kit.
//
// The extra slices are runtime only: they live in a WeakMap keyed by the state object (never on the state itself, so JSON / structured-clone saves stay
// exactly as before). The networking step (M3) persists them per player.
import { newGame } from './state.js';
import { ALL_LINES, WORKSHOP_ORDER } from '../shop/data/upgrades.js';

/** Id of the host / single player: its slice is state.player + state.backpack themselves. */
export const HOST_ID = 'p0';
/** Top-level state keys that belong to one player. Every other key is shared by the team. */
export const PER_PLAYER_KEYS = Object.freeze(['player', 'backpack']);
/** Keys of state.player that stay team-wide inside a guest slice (the guest's slice holds the host's objects by reference). */
export const SHARED_PLAYER_KEYS = Object.freeze(['beacons', 'relics', 'gear', 'elevator']);

const parties = new WeakMap();   // state -> Map(id -> slice)
/** Symbol read through a guest view: the id of the player the view acts for (actorOf). The real state has none (= HOST_ID). */
const ACTOR = Symbol.for('kaivos.actor');
const isPer = (k) => k === 'player' || k === 'backpack';

function makeView(state, slice) {
  return new Proxy(state, {
    get(t, k) { return isPer(k) ? slice[k] : k === ACTOR ? slice.id : t[k]; },
    set(t, k, v) { if (isPer(k)) slice[k] = v; else t[k] = v; return true; },
    has(t, k) { return isPer(k) || k in t; },
    deleteProperty(t, k) { if (isPer(k)) return false; return delete t[k]; },
    getOwnPropertyDescriptor(t, k) {
      if (isPer(k)) return { value: slice[k], writable: true, enumerable: true, configurable: true };
      return Reflect.getOwnPropertyDescriptor(t, k);
    },
  });
}

/** Fresh per-player part for a new guest: the default hotbar, no upgrades or tools, an empty backpack; the team-wide parts are the host's. */
export function newPlayerSlice(state) {
  const fresh = newGame(state.seed >>> 0).player;
  const upgrades = { ...fresh.upgrades }; for (const k of [...ALL_LINES, ...WORKSHOP_ORDER]) if (upgrades[k] === undefined) upgrades[k] = 0;   // every line, as a loaded save has them (a saved slice reads back the same)
  const player = { ...fresh, upgrades, owned: [], gadgets: { ...fresh.gadgets }, steps: 0 };
  for (const k of SHARED_PLAYER_KEYS) if (state.player && state.player[k] !== undefined) player[k] = state.player[k];
  return { player, backpack: { items: {} } };
}

/**
 * Add a player slice (runtime only). `slice` may carry a saved { player, backpack } (the networking step's per-player save); the team-wide keys are
 * always re-pointed to the host's objects. Returns the context (see playerCtx). Adding HOST_ID or an existing id returns the existing one.
 */
export function addPartyMember(state, id, slice) {
  id = String(id);
  if (id === HOST_ID) return playerCtx(state, id);
  let m = parties.get(state);
  if (!m) { m = new Map(); parties.set(state, m); }
  if (!m.has(id)) {
    const s = slice && slice.player && slice.backpack ? { player: slice.player, backpack: slice.backpack } : newPlayerSlice(state);
    for (const k of SHARED_PLAYER_KEYS) if (state.player && state.player[k] !== undefined) s.player[k] = state.player[k];
    s.id = id; s.view = makeView(state, s);
    m.set(id, s);
  }
  return playerCtx(state, id);
}
export function removePartyMember(state, id) { const m = parties.get(state); return !!(m && m.delete(String(id))); }
/** Ids of every player with a slice: HOST_ID first. */
export function partyIds(state) { const m = parties.get(state); return [HOST_ID, ...(m ? m.keys() : [])]; }

/**
 * The per-player view of one player: { id, player, backpack, state }. `state` is what the model functions take: for the host (or an unknown id) it is the
 * real state object; for a guest (created on first use) it is a view whose `player` / `backpack` are the guest's and whose every other key reads and writes the shared state.
 */
export function playerCtx(state, id = HOST_ID) {
  if (id == null || id === HOST_ID) return { id: HOST_ID, player: state.player, backpack: state.backpack, state };
  const m = parties.get(state), s = m && m.get(String(id));
  if (!s) return addPartyMember(state, id);     // an unknown guest gets a fresh slice (never the host's backpack)
  return { id: String(id), player: s.player, backpack: s.backpack, state: s.view };
}

/** Which player a state (or a guest's view from playerCtx) acts for: the guest's id for a view, HOST_ID for the real state. */
export function actorOf(state) { return (state && state[ACTOR]) || HOST_ID; }
