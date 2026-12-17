// Abandoned mine (phase 4, chunk 6/7): a separate small level on the same mine engine. Pure data.
// LEVEL_GEN_VERSION pins what generateAbandoned() produces for a hex: the level is never saved, but the same hex must always give the same level
// (loot, layout, tests). Change the layout only behind a new version.
export const LEVEL_GEN_VERSION = 1;
export const LEVEL = {
  W: 160,                    // cells wide (same as a phone-sized home mine)
  DEPTH_M: [35, 45],         // mine depth in metres (inclusive range)
  DRIFTS: [3, 5],            // horizontal tunnels (drifts) at fixed levels
  DRIFT_H: 10,               // drift height in rows (the 8-row player plus 2 rows of air)
  SHAFT_W: 5,                // vertical bores: 5 cells wide, a worn ladder in the middle column
  VAULT_SHAFT_W: 4,          // the shaft down to the vault door
  FIRST_DRIFT_M: 7,          // depth (m) of the first drift floor
  VAULT_CLEAR_M: 6,          // the last drift floor is at most depth - 6.5 m (rock between it and the vault roof)
  PLUG_CHANCE: 0.3,          // share of drift / shaft segments plugged with collapsed gravel
  POCKETS: [5, 8],           // remnant ore pockets
  EXIT_REACH: 7,             // cells either side of the entrance spot where "Takaisin kartalle" works
  ORE_WEIGHTS: ['coal', 'coal', 'coal', 'iron', 'iron', 'iron', 'copper', 'copper', 'tin', 'tin', 'quartz', 'silver', 'gold'],
};
// Level scene kinds (phase 4 chunk 7, phase 5 chunk 11): mines that are not the home mine. They have no storage chest, museum, beacons, elevator or deposit lines,
// and their terrain is never saved. Add a new kind here ('hoard' = the mineral cache of chunk 11b).
export const LEVEL_KINDS = ['abandoned', 'event', 'hoard'];
/** Is this mine a level scene? */
export const isLevelMine = (mine) => !!mine && LEVEL_KINDS.includes(mine.kind);
