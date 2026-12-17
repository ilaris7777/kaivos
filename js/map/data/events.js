// Kiertävät tapahtumat (phase 5, chunk 11): rotating event levels on the hex map. Pure data.
//
// CLOCK: events run on GAME PLAY TIME, state.stats.playMs (the 60 Hz sim adds to it only while the player is in a mine scene with no menu open). So an event never
// ticks while the game is closed, paused, behind a menu or while the player walks the hex map: "15-25 min" means 15-25 min of digging. The whole timeline is a pure
// function of (map seed, slot), slot = floor(playMs / SLOT_MS), so every client with the same seed and play time sees the same events (the host's clock wins in multiplayer).
export const EVENT = {
  SLOT_MS: 20 * 60 * 1000,        // one time slot = 20 min of play time; its events start when the slot starts
  DUR_MIN: [15, 25],              // an event lasts 15-25 min (whole minutes, from the slot hash)
  TWO_CHANCE: 0.5,                // share of slots with a second event
  MAX_ACTIVE: 2,                  // at most 2 events at a time (a long event of the last slot takes one place at the start of the next one)
  MIN_D: 4,                       // never closer than 4 hexes to home
  MAX_D: 10,                      // continents (map codes 1 and 3): at most 10 hexes out, on a hex reachable from home inside that radius
  REACH_CAP: 6000,                // islands: the flood fill over reached land stops here
  UP_CHANCE: 0.1,                 // 10 % of events are one tier higher (at most Legendaarinen) with the bigger shop bonus
  BONUS: 0.5, BONUS_UP: 0.75,     // the event shop pays the theme minerals at market price x (1 + bonus)
  KEEP_SLOTS: 3,                  // map.events keeps the records of the last 3 slots (older ones can never be active again)
  // Tasapainotus 0.42: the events of the first 3 slots (first hour of play) are smaller (theme minerals in the level and the prize money x RAMP[slot]; slot 3+ = x1). Play time is the progress
  // proxy (pure per seed and slot, so every client agrees). Before: an event-chasing player got 61 % (continent) / 86 % (islands) of the first hour's money from
  // events (tools/econ-bot.mjs, 30 seeds): one event paid ~6.6 k$ = 25-60 min of early income for 6 min of play. See docs/tasapaino-0.42.md.
  RAMP: [0.25, 0.4, 0.6],
};
/** The size of the events of a time slot (EVENT.RAMP): theme value and prize money multiplier, 1 from slot RAMP.length on. */
export function eventScale(slot) {
  if (!Number.isFinite(Number(slot)) || slot === null || slot === '') return 1;   // unknown slot: full size, never silently the smallest
  const R = EVENT.RAMP || [], s = Math.max(0, Math.floor(Number(slot)));
  return s < R.length ? R[s] : 1;
}

// The event kinds. tier = quality tier (decision 4b): gold rush Epätavallinen, glacier melt and crystal cave Harvinainen, meteor shower Eeppinen.
// mats: theme minerals boosted in the level, share = part of the level's theme value; buy: the minerals the event shop buys at the bonus (filler is never bought).
// needs: what the map must offer for the kind to roll (a map type without that mineral never gets the event):
//   'crater' = a crater biome (meteoric iron): map codes 2 and 3 only; 'fells' = a fells region (glacier ice, scheelite): codes 2 and 3, and code 1 when the seed has a fells site.
// host: the level's base rock (generator v5 biome); layer: an extra surface layer painted over it (glacier melt: snow and glacier ice).
export const EVENT_KINDS = {
  goldRush: { id: 'goldRush', tier: 2, weight: 4, host: 'home', mats: [{ id: 'gold', share: 1 }], buy: ['gold'], needs: null, code: 'Kr' },
  crystalCave: { id: 'crystalCave', tier: 3, weight: 3, host: 'karst', mats: [{ id: 'quartz', share: 0.35 }, { id: 'amethyst', share: 0.65 }], buy: ['quartz', 'amethyst'], needs: null, code: 'Ks' },
  glacierMelt: { id: 'glacierMelt', tier: 3, weight: 3, host: 'home', layer: 'glacier', mats: [{ id: 'garnet', share: 0.6 }, { id: 'scheelite', share: 0.4 }], buy: ['garnet', 'scheelite'], needs: 'fells', code: 'Js' },
  meteorShower: { id: 'meteorShower', tier: 4, weight: 2, host: 'home', mats: [{ id: 'meteoricIron', share: 0.6 }, { id: 'iron', share: 0.4 }], buy: ['meteoricIron', 'iron'], needs: 'crater', code: 'Ms' },
};
export const EVENT_ORDER = ['goldRush', 'crystalCave', 'glacierMelt', 'meteorShower'];
