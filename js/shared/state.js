// Fresh game state. Plain JSON only: this is exactly what gets saved.
import { hash32 } from './rng.js';
import { isTouch } from './device.js';
import { createMarket } from '../shop/model/market.js';
import { createOrders } from '../shop/model/orders.js';
import { createWanderer } from '../map/model/wanderer.js';
import { sanitizeMapCode } from '../map/model/mapApi.js';
import { createMuseum } from '../shop/model/museum.js';
import { GEN_VERSION } from '../mine/model/gen.js';

/** Default zoom: 200 % on desktop (user-tested look), 100 % on touch phones. */
export const defaultZoom = () => (isTouch() ? 100 : 200);

export const SAVE_VERSION = 26;

/** Width in cells of a NEW pre-v6 mine: 320 on desktop, 160 on touch devices (existing mines keep theirs, state.mine.width). */
export const newMineWidth = () => (isTouch() ? 160 : 320);
/** Width of a NEW v6 / v7 mine: 640 on desktop (v7: room for sparse zones), 320 on touch devices. */
export const newMineWidth6 = () => (isTouch() ? 320 : 640);

/**
 * opts.mapVersion: 1 = classic continent (the only one the menu starts so far), 2 = Saaristo, 3 = Manner (map codes, see map/model/mapApi.js). opts.name: the slot's first name, plain text (the index is the authority afterwards).
 */
export function newGame(seed = 12345, opts = {}) {
  seed = seed >>> 0;
  const mapVersion = sanitizeMapCode(opts && opts.mapVersion);
  const name = opts && typeof opts.name === 'string' ? opts.name.slice(0, 32) : undefined;
  return {
    v: SAVE_VERSION, seed, ...(name ? { name } : {}), money: 0, scene: 'mine',
    settings: { cellPx: 4, zoom: defaultZoom(), bindings: null, reducedMotion: false, smartAim: true, mineralAim: true, resolution: 'auto', fpsCap: 0 },
    player: {
      hotbar: ['pickaxe', 'shovel', 'axe', 'ladder', 'platform', 'rope', 'beacon', null, null, null], sel: 0,
      upgrades: { pickPower: 0, pickSpeed: 0, shovelSpeed: 0, capacity: 0, drillBlade: 0, drillCool: 0, hammerTank: 0, hammerWidth: 0, blastRadius: 0, blastYield: 0, hookLen: 0, wedgeDepth: 0, swingPower: 0, diamondTip: 0, glint: 0, beam: 0 },
      owned: [],
      gadgets: { scanner: false, thermometer: false, depthGauge: false },
      gear: { heat: 0, cold: 0 },            // best tier held per kind (0..3): lowers the temperature level by its tier (model/climate.js)
      relics: [],
      steps: 0,
      beacons: { owned: 0, placed: [] },
      elevator: { owned: 0, chest: 0 },            // elevator kits owned (0 or 1); the placed shaft / cabin is state.mine.elevator
    },
    backpack: { items: {} },
    storage: { items: { wood: 10, rope: 0 } },
    map: { version: mapVersion, pos: { q: 0, r: 0 }, explored: ['0,0'], visited: ['0,0'], claims: [], used: [], drills: [], off: [], zonesOff: [], useAncient: false, active: {}, mythic: null, biomes: [], special: [], ancientMaps: 0, abandoned: {}, caches: [], workshops: [], events: {}, hoards: {}, ...(mapVersion === 2 ? { bridges: [] } : {}) },
    mine: { seed: hash32(seed, 7, 13), genVersion: GEN_VERSION, built: 0, boosts: {}, unlocked: [], biome: 'home', zones: [], deposits: {}, lodesSeen: [], width: newMineWidth6(), elevator: null, features: { geodes: 0, pipes: 0 }, chamber: null, faults: true },
    level: null,                         // runtime only: { kind: 'abandoned' | 'event' | 'hoard', q, r, ... } while the player is in a level scene (never saved as anything but null)
    stats: { playMs: 0, hoardBest: 0 },
    market: createMarket(seed),
    orders: createOrders(),
    wanderer: createWanderer({ seed, map: { version: mapVersion } }),
    contracts: [],
    museum: createMuseum(),
  };
}
