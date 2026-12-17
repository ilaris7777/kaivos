// Treasure chests (pure, seeded, DOM-free). Shared by the ancient map's treasure chamber (chunk 5), the abandoned mine's vault (chunk 7) and the event prize (phase 5 chunk 11).
// The loot of a chest is a pure function of (kind, seed, depth / distance, what the player has unlocked or seen): the same chest always pays the same.
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { TREASURE, CHAMBER } from '../data/features.js';
import { mulberry32 } from '../../shared/rng.js';
import { unlockedFor } from '../../map/model/claims.js';
import { isKnown, markSeen } from '../../shop/model/museum.js';
import { RELICS } from '../../map/data/relics.js';
import { bus } from '../../shared/bus.js';
import { CHEST_EFFECT } from '../../map/data/quality.js';
import { chestMoneyMul, chestGems, chestHasVeinMap } from '../../map/model/quality.js';
import { gearHeld, grantGear, veinMapTarget, revealHex, GEAR_KINDS } from '../../map/model/gear.js';
import { GEAR_RULES } from '../data/features.js';

const SALT_LOOT = 0x7ea5, SALT_GEAR = 0x6ea7;
const r10 = (v) => Math.round(v / 10) * 10;
const kindSalt = (kind) => (kind === 'abandoned' ? 0x55 : kind === 'event' ? 0xe7 : 0);   // own loot streams per chest kind (the chamber's and the vault's never change)

/** Rare / Epic gems the player may be paid in: unlocked on the map or seen / held (Legendary never; Ancient Stone is a stone, not a gem). In material order. */
export function lootGems(state) {
  const unl = new Set(unlockedFor((state.map && state.map.claims) || []).concat(((state.mine && state.mine.unlocked) || []).map(Number)));
  const out = [];
  MATERIALS.forEach((m, i) => { if (i && m.cls === 'gem' && (m.rarity === 'Rare' || m.rarity === 'Epic') && (unl.has(i) || isKnown(state, i))) out.push(i); });
  return out.length ? out : [MAT_INDEX[TREASURE.fallbackGem]];
}

/**
 * Loot of one chest: { money, gems: [{ mat, n }], relic: id | null } and, for a chest with a pinned quality tier, `tier`, `gear` ({ kind, tier } | null) and `veinMap` ({ q, r, mat, tier } | null, only Legendary / Mythic).
 * kind 'chamber': money 1500-4000 x (depthM / 50), 1-2 units of one gem. kind 'abandoned' (chunk 7): money 1200-3600 (0.42; was 2000-6000) x max(1, (1 + dist / 12) / 2), 1-3 units, 25 % chance of a relic the player does not own.
 * `scale` (event only, 0..1): the early-slot ramp of the event (genEvent.eventScale), multiplies the money. `seed` = the mine seed (chamber) or the hex hash (abandoned). `tier` (1..6, phase 4.5 chunk 7): money x1.1..x3, +0..3 gem units, the gear chance by tier (T2 only from a chamber in a mine of 150 m or more, T3 only from
 * a vault at distance 16+ or a chamber of 300 m or more) and the Suonikartta. No tier (0 / undefined: a chest made before quality) pays exactly the old formula and draws nothing extra.
 */
export function lootFor(state, { kind = 'chamber', seed = 1, depthM = 50, dist = 0, tier = 0, scale = 1 } = {}) {
  const T = TREASURE[kind] || TREASURE.chamber, rng = mulberry32((seed ^ Math.imul(SALT_LOOT, 0x9E3779B1) ^ kindSalt(kind)) >>> 0);
  const base = T.money[0] + rng() * (T.money[1] - T.money[0]);
  const evScale = Number.isFinite(scale) && scale > 0 ? Math.min(1, scale) : 1;   // an event prize of an early slot (EVENT.RAMP, 0.42 balance): money only
  scale = kind === 'event' ? evScale : kind === 'abandoned' ? Math.max(1, (1 + dist / T.distRef) / 2) : Math.max(0.2, depthM / T.depthRef);
  const gems = lootGems(state), nGem = T.gems[0] + Math.floor(rng() * (T.gems[1] - T.gems[0] + 1));
  const mat = gems[Math.floor(rng() * gems.length) % gems.length], relicRoll = rng(), relicPick = rng();
  let relic = null;
  if (T.relic) {
    const free = RELICS.filter((r) => !(state.player.relics || []).includes(r.id));
    if (relicRoll < T.relic && free.length) relic = free[Math.floor(relicPick * free.length) % free.length].id;
  }
  tier = Number.isFinite(tier) ? Math.min(CHEST_EFFECT.money.length - 1, Math.max(0, Math.floor(tier))) : 0;
  if (!tier) return { money: r10(base * scale), gems: [{ mat, n: nGem }], relic };
  const out = { money: r10(base * scale * chestMoneyMul(tier)), gems: [{ mat, n: nGem + chestGems(tier) }], relic, tier, gear: chestGear(state, { kind, seed, depthM, dist, tier }), veinMap: null };
  if (chestHasVeinMap(tier)) {
    out.veinMap = veinMapTarget(state);
    if (!out.veinMap) out.gems[0].n += 1;   // nothing left to reveal: one more gem instead
  }
  return out;
}

/** Which gear piece a tiered chest holds: { kind, tier } or null. Own rng stream (the old draws never change). T3 first (vault d >= 16: max(table chance, GEAR_RULES.vaultT3Floor = 50 %); chamber >= 300 m: 30 % of it, about 15 % overall), then T2 (chamber in a mine of 150 m or more). Never a piece the player already has. */
export function chestGear(state, { kind, seed, depthM = 0, dist = 0, tier }) {
  const rng = mulberry32((seed ^ Math.imul(SALT_GEAR, 0x9E3779B1) ^ kindSalt(kind)) >>> 0);
  const rT3 = rng(), rT2 = rng(), rKind = rng();
  const t3ok = kind === 'event' ? false : kind === 'abandoned' ? dist >= GEAR_RULES.vaultT3MinD : depthM >= GEAR_RULES.chamberT3MinM, t2ok = (kind === 'chamber' && depthM >= GEAR_RULES.chamberT2MinM) || kind === 'event';   // an event prize: T2 only, by its tier (Harvinainen 30 %, Eeppinen 60 %, Legendaarinen 90 %)
  const t3p = (kind === 'abandoned' ? (tier > 0 ? Math.max((CHEST_EFFECT.gearT3[tier] || 0) / 100, GEAR_RULES.vaultT3Floor) : 0) : (CHEST_EFFECT.gearT3[tier] || 0) / 100 * GEAR_RULES.chamberT3Share), t2p = (CHEST_EFFECT.gearT2[tier] || 0) / 100;
  const pt = t3ok && rT3 < t3p ? 3 : t2ok && rT2 < t2p ? 2 : 0;
  if (!pt) return null;
  const order = gearHeld(state, 'heat') < gearHeld(state, 'cold') ? GEAR_KINDS : gearHeld(state, 'heat') > gearHeld(state, 'cold') ? GEAR_KINDS.slice().reverse() : (rKind < 0.5 ? GEAR_KINDS : GEAR_KINDS.slice().reverse());   // the kind the player lacks most
  const k = order.find((x) => gearHeld(state, x) < pt);
  return k ? { kind: k, tier: pt } : null;
}

/** Pay a loot: money, the gems straight into the backpack (light, so even over capacity), the relic. Marks the gems as seen. Pure state change (no events). */
export function payLoot(state, loot) {
  state.money += loot.money;
  for (const g of loot.gems) {
    const k = String(g.mat);
    state.backpack.items[k] = Math.round(((state.backpack.items[k] || 0) + g.n) * 1000) / 1000;
    markSeen(state, g.mat);
  }
  if (loot.relic && !state.player.relics.includes(loot.relic)) state.player.relics.push(loot.relic);
  if (loot.gear) loot.gearGot = grantGear(state, loot.gear.kind, loot.gear.tier);          // a tier never goes down
  if (loot.veinMap) revealHex(state, loot.veinMap.q, loot.veinMap.r);                      // Suonikartta: the deposit shows on the hex map
  return loot;
}

// ---------- the treasure chamber ----------
/** Chest geometry of a chamber {x, y}: footprint cells [x0, x1) x [y0, y1) (air, protected) on the room floor, and the ancient floor cells under it. */
export function chestRect(ch) {
  const rx0 = ch.x - CHAMBER.ROOM_W / 2, floorY = ch.y + CHAMBER.ROOM_H / 2;          // floorY = first shell row under the room
  const x0 = Math.round(ch.x - CHAMBER.CHEST_W / 2), y1 = floorY;
  return { x0, x1: x0 + CHAMBER.CHEST_W, y0: y1 - CHAMBER.CHEST_H, y1, rx0 };
}
/** Is the player close enough to a chest footprint rect {x0, x1, y0, y1} (chestRect of a chamber, the vault of chunk 7) to open it? */
export function nearChest(mine, rect) {
  if (!rect || !mine || !mine.player) return false;
  const p = mine.player;
  return p.x > rect.x0 - 5 && p.x < rect.x1 + 5 && p.y > rect.y0 - 2 && p.y < rect.y1 + 2.5;
}
/** Is the player close enough to the unopened chamber chest? */
export function nearTreasure(mine, chamber) { return !!chamber && !chamber.opened && nearChest(mine, chamber && chestRect(chamber)); }
/**
 * Open any chest once: loot = lootFor(state, { kind, seed, depthM | dist }), paid through payLoot; `isOpened()` guards, `markOpened()` records it in the caller's state.
 * Returns { ok, loot } or { ok: false, reason: 'opened' }. Event: 'treasure' (the loot card lists the gems, so there is no separate pickup popup).
 */
export function openChest(state, { kind = 'chamber', seed = 1, depthM = 50, dist = 0, tier = 0, scale = 1, isOpened = () => false, markOpened = () => {} } = {}) {
  if (isOpened()) return { ok: false, reason: 'opened' };
  const loot = lootFor(state, { kind, seed, depthM, dist, tier, scale });
  markOpened();
  payLoot(state, loot);
  bus.emit('treasure', { loot, kind });
  if (loot.gearGot && loot.gearGot.upgraded) bus.emit('gear', { kind: loot.gearGot.kind, tier: loot.gearGot.tier, from: 'chest' });
  return { ok: true, loot };
}
/** Open the chamber chest: pays the loot once (chamber.opened), returns { ok, loot } or { ok: false, reason: 'none' | 'opened' }. The loot depth is the one pinned when the chamber was planned (chamber.d), never the current depth. */
export function openChamber(state, mine) {
  const ch = state.mine.chamber;
  if (!ch) return { ok: false, reason: 'none' };
  return openChest(state, { kind: 'chamber', seed: state.mine.seed, depthM: ch.d, tier: ch.tier | 0, isOpened: () => ch.opened, markOpened: () => { ch.opened = true; if (mine) mine.treasureOpened = true; } });
}

/** The HUD hint of an unopened chamber: { depth: ~metres (rounded to 5), side: 'west' | 'east' | null (null when within ~10 cells of the player's column) }. null once opened. */
export function chamberHint(chamber, mine, surfaceRow = 24) {
  if (!chamber || chamber.opened) return null;
  const R = CHAMBER.HINT_ROUND_M, depth = Math.max(R, Math.round((chamber.y - surfaceRow) / 4 / R) * R);
  const dx = mine && mine.player ? chamber.x - mine.player.x : 0;
  return { depth, side: Math.abs(dx) < 10 ? null : dx < 0 ? 'west' : 'east' };
}
