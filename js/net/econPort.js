// Economy port (multiplayer M3/M4): what the shop, inventory and crafting screens call to change the game. DOM-free.
//
// The screens are written once against this port. localEconomy(state) runs the model directly (single player and the host: results come back at once).
// remoteEconomy(client) asks the host through the guest client's act() (js/net/actions.js): every method returns a Promise of the host's result, and the
// screen disables its buttons until it arrives (the host is the only one that changes money, the market or a backpack; the guest's copy follows the
// host's 'me' / 'kv' messages). Results have the same shape both ways: sell / sellAll { sold, gained }, storeOne { moved }, deliver { given, done, reward },
// purchases { ok, ... } or { ok: false, reason }; a remote failure is always { ok: false, reason } ('hostOnly', 'notThere', 'money', 'timeout', ...).
import * as E from '../shop/model/economy.js';
import { deliver } from '../shop/model/orders.js';
import { donate } from '../shop/model/museum.js';
import { dropItem } from '../mine/model/backpack.js';

/** The port over the local state (single player, host). */
export function localEconomy(state) {
  return {
    remote: false,
    can: () => true,
    sellAll: (source = 'backpack') => E.sellAll(state, source),
    sell: (source, mat, n = Infinity) => E.sell(state, source, mat, n),
    storeAll: () => { E.storeAll(state); return { ok: true }; },
    storeOne: (mat) => ({ ok: true, moved: E.storeOne(state, mat) }),
    buyUpgrade: (line, picks) => E.buyUpgrade(state, line, picks),
    buyUpgradesMax: (line, prefer) => E.buyUpgradesMax(state, line, prefer),
    buyWood: (n) => E.buyWood(state, n),
    buyRope: (n) => E.buyRope(state, n),
    buySticks: (n) => E.buySticks(state, n),
    buyBeacon: () => E.buyBeacon(state),
    buyElevator: () => E.buyElevator(state),
    buyElevChest: () => E.buyElevChest(state),
    buySteps: (packs) => E.buySteps(state, packs),
    buyTool: (id) => E.buyTool(state, id),
    buyGadget: (id) => E.buyGadget(state, id),
    deliver: (id) => deliver(state, id),
    donate: (mat) => donate(state, mat),
    drop: (key, n = Infinity) => ({ ok: true, dropped: dropItem(state, key, n) }),
    setHotbar: (hotbar, sel = null) => { state.player.hotbar = hotbar; if (Number.isInteger(sel)) state.player.sel = sel; return { ok: true }; },
  };
}

/** Port methods a guest cannot use (host-only, decision 5): the screens show them disabled. */
export const REMOTE_HOST_ONLY = Object.freeze(['buySteps']);

/** The port of a guest: every call is an action to the host (client = js/net/guest.js createGuest). */
export function remoteEconomy(client) {
  const act = (name, params) => client.act(name, params).then((r) => (r && typeof r === 'object' ? r : { ok: false, reason: 'bad' }), () => ({ ok: false, reason: 'error' }));
  const sold = (p) => p.then((r) => (r.ok === false ? { sold: 0, gained: 0, ...r } : r));
  const wire = (n) => (n === Infinity || n == null ? 'all' : n);
  return {
    remote: true,
    can: (name) => !REMOTE_HOST_ONLY.includes(name),
    sellAll: (source = 'backpack') => sold(act('sellAll', { source })),
    sell: (source, mat, n = Infinity) => sold(act('sell', { source, mat, n: wire(n) })),
    storeAll: () => act('storeAll', {}),
    storeOne: (mat) => act('storeOne', { mat }).then((r) => (r.ok === false ? { moved: 0, ...r } : r)),
    buyUpgrade: (line, picks) => act('buyUpgrade', { line, picks }),
    buyUpgradesMax: (line, prefer) => act('buyUpgradesMax', { line, prefer }),
    buyWood: (n) => act('buyWood', { n }),
    buyRope: (n) => act('buyRope', { n }),
    buySticks: (n) => act('buySticks', { n }),
    buyBeacon: () => act('buyBeacon', {}),
    buyElevator: () => act('buyElevator', {}),
    buyElevChest: () => act('buyElevChest', {}),
    buySteps: () => Promise.resolve({ ok: false, reason: 'hostOnly' }),
    buyTool: (id) => act('buyTool', { id }),
    buyGadget: (id) => act('buyGadget', { id }),
    deliver: (id) => act('deliverOrder', { id }).then((r) => (r.ok === false ? { given: 0, done: false, ...r } : r)),
    donate: (mat) => act('donate', { mat }),
    drop: (key, n = Infinity) => act('drop', { key: String(key), n: wire(n) }),
    setHotbar: (hotbar, sel = null) => act('setHotbar', { hotbar, sel }),
    beaconGo: (i) => act('beaconGo', { i }),
  };
}

/** A port result may be a value (local) or a Promise (remote): call done(result) when it is there. Returns true when it had to wait. */
export function whenDone(res, done) {
  if (res && typeof res.then === 'function') { res.then(done, () => done({ ok: false, reason: 'error' })); return true; }
  done(res);
  return false;
}
