// What a NEW mine pins from the map choices (phase 4.5 chunk 4): zones, width, boosts (collection bonus + Puhdas), the active deposits, the pipe roll and the chamber.
// Pure state edits, no generation: main.js regenerate() calls pinNewMine() and then builds the terrain (and gives the ancient map back with giveBackMap when that fails).
import { GEN_VERSION, needsUnlock } from '../../mine/model/gen.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { sanitizeBiome, sanitizeZones } from '../../mine/data/biomes.js';
import { newMineWidth, newMineWidth6 } from '../../shared/state.js';
import { boostsFor, unlockedForMine, activeClaims, featuresFor, featuresForV6, zonesFor, planChamber, mineDepth } from './claims.js';
import { depositPlanFor, pinBoosts } from './quality.js';

/**
 * Pin the next mine into state.mine. opts (debug panel): biome (an old-style one-biome mine), all (every mineral unlocked), dev6 / zones (the v6 dev mine), features, chamber.
 * Returns { usedMap } - true when an ancient map was used up (give it back with giveBackMap if the terrain cannot be built).
 */
export function pinNewMine(state, seed, opts = {}) {
  state.mine.seed = seed >>> 0; state.mine.built = 0; state.mine.lodesSeen = [];   // a new mine: no lode has been met yet
  state.mine.faults = true;   // fault seams (chunk 12): every mine made from now on has them (pinned; older mines keep false)
  const act = activeClaims(state);   // minerals switched off on the map's side panel stay out of the new mine
  const oneBiome = opts.biome && !opts.dev6 && opts.biome !== 'home' ? opts.biome : null;
  const v6 = GEN_VERSION >= 6 && !oneBiome;
  state.mine.biome = sanitizeBiome(oneBiome || 'home');
  const zl = v6 ? sanitizeZones(Array.isArray(opts.zones) ? opts.zones : zonesFor(state)) : undefined;   // v6: home rock plus the zones switched on (canonical order)
  state.mine.zones = v6 ? zl : [];
  state.mine.width = v6 ? newMineWidth6() : newMineWidth();   // a new mine is wide on desktop; existing mines keep their width (saved in state.mine.width)
  state.mine.genVersion = v6 ? GEN_VERSION : 5; state.mine.dev6 = !!opts.dev6;
  const plan = v6 && !opts.dev6 ? depositPlanFor(state) : {};   // what the active deposits give: pinned for the life of this mine (swapping them later changes only the next mine)
  state.mine.deposits = plan;
  delete state.mine.lahde;   // Lähde's veins-grown counter and clock belong to one mine (chunk 6b)
  state.mine.boosts = v6 ? pinBoosts(boostsFor(act, 6, state), plan) : boostsFor(act, 5, state);   // v6: the collection bonus (amount) plus Puhdas (yield)
  state.mine.unlocked = opts.all ? MATERIALS.map((m, i) => i).filter((i) => i && needsUnlock(i) && MATERIALS[i].cls !== 'base') : unlockedForMine(act, state.mine.biome, state.mine.zones);
  state.mine.features = opts.features || (v6 && !opts.dev6 ? featuresForV6(state, state.mine.seed, zl) : featuresFor(state));   // geodes / pipes (v6: the 35 % roll per pipe find)
  state.player.beacons.placed = []; state.mine.elevator = null;   // a new mine has no shaft (newMineRefund already paid the kit back)
  // treasure chamber: a held ancient map is used up only when the player switched it on (opts.chamber = debug override: {x, y} or null)
  let usedMap = false;
  if (opts.chamber !== undefined) state.mine.chamber = opts.chamber ? { x: opts.chamber.x, y: opts.chamber.y, opened: false, d: mineDepth(state) } : null;
  else { const before = state.map.ancientMaps | 0; state.mine.chamber = planChamber(state); usedMap = (state.map.ancientMaps | 0) < before; }
  return { usedMap };
}
/** The mine could not be built: the ancient map comes back and stays switched on. */
export function giveBackMap(state) { state.map.ancientMaps = (state.map.ancientMaps | 0) + 1; state.map.useAncient = true; state.mine.chamber = null; }

/**
 * Everything a new mine changes in the save before its terrain exists (newMineRefund, refundCharges, pinNewMine, the ancient map): taken BEFORE the refund, so a failed build
 * can put the player back exactly where they were (restoreNewMine). A deep copy of plain data; the live mine's charges array is kept by reference.
 */
export function snapshotNewMine(state, mine = null) {
  const copy = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
  return { mine: copy(state.mine), beacons: copy(state.player.beacons), elevator: copy(state.player.elevator), money: state.money, storage: copy(state.storage), backpack: copy(state.backpack),
    ancientMaps: state.map.ancientMaps, useAncient: state.map.useAncient, hadElevator: 'elevator' in state.player, charges: mine && mine.charges ? mine.charges : null };
}
/** Put the state back as snapshotNewMine saw it (the old terrain was never replaced when the build failed). */
export function restoreNewMine(state, snap, mine = null) {
  const into = (obj, src) => { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, src); };   // in place: views hold references to these objects
  into(state.mine, snap.mine); into(state.player.beacons, snap.beacons); into(state.storage, snap.storage); into(state.backpack, snap.backpack);
  if (snap.hadElevator && state.player.elevator) into(state.player.elevator, snap.elevator); else if (snap.hadElevator) state.player.elevator = snap.elevator; else delete state.player.elevator;
  state.money = snap.money;
  state.map.ancientMaps = snap.ancientMaps; state.map.useAncient = snap.useAncient;
  if (mine && snap.charges) mine.charges = snap.charges;
}
