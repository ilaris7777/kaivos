// Economy model: pure functions on state. DOM-free.
import { MATERIALS, MAT_INDEX, ITEMS } from '../../mine/data/materials.js';
import { freeWeight, stackWeight } from '../../mine/model/backpack.js';
import { onBackpackSale } from '../../mine/model/lahde.js';
import * as M from './market.js';
import { LINES, TOOL_LINES, lineDef, maxLevelOf, slotStart, ALL_LINES, TIER_MAIN, MAX_LEVEL, MILESTONES, T4_MONEY, T4_GROWTH, STEPS, BULK, BULK_N, LEGEND, LEGEND_V, tierOf, T3_MONEY_GROWTH, T3_MAT_GROWTH, PHASE1_UNLOCK, TIER3_START, WORKSHOP_LINES, WORKSHOP_ORDER } from '../data/upgrades.js';
import { optionsOf, amountOf, nice } from '../data/substitutes.js';
import { ownsTool, ownsGadget, BUYABLE_TOOLS, GADGETS } from '../../mine/data/tools.js';
import { unlockedFor } from '../../map/model/claims.js';
import { contractDeal, consumeContract } from './contracts.js';
import { museumBonus } from './museum.js';
import { ELEV } from '../../mine/model/elevator.js';
import { spend } from '../../shared/cashLog.js';

export const STEP_PRICE = 10;
export const STEPS_PER_PACK = 5;
export const WOOD_PRICE = 2;
export const ROPE_PRICE = 15;
export const BEACON_PRICE = 2500;
export const TOOL_PRICES = { drill: 5000, jackhammer: 25000, dynamite: 12000, hook: 900, wedge: 800 };
export const GADGET_PRICES = { scanner: 250, thermometer: 400, depthGauge: 150 };
/** Minerals a gadget also costs (material id -> units, taken from storage first): none today (the cooling vest left the shop in v19; gear comes from the map). */
export const GADGET_MATS = {};
export const ELEV_CHEST_PRICE = ELEV.chest;     // chest: { money, iron, tin, silver }; needs the kit, money refunded by a new mine
export const ELEVATOR_PRICE = ELEV.price;       // kit: { money, iron, copper }; at most one per mine; the money comes back on "Uusi kaivos"
export const STICK_PRICE = 30;
export const STICKS_PER_PACK = 5;
export { ownsTool, ownsGadget };
const EPS = 1e-6;

const r2 = (x) => Math.round(x * 100) / 100;
const fail = (reason) => ({ ok: false, reason });

function isMineralKey(k) {
  const id = Number(k);
  return Number.isInteger(id) && id > 0 && !!MATERIALS[id] && MATERIALS[id].price > 0;
}

export function sellPrice(matId) {
  if (typeof matId === 'string' && !/^\d+$/.test(matId)) return ITEMS[matId] ? ITEMS[matId].price : 0;
  const m = MATERIALS[Number(matId)];
  return m && m.price ? m.price : 0;
}

/** Current price of one unit as paid now (base x rate x surge x supply pressure; an active contract with units left replaces the surge, see contracts.js). */
// The museum sale bonus x(1 + bonus) is applied HERE and nowhere else (not in market.js: its history / reference prices stay plain).
export const unitPrice = (state, matId) => M.unitPrice(state, matId, contractDeal(state, matId)) * (1 + museumBonus(state));
/** Value of selling n units of a mineral in one batch (price falls while the batch is sold; the contract covers only its remaining units). */
export const quote = (state, matId, n) => r2(M.quote(state, matId, n, contractDeal(state, matId)) * (1 + museumBonus(state)));

/** Amount of an item over backpack + storage. */
export function haveItem(state, key) {
  return (state.backpack.items[key] || 0) + (state.storage.items[key] || 0);
}

function take(bag, key, n) {
  const have = bag.items[key] || 0;
  const used = Math.min(have, n);
  const left = Math.round((have - used) * 1000) / 1000;   // same precision as addItem
  if (left <= EPS) delete bag.items[key]; else bag.items[key] = left;
  return used;
}

/** Remove n of an item, from storage first (crafting rule) or backpack first. */
function takeAny(state, key, n, first = 'storage') {
  const order = first === 'storage' ? [state.storage, state.backpack] : [state.backpack, state.storage];
  let left = n;
  for (const bag of order) left -= take(bag, key, left);
}

function addTo(bag, key, n) { bag.items[key] = r2((bag.items[key] || 0) + n); }   // (callers move items already seen in the pack)

const bagOf = (state, source) => {
  if (source === 'backpack') return state.backpack;
  if (source === 'storage') return state.storage;
  throw new Error('economy: unknown source ' + source);
};

/** Sell up to n of a mineral from ONE source ('backpack' | 'storage'). Returns { sold, gained }. */
export function sell(state, source, matId, n = Infinity) {
  const bag = bagOf(state, source);
  if (!isMineralKey(matId) || !(n > 0)) return { sold: 0, gained: 0 };
  const used = Math.min(bag.items[matId] || 0, n);
  const gained = quote(state, matId, used);   // includes an active price contract (travelling merchant)
  take(bag, matId, used); M.addSupply(state, matId, used); consumeContract(state, matId, used);
  const sold = r2(used);
  state.money = r2(state.money + gained);
  if (source === 'backpack' && used > 0) onBackpackSale(state, [matId]);   // Lähde (Mythic rule): the sale grows a vein
  return { sold, gained };
}

/** Sell every mineral of ONE source (wood and rope are kept). Returns { sold, gained }. */
export function sellAll(state, source) {
  const bag = bagOf(state, source);
  let sold = 0, gained = 0;
  const soldIds = [];
  for (const k of Object.keys(bag.items)) {
    if (!isMineralKey(k)) continue;
    soldIds.push(Number(k));
    sold += bag.items[k]; gained += quote(state, k, bag.items[k]);   // per item to cents, like the labels (mineralStock)
    M.addSupply(state, k, bag.items[k]); consumeContract(state, k, bag.items[k]);
    delete bag.items[k];
  }
  gained = r2(gained);
  state.money = r2(state.money + gained);
  if (source === 'backpack' && sold > 0) onBackpackSale(state, soldIds);
  return { sold: r2(sold), gained };
}

/** Minerals held in one source: [{ matId, amount, price, value }] sorted by id. */
export function mineralStock(state, source) {
  const bag = bagOf(state, source);
  return Object.keys(bag.items).filter(isMineralKey).map(Number).sort((a, b) => a - b)
    .map((matId) => ({ matId, amount: r2(bag.items[matId]), price: r2(unitPrice(state, matId)), value: quote(state, matId, bag.items[matId]) }));
}

/** Today's cost of levels below the key-slot ladder (main lines 0-14, tool lines 0-4): unchanged since the 15-level ladder. null past them. */
function oldUpgradeCost(line, level) {
  const tl = TOOL_LINES[line];
  if (tl) {                                       // tool line: tier-3 formula (money base x 1.45^lvl, one mineral)
    if (tl.fresh || level >= 5) return null;
    return { money: Math.round(tl.base * Math.pow(T3_MONEY_GROWTH, level) / 10) * 10, mats: { [MAT_INDEX[tl.main]]: Math.max(1, Math.round(tl.n0 * Math.pow(T3_MAT_GROWTH, level))) } };
  }
  const def = LINES[line];
  if (!def || level >= MAX_LEVEL) return null;
  const tier = Math.min(2, tierOf(level));
  const lit = level - tier * 5;
  const td = def.tiers[tier];
  if (tier === 2) {
    const main = Math.max(1, Math.round(td.n0 * Math.pow(T3_MAT_GROWTH, lit)));
    const mats = { [MAT_INDEX[td.main]]: main };
    if (lit >= 2) mats[MAT_INDEX[td.second]] = Math.max(1, Math.ceil(main * td.secondFrac));
    return { money: Math.round(td.money * Math.pow(T3_MONEY_GROWTH, lit) / 10) * 10, mats };
  }
  const main = Math.max(1, Math.round(TIER_MAIN[tier] * Math.pow(1.32, lit)));
  const mats = { [MAT_INDEX[td.main]]: main };
  if (lit >= 2) mats[MAT_INDEX[td.second]] = Math.max(1, Math.round(main / 2));
  const money = Math.round(def.base * Math.pow(1.3, level));
  return { money, mats };
}

/** A key slot: { primary (mineral id), stage, V ($), options: [{ id, n, sub: 0 primary | 1.. same-class substitute | 'down' safety net }] }. */
function makeSlot(primary, stage, V, net, avoid) {
  return { primary: MAT_INDEX[primary], stage, V, options: optionsOf(primary, stage, net, avoid).map((o, j) => ({ id: o.i, n: amountOf(o, V), sub: j === 0 ? 0 : o.k > 1 ? 'down' : j })) };
}
/** Band of the purchase level -> level+1 past the old ladder: { bi (band index inside the line), lit (step inside it), step, bulk, ms (milestone factor of amounts) }. */
export function bandOf(line, level) {
  const off = level - slotStart(line), bi = Math.floor(off / 5), lit = off % 5, steps = STEPS[line], bulks = BULK[line];
  return { bi, lit, step: steps[Math.min(bi, steps.length - 1)], bulk: bulks[Math.min(bi, bulks.length - 1)], ms: MILESTONES.includes(level + 1) && maxLevelOf(line) >= 30 ? 1.5 : 1 };
}
/** The cost of one purchase on the 50-level ladder (level >= slotStart): money, one bulk mineral (none in the early bands) and a key slot (level 50 of four lines: also a diamond slot). */
function slotCost(line, level) {
  const tl = TOOL_LINES[line], main = !!LINES[line];
  const milestone = MILESTONES.includes(level + 1);
  const money = main ? T4_MONEY[line] * Math.pow(T4_GROWTH, level - MAX_LEVEL) * (milestone && maxLevelOf(line) >= 30 ? 1.5 : 1)
    : tl.fresh ? tl.base * Math.pow(tl.growth, level) : tl.tail.money * Math.pow(tl.tail.growth, level - 5) * (milestone ? 1.5 : 1);
  const b = bandOf(line, level), g = Math.pow(1.08, b.lit) * b.ms, bulkMat = MATERIALS[MAT_INDEX[b.bulk]];
  // early bands carry NO bulk: today's tiers 1-2 already eat the Common stone then (the sim: chalk / gravel bulk blocked 40-45 % of the waiting time)
  const mats = b.step.stage === 'early' ? {} : { [MAT_INDEX[b.bulk]]: nice(BULK_N[bulkMat.rarity] * Math.pow(1.1, Math.max(0, b.step.band - 4)) * g) };
  const slots = [makeSlot(b.step.key, b.step.stage, b.step.V * g, !!b.step.net, MAT_INDEX[b.bulk])];   // the net never repeats the band's bulk mineral
  if (level + 1 === maxLevelOf(line) && level + 1 === 50 && LEGEND[line]) slots.push(makeSlot(LEGEND[line], 'late', LEGEND_V, true, -1));   // the only Legendary: always with the Epic net
  return { money: Math.round(money / 10) * 10, mats, slots, stage: b.step.stage, band: slotStart(line) + 1 + 5 * b.bi };
}
/** Mestaripaja line cost of level -> level+1: money base x growth^lvl (to 10 $) and its minerals n0 x growth^lvl (rounded, at least 1). No key slots. */
function workshopCost(line, level) {
  const d = WORKSHOP_LINES[line], mats = {};
  for (const m of d.mats) mats[MAT_INDEX[m.id]] = Math.max(1, Math.round(m.n0 * Math.pow(m.growth, level)));
  return { money: Math.round(d.base * Math.pow(d.growth, level) / 10) * 10, mats, slots: [], workshop: true };
}
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
let TABLE = null;
/** Every purchase of every line: { line: [cost of level 0 -> 1, 1 -> 2, ...] } (built once, frozen). cost = { money, mats: { matId: n } (bulk), slots: [slot], stage?, band? }.
 *  Levels below the key-slot ladder are today's costs with slots: []. */
export function upgradeTable() {
  if (TABLE) return TABLE;
  const out = {};
  for (const line of ALL_LINES) {
    const rows = [], max = maxLevelOf(line), start = slotStart(line);
    for (let lv = 0; lv < max; lv++) {
      if (lv < start) { const c = oldUpgradeCost(line, lv); rows.push({ money: c.money, mats: c.mats, slots: [] }); } else rows.push(slotCost(line, lv));
    }
    out[line] = rows;
  }
  for (const line of WORKSHOP_ORDER) { const rows = []; for (let lv = 0; lv < WORKSHOP_LINES[line].maxLevel; lv++) rows.push(workshopCost(line, lv)); out[line] = rows; }   // Mestaripaja (chunk 10)
  return (TABLE = deepFreeze(out));
}
/** Cost of going from `level` to level+1: { money, mats, slots }. null at the line's maximum. The object is shared and frozen. */
export function upgradeCost(line, level) {
  const rows = upgradeTable()[line];
  return rows && Number.isInteger(level) && level >= 0 && level < rows.length ? rows[level] : null;
}
/** The option of a key slot the shop takes by default: the first one in list order that `have(matId)` pays in full. Returns its index, -1 when none is payable. */
export const autoPick = (slot, have) => slot.options.findIndex((o) => have(o.id) + EPS >= o.n);
/** Pick plan of one purchase: the bulk minerals are committed first, then slot by slot (a mineral two slots both want is counted twice).
 *  wanted[j] = an option index the player chose for slot j (null / undefined = the default order); `soft` falls back to the default when the wanted option is not payable.
 *  Returns { picks: [index | -1], payable: [[bool per option]], ok, bad } (ok = every slot has a payable pick and no wanted index is out of range; bad = a wanted index is out of range). */
export function planPicks(state, cost, wanted = [], soft = false) {
  const used = {};
  for (const [id, n] of Object.entries(cost.mats)) used[id] = n;
  const left = (id) => haveItem(state, id) - (used[id] || 0);
  const picks = [], payable = [];
  let ok = true, bad = false;
  cost.slots.forEach((sl, j) => {
    payable[j] = sl.options.map((o) => left(o.id) + EPS >= o.n);
    let k = wanted[j];
    if (k != null && !(Number.isInteger(k) && k >= 0 && k < sl.options.length)) { k = null; ok = false; bad = true; }
    if (k != null && !payable[j][k] && soft) k = null;
    if (k == null) k = payable[j].indexOf(true);
    picks[j] = k;
    if (k < 0 || !payable[j][k]) ok = false; else used[sl.options[k].id] = (used[sl.options[k].id] || 0) + sl.options[k].n;
  });
  return { picks, payable, ok, bad };
}

/** Does the player own what the line belongs to? The scanner line needs the gadget, the elevator line a kit (or a level already bought: the kit is refunded by a new mine). */
export function lineOwned(state, line) {
  const tl = TOOL_LINES[line];
  if (!tl) return !!LINES[line];
  if (tl.tool === 'scanner') return ownsGadget(state, 'scanner');
  if (tl.tool === 'elevator') return ownedElevators(state) >= 1 || (state.player.upgrades[line] || 0) > 0;
  return ownsTool(state, tl.tool);
}

/** Mestaripaja: the lines opened so far, in the fixed order (one per claimed workshop, state.map.workshops). */
export const workshopLinesOpen = (state) => WORKSHOP_ORDER.slice(0, Math.min(WORKSHOP_ORDER.length, ((state.map && state.map.workshops) || []).length));
export const workshopLineOpen = (state, line) => workshopLinesOpen(state).includes(line);

/** Tier 3 is open once at least one phase-1 mineral has been claimed on the map. */
export function tier3Unlocked(state) {
  const have = new Set(unlockedFor((state.map && state.map.claims) || []));
  return PHASE1_UNLOCK.some((id) => have.has(MAT_INDEX[id]));
}

/** Can the next level of `line` be bought? picks[j] = the option index chosen for key slot j (default: the first payable one). { ok, cost, picks } or { ok: false, reason: 'max' | 'notOwned' | 'locked' | 'money' | 'mats' | 'pick', cost }. */
export function canBuyUpgrade(state, line, picks = []) {
  const level = state.player.upgrades[line] || 0;
  const cost = upgradeCost(line, level);
  if (!cost) return fail('max');
  if (TOOL_LINES[line] && !lineOwned(state, line)) return { ok: false, reason: 'notOwned', cost };
  if (WORKSHOP_LINES[line] && !workshopLineOpen(state, line)) return { ok: false, reason: 'workshop', cost };
  if (LINES[line] && level >= TIER3_START && level < MAX_LEVEL && !tier3Unlocked(state)) return { ok: false, reason: 'locked', cost };
  if (state.money + EPS < cost.money) return { ok: false, reason: 'money', cost };
  const plan = planPicks(state, cost, picks);
  if (!plan.ok) return { ok: false, reason: plan.bad ? 'pick' : 'mats', cost };
  for (const [id, n] of Object.entries(cost.mats)) if (haveItem(state, id) + EPS < n) return { ok: false, reason: 'mats', cost };
  return { ok: true, cost, picks: plan.picks };
}

export function buyUpgrade(state, line, picks = []) {
  const c = canBuyUpgrade(state, line, picks);
  if (!c.ok) return c;
  spend(state, c.cost.money, 'upgrade:' + line);
  for (const [id, n] of Object.entries(c.cost.mats)) takeAny(state, id, n, 'storage');
  c.cost.slots.forEach((sl, j) => takeAny(state, sl.options[c.picks[j]].id, sl.options[c.picks[j]].n, 'storage'));   // ONE mineral per slot, storage first, never below 0
  state.player.upgrades[line] = (state.player.upgrades[line] || 0) + 1;
  return { ok: true, level: state.player.upgrades[line], picks: c.picks };
}

/** Shift+click: buy levels of `line` until one is not payable. prefer[j] = the mineral id the player chose for slot j: used while it can pay, then the default order.
 *  Returns { ok (at least one bought), bought, level, reason (why it stopped: 'max' | 'money' | 'mats' ...) }. */
export function buyUpgradesMax(state, line, prefer = []) {
  let bought = 0, last = null;
  for (let guard = 0; guard < 60; guard++) {
    const level = state.player.upgrades[line] || 0, cost = upgradeCost(line, level);
    if (!cost) { last = fail('max'); break; }
    const wanted = cost.slots.map((sl, j) => { const k = sl.options.findIndex((o) => o.id === prefer[j]); return k >= 0 ? k : null; });
    const gate = canBuyUpgrade(state, line, []);                 // money / locks first, so the reason is the real one
    if (!gate.ok) { last = gate; break; }
    const plan = planPicks(state, cost, wanted, true);
    last = buyUpgrade(state, line, plan.picks);
    if (!last.ok) break;
    bought++;
  }
  const reason = last && last.ok === false ? last.reason : null;
  return { ok: bought > 0, bought, level: state.player.upgrades[line] || 0, reason, short: reason ? upgradeShortage(state, line) : null };
}
/** What the NEXT level of `line` lacks: { money } (missing $), { id, n } (missing amount of a mineral / item; for a choice slot the first option) or null (nothing, or maxed). */
export function upgradeShortage(state, line) {
  const cost = upgradeCost(line, state.player.upgrades[line] || 0);
  if (!cost) return null;
  if (state.money + EPS < cost.money) return { money: Math.ceil(cost.money - state.money) };
  for (const [id, n] of Object.entries(cost.mats)) if (haveItem(state, id) + EPS < n) return { id, n: Math.ceil(n - haveItem(state, id) - 1e-9) };
  for (const sl of cost.slots) {
    if (sl.options.some((o) => haveItem(state, o.id) + EPS >= o.n)) continue;
    const o = sl.options[0]; return { id: o.id, n: Math.ceil(o.n - haveItem(state, o.id) - 1e-9) };
  }
  return null;
}

export function buySteps(state, packs = 1) {
  const cost = STEP_PRICE * STEPS_PER_PACK * packs;
  if (!(packs >= 1)) return fail('count');
  if (state.money + EPS < cost) return fail('money');
  spend(state, cost, 'steps');
  state.player.steps += STEPS_PER_PACK * packs;
  return { ok: true, steps: STEPS_PER_PACK * packs, cost };
}

function buyItem(state, key, price, n) {
  if (!(n >= 1)) return fail('count');
  const cost = price * n;
  if (state.money + EPS < cost) return fail('money');
  spend(state, cost, 'item:' + key);
  addTo(state.storage, key, n);
  return { ok: true, cost };
}
export const buyWood = (state, n = 1) => buyItem(state, 'wood', WOOD_PRICE, n);
export const buyRope = (state, n = 1) => buyItem(state, 'rope', ROPE_PRICE, n);

export function maxBeacons(state) {
  return state.player.relics.includes('twinBeacon') ? 2 : 1;
}

export function buyBeacon(state) {
  const b = state.player.beacons;
  if (b.owned >= maxBeacons(state)) return fail('max');
  if (state.money + EPS < BEACON_PRICE) return fail('money');
  spend(state, BEACON_PRICE, 'beacon');
  b.owned += 1;
  return { ok: true, owned: b.owned };
}

// ---- elevator kit: 1 500 $ + 15 iron + 10 copper, one per mine. Placed rails / cabin are state.mine.elevator.
export const ownedElevators = (state) => (state.player.elevator && state.player.elevator.owned) || 0;
export function canBuyElevator(state) {
  if (ownedElevators(state) >= 1) return fail('max');
  if (state.money + EPS < ELEVATOR_PRICE.money) return fail('money');
  if (haveItem(state, MAT_INDEX.iron) + EPS < ELEVATOR_PRICE.iron || haveItem(state, MAT_INDEX.copper) + EPS < ELEVATOR_PRICE.copper) return fail('mats');
  return { ok: true, cost: ELEVATOR_PRICE };
}
export function buyElevator(state) {
  const c = canBuyElevator(state);
  if (!c.ok) return c;
  spend(state, ELEVATOR_PRICE.money, 'elevator');
  takeAny(state, MAT_INDEX.iron, ELEVATOR_PRICE.iron, 'storage');
  takeAny(state, MAT_INDEX.copper, ELEVATOR_PRICE.copper, 'storage');
  if (!state.player.elevator) state.player.elevator = { owned: 0, chest: 0 };
  state.player.elevator.owned = 1;
  return { ok: true, owned: 1 };
}

// ---- elevator chest: 10 000 $ + 20 iron + 10 tin + 4 silver, needs the kit, one per mine. While riding the cabin, storeMinerals sends the backpack's minerals to the storage.
export const hasElevChest = (state) => !!(state.player.elevator && state.player.elevator.owned >= 1 && state.player.elevator.chest === 1);
export function canBuyElevChest(state) {
  const P = ELEV_CHEST_PRICE;
  if (ownedElevators(state) < 1) return fail('needKit');
  if (hasElevChest(state)) return fail('max');
  if (state.money + EPS < P.money) return fail('money');
  if (haveItem(state, MAT_INDEX.iron) + EPS < P.iron || haveItem(state, MAT_INDEX.tin) + EPS < P.tin || haveItem(state, MAT_INDEX.silver) + EPS < P.silver) return fail('mats');
  return { ok: true, cost: P };
}
export function buyElevChest(state) {
  const c = canBuyElevChest(state);
  if (!c.ok) return c;
  const P = ELEV_CHEST_PRICE;
  spend(state, P.money, 'elevChest');
  takeAny(state, MAT_INDEX.iron, P.iron, 'storage');
  takeAny(state, MAT_INDEX.tin, P.tin, 'storage');
  takeAny(state, MAT_INDEX.silver, P.silver, 'storage');
  state.player.elevator.chest = 1;
  return { ok: true, chest: 1 };
}
/** Elevator chest: move ONLY the backpack's minerals to the storage (wood, rope, dynamite and tools stay). Needs the chest; the caller checks that the player rides the cabin.
 *  Returns { ok, n, value } (value = sell value at the current prices, nothing is sold) or { ok: false, reason: 'noChest' | 'empty' }. */
export function storeMinerals(state) {
  if (!hasElevChest(state)) return fail('noChest');
  let n = 0, value = 0;
  for (const k of Object.keys(state.backpack.items)) {
    const a = state.backpack.items[k];
    if (!isMineralKey(k) || !(a > 0)) continue;
    n += a; value += quote(state, k, a);
    addTo(state.storage, k, a);
    delete state.backpack.items[k];
  }
  if (!(n > 0)) return fail('empty');
  return { ok: true, n: r2(n), value: r2(value) };
}
/** Money a new mine gives back for the kits and beacons owned (the iron and copper are not refunded). */
export const refundMoney = (state) => state.player.beacons.owned * BEACON_PRICE + ownedElevators(state) * ELEVATOR_PRICE.money + (hasElevChest(state) ? ELEV_CHEST_PRICE.money : 0);

/** Called when a new mine is generated: refunds beacons, the elevator kit (money only) and 50 % of built wood. Mutates state. Idempotent. */
export function newMineRefund(state) {
  const b = state.player.beacons;
  const money = refundMoney(state);
  if (state.player.elevator) { state.player.elevator.owned = 0; state.player.elevator.chest = 0; }
  state.mine.elevator = null;
  const wood = Math.floor((state.mine.built || 0) / 2);
  state.money = r2(state.money + money);
  if (wood > 0) addTo(state.storage, 'wood', wood);
  b.owned = 0; b.placed = [];
  state.mine.built = 0;
  return { money, wood };
}

/** Move backpack minerals + wood/rope into the storage chest. */
export function storeAll(state) {
  for (const k of Object.keys(state.backpack.items)) {
    addTo(state.storage, k, state.backpack.items[k]);
    delete state.backpack.items[k];
  }
}

/** Move ONE kind of item (a mineral id) from the backpack to the storage chest. Returns the amount moved. */
export function storeOne(state, matId) {
  const have = state.backpack.items[matId] || 0;
  if (!(have > 0)) return 0;
  addTo(state.storage, matId, have);
  delete state.backpack.items[matId];
  return r2(have);
}

/** Move storage minerals back to the backpack, most valuable first, as far as capacity allows. Returns the amount moved. */
export function takeFromStorage(state) {
  const keys = Object.keys(state.storage.items).filter(isMineralKey).sort((a, b) => sellPrice(b) - sellPrice(a));
  let moved = 0;
  for (const k of keys) {
    const room = freeWeight(state, k);                      // Rare+ minerals see the Jalokivitasku pouch too (the weight is re-read per kind, so nothing counts twice)
    const uw = stackWeight(state, k, 1);
    const want = state.storage.items[k];
    // Partial moves are cut to 0.01 units so the weight never exceeds capacity
    const n = uw > 0 ? Math.min(want, Math.floor(room / uw * 100 + 1e-6) / 100) : want;
    if (n <= 0) continue;
    take(state.storage, k, n); addTo(state.backpack, k, n);
    moved += n;
  }
  return r2(moved);
}

// ---- tools (Työkalut shelf): bought once, they go to the first free hotbar slot (a full bar leaves them in the inventory's tool list)
/** Jackhammer waits for the same phase-1 claim as tier 3. */
export function toolGateOpen(state, id) { return id !== 'jackhammer' || tier3Unlocked(state); }
export function canBuyTool(state, id) {
  if (!BUYABLE_TOOLS.includes(id)) return fail('unknown');
  if (ownsTool(state, id)) return fail('owned');
  if (!toolGateOpen(state, id)) return fail('locked');
  if (state.money + EPS < TOOL_PRICES[id]) return fail('money');
  return { ok: true, cost: TOOL_PRICES[id] };
}
export function buyTool(state, id) {
  const c = canBuyTool(state, id);
  if (!c.ok) return c;
  spend(state, c.cost, 'tool:' + id);
  if (!Array.isArray(state.player.owned)) state.player.owned = [];
  state.player.owned.push(id);
  const hb = state.player.hotbar, slot = hb.indexOf(null);
  if (slot >= 0) hb[slot] = id;
  return { ok: true, slot };
}
// ---- gadgets (Etsintäskanneri): bought once on the same shelf, no hotbar slot
export function canBuyGadget(state, id) {
  if (!GADGETS.includes(id)) return fail('unknown');
  if (ownsGadget(state, id)) return fail('owned');
  if (state.money + EPS < GADGET_PRICES[id]) return fail('money');
  const mats = GADGET_MATS[id] || {};
  for (const [m, n] of Object.entries(mats)) if (haveItem(state, m) + EPS < n) return fail('mats');
  return { ok: true, cost: GADGET_PRICES[id], mats };
}
export function buyGadget(state, id) {
  const c = canBuyGadget(state, id);
  if (!c.ok) return c;
  spend(state, c.cost, 'gadget:' + id);
  for (const [m, n] of Object.entries(c.mats)) takeAny(state, m, n, 'storage');
  if (!state.player.gadgets || typeof state.player.gadgets !== 'object') state.player.gadgets = {};
  state.player.gadgets[id] = true;
  return { ok: true };
}
// ---- dynamite sticks: an item like rope (storage first, then backpack), weight 0.3, never sold. Only the owner of the blasting kit may buy them.
export const stickCount = (state) => Math.floor(haveItem(state, 'dynamite') + 1e-9);
export function canBuySticks(state, n = 1) {
  if (!(n >= 1) || !Number.isInteger(n)) return fail('count');
  if (!ownsTool(state, 'dynamite')) return fail('noKit');
  if (state.money + EPS < STICK_PRICE * n) return fail('money');
  return { ok: true, cost: STICK_PRICE * n };
}
export function buySticks(state, n = 1) {
  const c = canBuySticks(state, n);
  if (!c.ok) return c;
  spend(state, c.cost, 'item:dynamite');
  addTo(state.storage, 'dynamite', n);
  return { ok: true, cost: c.cost, sticks: stickCount(state) };
}
/** Upgrade lines the shop shows: the four base lines, plus the lines of each tool the player owns. */
export function visibleLines(state) {
  return [...Object.keys(LINES), ...Object.keys(TOOL_LINES).filter((l) => lineOwned(state, l))];
}
