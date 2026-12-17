// Mineraalikätkö (mineral cache, decision 8b, phase 5 chunk 11b): the loadout and the level. Pure data.
// A portion (annos) is a fixed base-price value by the MINERAL's rarity, turned into cells: cells = round(VAL[rarity] x (1 + kokoelma) / (price x yield)).
// The k-th portion of the same mineral costs ceil(COST x (1 + STEP x (k - 1))) points (Rare: 3, 5, 6, 8, 9, 11), at most MAX_PORTIONS per mineral.
// The tier table (points, slots, highest rarity, clock, level size) lives with the other quality tables in map/data/quality.js (HOARD).
export const COST = { Common: 1, Uncommon: 2, Rare: 3, Epic: 5, Legendary: 8 };
export const VAL = { Common: 450, Uncommon: 950, Rare: 1600, Epic: 2800, Legendary: 4800 };
export const STEP = 0.5;
export const MAX_PORTIONS = 6;
export const RARITY_ORDER = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'];
/** Materials that are never offered (filler / structure rock): basalt, kimberlite, ash, breccia ... by the `filler` flag, plus these ids. */
export const HOARD_NEVER = ['ancient', 'kimberlite', 'basalt', 'clay', 'granite', 'bedrock'];   // + the level's own host rock, nest ring and walls

// HOARD_GEN_VERSION pins what generateHoard() produces for (seed, loadout): the level is never saved, so the same cache and loadout must always give the same level.
export const HOARD_GEN_VERSION = 1;
export const HOARD_LEVEL = {
  HOST: 'clay',                  // kätkökivi: soft host rock (clay, hardness 1.8, drawn darker in a cache level); it has no value and is never collected
  CELLS_PER_BLOB: 30,            // a portion becomes clamp(round(cells / 30), 1, 4) blobs
  MAX_BLOBS_PER_PORTION: 4,
  // where a blob centre may sit, as a share of the rock depth (rarer = deeper): Common / Uncommon in the top half, Rare 25-75 %, Epic the lower half, Legendary a nest in the bottom 20 %
  BAND: { Common: [0.02, 0.5], Uncommon: [0.02, 0.5], Rare: [0.25, 0.75], Epic: [0.5, 0.98], Legendary: [0.8, 0.98] },
  GALLERIES: [2, 3],             // open galleries (tunnels the player can walk), 9 cells high
  GALLERY_H: 9,
  POCKETS: [3, 6],               // small air pockets
  LEDGE_W: 14,                   // the start ledge: a protected strip of ground at the left of the surface
  NEST_RING: 'granite',          // the 1-cell ring round a Legendary nest
  TEMP_C: 15,                    // fixed temperature: the heat and cold meters stay empty
  COUNTDOWN_S: 3,                // "3 - 2 - 1 - Kaiva!" before the clock starts (the level is visible: the planning moment)
  STREAK_GAP_S: 1.5,             // "Pisin putki": mineral pickups less than 1.5 s apart
};
