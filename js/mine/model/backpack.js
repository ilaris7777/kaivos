// Backpack math. Items: mineral keys are String(matId), others 'wood' / 'rope'. Amounts are floats (2 decimals).
import { MATERIALS, ITEMS } from '../data/materials.js';
import { bus } from '../../shared/bus.js';
import { markSeen } from '../../shop/model/museum.js';
import { effLevel } from '../../shop/data/upgrades.js';
import { linesOf } from './runtime6.js';
import { MECHANICS } from '../../map/data/quality.js';
import { perkValue } from '../../shop/data/perks.js';
import { FILLER } from '../../shop/model/market.js';

const r2 = (v) => Math.round(v * 100) / 100;
let lastFullToast = -1e9;
let clock = () => Date.now();
/** Test hook: replace the clock (ms). */
export function setClock(fn) { clock = fn; }
/** The backpack clock (ms): Lähde's cooldown uses the same injectable one. */
export const nowMs = () => clock();

export function unitWeight(key) {
  if (ITEMS[key]) return ITEMS[key].weight;
  const m = MATERIALS[Number(key)];
  return m && m.weight ? m.weight : 0;
}
export function hasRelic(state, id) { return state.player.relics.includes(id); }

/** Weight factor of the backpack (relic lightPack: -10 %). */
export const packFactor = (state) => (hasRelic(state, 'lightPack') ? 0.9 : 1);
/** Weight `n` units of `key` add to the backpack (relic included). */
export const stackWeight = (state, key, n) => n * unitWeight(key) * packFactor(state) * lightMul(linesOf(state), key);
/** Kevyt (Legendary mechanic, 6b): the pinned mineral weighs 35 % less in the backpack. The rule is read from the pinned deposits of state.mine (linesOf), not from the mine on screen: when the pinned mineral changes (another mine, a new find) the same load can become heavier at once. */
const lightMul = (rt, key) => (rt.light.length && rt.light.includes(Number(key)) ? MECHANICS.kevytWeight : 1);

/** Capacity in weight units: 100 * 1.1^level. */
export function capacity(state) { return 100 * Math.pow(1.1, effLevel(state.player.upgrades.capacity || 0)); }

/** Current weight (relic lightPack: -10 %). */
export function weight(state) {
  let wt = 0;
  const rt = linesOf(state);
  for (const k of Object.keys(state.backpack.items)) wt += state.backpack.items[k] * unitWeight(k) * lightMul(rt, k);
  return wt * packFactor(state);
}
const RARITY_RANK = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4, Mythical: 5 };
/** Is this backpack key a mineral of Rare or better (the only ones the Jalokivitasku pouch takes)? */
export function isRarePlus(key) {
  if (ITEMS[key]) return false;
  const m = MATERIALS[Number(key)];
  return !!m && (RARITY_RANK[m.rarity] || 0) >= 2;
}
/** Jalokivitasku (capacity perk): extra room in weight units, a share of the capacity, that only Rare+ minerals may fill. 0 below line level 10. */
export const pouchSize = (state) => capacity(state) * perkValue(state, 'capacity');
/** Room left for `key` (a Rare+ mineral sees the pouch too); without a key, the room of an ordinary item. */
export function freeWeight(state, key) { return Math.max(0, capacity(state) + (key != null && isRarePlus(String(key)) ? pouchSize(state) : 0) - weight(state)); }
/** Weight in the part of the pack above the capacity (what the pouch holds right now), 0 when the bag is not over. */
export const pouchUsed = (state) => Math.max(0, weight(state) - capacity(state));

export function toastFull() {
  const now = clock();
  if (now - lastFullToast >= 3000) { lastFullToast = now; bus.emit('toast', { key: 'mine.backpackFull' }); }
}

/** Pudota (0.42 QoL): drop up to `n` (default: the whole stack) of backpack item `key` on the spot; it is gone (no pile in the mine). Returns the amount dropped. */
export function dropItem(state, key, n = Infinity) {
  key = String(key);
  const have = Number(state.backpack.items[key]) || 0, d = Math.max(0, Math.min(have, Number(n) >= 0 ? Number(n) : 0));
  if (!(d > 0)) return 0;
  const left = Math.round((have - d) * 1000) / 1000;
  if (left <= 1e-6) delete state.backpack.items[key]; else state.backpack.items[key] = left;
  return d;
}
/** A drop worth asking twice about: the stack is worth at least DROP_CONFIRM_VALUE $ at its base price and is not host-rock filler (granite, limestone, soil ... drop at once). */
export const DROP_CONFIRM_VALUE = 50;
export function dropNeedsConfirm(key, amount) {
  const id = Number(key);
  if (Number.isInteger(id) && FILLER.has(id)) return false;
  if (key === 'dynamite') return amount > 0;   // bought in the shop (sell price 0), always worth a second press
  const price = Number.isInteger(id) ? ((MATERIALS[id] && MATERIALS[id].price) || 0) : ((ITEMS[key] && ITEMS[key].price) || 0);
  return amount * price >= DROP_CONFIRM_VALUE;
}

/** Add up to `amount` of item `key`; returns the amount actually added (partial when nearly full). Toasts when it did not all fit. */
export function addItem(state, key, amount) {
  key = String(key);
  const uw = stackWeight(state, key, 1);
  const room = uw > 0 ? freeWeight(state, key) / uw : Infinity;
  const limited = amount > room + 1e-9;
  const add = Math.max(0, Math.min(amount, room));
  if (add > 0) { state.backpack.items[key] = Math.round(((state.backpack.items[key] || 0) + add) * 1000) / 1000; markSeen(state, key); }
  if (limited) toastFull();   // only when capacity actually cut the amount
  return add;
}
