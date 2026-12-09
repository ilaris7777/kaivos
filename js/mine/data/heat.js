// Temperature, exposure and gear numbers (pure data, no DOM). There is no HP: the exposure meters (heatE / coldE, 0..1) only slow the player down; nothing is ever lost.
// Temperatures in degrees C, depths in metres, times in seconds. See model/climate.js.
export const CLIMATE = {
  homeBase: 10, homeSlope: 0.2,     // home rock: 10 + 0.2 d down to kneeM (30 C at 100 m) ...
  kneeM: 100, deepSlope: 0.5,       // ... then 30 + 0.5 (d - 100)
  volcMul: 4 / 3,                   // volcanic zone / volcanic v5 mine: the home temperature at d x 4/3 (30 C at 75 m)
  coldTop: -8, coldSlope: 0.6, coldFloor: -45,   // fells: -8 - 0.6 (depth below the zone top), never below -45
  deepFellsTemp: -3,                // deep fells zone (v7): the permafrost core, whatever the depth: cool, cold level 0 in rock (exposed ice, -10, makes it L1): a resting place from the heat
  nearHot: 15, nearCold: -10,       // ember / magma within nearR cells: +15; exposed glacier ice / snow: -10
  hotAt: [30, 50, 75, 110, 150, 200, 260],     // hot level L1..L7 from this temperature; +1 per hotStep after L7
  hotStep: 60,
  coldAt: [-5, -15, -25, -35],                 // cold level L1..L4 at or below this temperature
  rise: [90, 45, 25, 15, 10, 7, 5],            // seconds for a meter to fill at effective level 1..7 (L8+ uses the last); F4 tuning riseL1..riseL7
  fall: 1 / 10,                                // meter fall per second at effective level 0
  move: [0.85, 0.70, 0.60, 0.50, 0.45, 0.40, 0.35],   // movement multiplier at a full meter (scales linearly with the meter)
  tool: [0.62, 0.40, 0.25, 0.14, 0.09, 0.06, 0.05],   // tool speed multiplier (dig rate and hold-tool hit rate) at a full meter
  jamLevel: 3,                                 // hold tools jam at a full meter from this effective level, until the meter is back at HEAT.recover
  drillLevel: 2,                               // the drill's own heat x HEAT.drillMul only from this effective level
  warnM: 10,                                   // the thermometer warns this many metres before the next level (sampled below the player)
  roundM: 10,                                  // the depth without a depth gauge is rounded to this many metres
  maxGear: 3,
};

/** Gear names per kind, tier 1..3 (string keys in text/fi-mine.js); the shop, the backpack note and the map's gear (chunk 7) share them. */
export const GEAR = { heat: ['gear.heat1', 'gear.heat2', 'gear.heat3'], cold: ['gear.cold1', 'gear.cold2', 'gear.cold3'] };
/** Names of the gear held at tiers 1..tier of a kind (strings keys, not translated). */
export const gearKeys = (kind, tier) => GEAR[kind].slice(0, Math.max(0, Math.min(GEAR[kind].length, tier | 0)));

export const HEAT = {
  sampleTicks: 10,      // the local-source box is sampled every 10 ticks
  nearR: 4,             // half width of the sampled box (9 x 9 cells)
  warn: 0.75,           // one toast per climb
  liftHold: 2,          // seconds at effective level 1-2 before a jam lifts
  toastGap: 5,          // seconds between two toasts of one kind (overheated, cooled ...)
  recover: 0.4,         // a jammed player is back to normal when the meter has dropped to this
  drillMul: 1.5,        // drill heat factor at effective level >= CLIMATE.drillLevel
  magmaHeat: 0.3,       // meter added by one touch of magma (hot meter)
  magmaKnock: 24,       // knock-back speed (cells/s) at the touch, magmaStun seconds without control, magmaCd seconds before the next touch counts
  magmaStun: 0.35,
  magmaCd: 0.6,
  magmaFrom: 120,       // magma pockets (generator v5): from this depth, volcanic from magmaFromHot
  magmaFromHot: 90,
};
