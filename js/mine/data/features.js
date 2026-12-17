// Phase-4 chunk-4 mine features: geodes and kimberlite pipes. Pinned per mine (state.mine.features = {geodes, pipes}); a mine without them is the
// plain genVersion 5 mine, byte for byte. All placements are fixed over the full 0-150 m range (see model/features.js).
export const FEATURES = {
  MAX_GEODES: 8, FIRST_GEODES: 3,             // first geode-field claim gives 3, each further claim +1, never more than 8
  PIPE_CHANCE: 0.35,                           // v6 mines: every claimed pipe find rolls this chance when the mine is made (seeded by the mine seed)
  MAX_PIPES: 2,                                // one pipe per claimed kimberlite find, 2 at most ("two per world")
  GEODE_R: [5, 7],                             // radius in cells
  // Depth bands (m) of geode number k (k mod 8): the first geodes sit shallow, so a 50 m mine still shows one or two; later ones reach down to 125 m
  GEODE_BANDS: [[16, 48], [30, 70], [50, 95], [75, 125], [20, 55], [40, 85], [60, 110], [85, 125]],
  // Crystal lining by depth (m): quartz 16-55, amethyst 25-100, topaz 70-125; where the ranges overlap one is picked by the geode's own rng
  LINING: [{ id: 'quartz', from: 16, to: 55 }, { id: 'amethyst', from: 25, to: 100 }, { id: 'topaz', from: 70, to: 125 }],
  PIPE_TOP: [55, 65],                          // m: top of a pipe
  PIPE_WIDTH: [8, 12],                         // cells
  DIAMOND_FROM: 58,                            // m: diamond pockets start here (one per 12 m of pipe, more with depth)
  DIAMOND_STEP: 18,
};

// Phase-4 chunk 5: the treasure chamber of the ancient map (pinned per mine: state.mine.chamber = {x, y, opened, d}, x / y = the room's centre cell, d = the mine depth in metres when the chamber was planned (pins the loot)).
export const CHAMBER = {
  MAX_HELD: 3,                                 // ancient maps held at once (map.ancientMaps)
  ROOM_W: 14, ROOM_H: 12, WALL: 2,             // room cells (12 rows = 3 m: the 8-row player stands upright) and the Ancient Stone shell thickness. The shell is 120 cells: its Ancient Stone is worth ~9.1 k (the 8-row room had 104 cells, ~7.9 k); accepted rather than trimming the stone yield
  DEPTH_FRAC: [0.55, 0.85],                    // chamber centre depth as a fraction of the mine depth at creation
  FLOOR_CLEAR_M: 6,                            // never deeper than (mine depth - 6 m)
  CHEST_W: 6, CHEST_H: 4,                      // chest footprint (cells), standing on the room floor
  HINT_ROUND_M: 5,                             // the HUD hint rounds the depth to this many metres
};
// Treasure loot (model/treasure.js): money range in $ (the chamber scales with mine depth / 50), gem units, relic chance of the abandoned mine (chunk 7).
export const TREASURE = {
  chamber: { money: [1500, 4000], depthRef: 50, gems: [1, 2] },
  abandoned: { money: [1200, 3600], distRef: 12, gems: [1, 3], relic: 0.25 },   // 0.42 balance: was 2000-6000 (vaults alone were ~36 % of a continent player's first-hour money, tools/econ-bot.mjs; docs/tasapaino-0.42.md)
  event: { money: [1000, 2000], gems: [1, 2] },              // the event prize (chunk 11): no depth / distance scale; the event's tier multiplies the money (x1.25 .. x2.2) and adds gems
  fallbackGem: 'garnet',                       // when no Rare / Epic gem is unlocked or seen yet
};
// Gear in chests (phase 4.5 chunk 7, model/treasure.js chestGear): where a tiered chest may hold a gear piece. T2 from a chamber in a mine of 150 m or more, T3 from an abandoned-mine vault at
// distance 16 or more (at least vaultT3Floor, about 50 % overall: a far vault is the T3 source) or a chamber of 300 m or more (30 % of the table chance there, about 15 % overall). The table chance itself is CHEST_EFFECT.gearT2 / gearT3 (map/data/quality.js).
export const GEAR_RULES = { chamberT2MinM: 150, chamberT3MinM: 300, vaultT3MinD: 16, chamberT3Share: 0.3, vaultT3Floor: 0.5 };
