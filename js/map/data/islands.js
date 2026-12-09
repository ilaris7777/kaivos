// ==============================================================================================================================================================================================
// FROZEN for map codes 2/3 v1 — changing numbers changes existing maps; add a new map code instead.
// Balanced in K7 (2026-12-08, tools/econ-bot.mjs + tools/mapv2-sim.mjs 500 --hex) and pinned by tests/k7freeze.test.js (a hash of every export of this file).
// ==============================================================================================================================================================================================
// Kartta 2 (K4): the numbers of the island generator (map code 2, "Saaristo"; js/map/model/islandgen.js). Pure data. FROZEN with the generator and the recipe (plan section 2): change nothing in place after it ships, bump the map code.
// What the recipe decides (recipe.js / mapv2.js): lattice spacing 12-16, the radius-weight shift, biome weights, home share, densities, styles, terrain thresholds, jitter and quality shift. Everything here is shared by every seed.

/** The start island: a regular hexagon of this radius (91 hexes). */
export const START_RADIUS = 5;
/** Lattice jitter of an island centre (hexes, per axis, -J..+J); the start island is never moved. */
export const CENTER_JITTER = 1;
/** Base radius weights [radius, weight %] of an ordinary island (plan decision 9: 2 15 %, 3 25 %, 4 30 %, 5 20 %, 6 10 %). The recipe's radiusShift tilts them: w x exp(TILT x shift x (r - 4)). */
export const RADIUS_W = [[2, 15], [3, 25], [4, 30], [5, 20], [6, 10]];
export const RADIUS_TILT = 0.45;
/** The raw shore: d <= R - 1 is always land, d = R is land when the noise allows, d = R + 1 rarely (noise2 scale, spread, offset). */
export const SHORE = { scale: 2.6, spread: 2.6, offset: -0.3 };
/** Sea hexes that must stay between two islands (a hex of island A is dropped when a hex of a higher-priority neighbour lies within SEA_GAP): 2 sea hexes = distance >= 3. */
export const SEA_GAP = 2;
/** At most this share of an island's hexes may be mountains, and never so that the passable hexes fall apart. */
export const MOUNTAIN_MAX = 0.12;
/** Size classes by hex count: luoto < 25, pieni saari 25-49, keskikokoinen 50-79, suuri 80+. */
export const SIZE_CLASSES = [{ id: 'luoto', max: 24 }, { id: 'pieni', max: 49 }, { id: 'keski', max: 79 }, { id: 'suuri', max: Infinity }];
/** A landmark host prefers an island of at least this base radius (room for a guarantee next to a biome site). */
export const HOST_MIN_RADIUS = 3;

/** Virtual distance dv = D(k) + j + T. D(k) for rings 0-4, then +2 per ring (ring 5: 16, ring 10: 26). Two tails: tau 2.2 for quality (dvQ), 1.2 for placement (dvP). */
export const D_RING = [2, 5, 8, 11, 14];
export const dOfRing = (k) => (k < D_RING.length ? D_RING[k] : 14 + 2 * (k - 4));
export const TAU = { quality: 2.2, place: 1.2 };
/** dv x continent-distance conversion of the minimum distances (a find that appears from d hexes on the continent appears from dvP >= MIN_DV here): dv = 2 + 0.47 d, rounded. */
export const MIN_DV = { relic: 4, tower: 3, drill: 3, leadZinc: 3, geode: 8, pipe: 8, ancientMap: 6, abandoned: 6, cache: 7, workshop: 6, mineralCache: 6 };
/** Biome-deposit minimum dvP (the continent's minD lowered so that a ring-1 volcanic island holds chalcedony but rarely obsidian). */
export const BIOME_MIN_DV = { amber: 3, bogoak: 9, marble: 3, fossil: 3, fluorite: 5, opal: 8, chalcedony: 4, obsidian: 10, scheelite: 8 };
/** On a biome island this share of the deposit rolls takes the biome's own list (when it has an entry unlocked at that dvP). */
export const BIOME_DEPOSIT_SHARE = 0.5;
/** Find chances per passable island hex are the continent's BASE_CHANCE x these boosts x density[cat] x the placement mask: deposits 16 %, relics 1.5 %, towers 2 %, drill sites 2.5 % (plan decision 9). */
export const ISLAND_BOOST = { deposit: 1.3333, drill: 1.6667 };

/** Deposit tiers by dvQ: the 4b table (<= 4, 8, 12, 18, 25) plus the two island-only top bands (26-33, 34+). Rows: maxDv and the shares of Perus..Myyttinen. */
export const ISLAND_TIERS = [
  { maxD: 4, w: [55, 30, 13, 2, 0, 0, 0] },
  { maxD: 8, w: [35, 32, 22, 9, 2, 0, 0] },
  { maxD: 12, w: [22, 28, 28, 15, 6, 1, 0] },
  { maxD: 18, w: [12, 22, 30, 22, 10, 3.5, 0.5] },
  { maxD: 25, w: [6, 15, 28, 28, 15, 6.5, 1.5] },
  { maxD: 33, w: [4, 12, 25, 29, 18, 9.5, 2.5] },
  { maxD: Infinity, w: [3, 10, 22, 28, 21, 12, 4] },
];
/** The plan's deposit-quality table by ring (percent), the harness / the tests compare the real hexes to it (+-15 %). */
export const TIER_TABLE = {
  0: [47, 30, 16, 6.3, 0.8, 0.06, 0.002],   // K7: ring 0 carries the Harvinainen lift (about 40 % of the start islands roll none; 1 of their ~19 deposits is lifted: Harvinainen 4.2 -> 6.3, Perus 49 -> 47)
  1: [35, 31, 22, 9.4, 2.6, 0.25, 0.02], 2: [25, 29, 26, 14, 5.2, 1.0, 0.06], 3: [18, 25, 29, 18, 7.9, 2.2, 0.24],
  4: [11, 21, 30, 23, 11, 3.8, 0.6], 6: [8, 17, 29, 26, 13, 5.6, 1.2], 8: [6, 14, 27, 28, 16, 7.0, 1.7],
};

/** Island biomes: the earliest ring a biome island can appear at (river: ring 2 = continent d >= 8, crater: ring 3 = d >= 14). A scarce biome starts at the recipe's `inner` ring (4). */
export const BIOME_MIN_RING = { bog: 1, karst: 1, desert: 1, volcanic: 1, fells: 1, river: 2, crater: 3 };
/** The weight a scarce biome has outside the inner rings. */
export const SCARCE_WEIGHT = 1;
/** Guarantee 6: every biome has an island by this ring. */
export const BIOME_BY_RING = 7;

/** Landmark finds (plan section 1 / 4): the ring is drawn per seed from the window (the recipe's jitter picks it where the key exists). One island of that ring hosts the find. */
export const LANDMARK_RINGS = {
  abandoned: [1, 3], geode: [2, 4], workshop: [2, 3], mineralCache: [1, 3], heatCache: [2, 4], ancientMap: [3, 6],
};
/** The mid-tier deposit minerals (shop tier 3, tool lines, gear): one deposit of each on an island of these rings (needed-minerals rule; the list is checked against neededMinerals() in the tests). */
export const MID_RINGS = [2, 4];
/** Start island guarantees: the deposit minerals and the drill site, with the distance from the start hex they are placed at ([lo, hi]). */
export const START_FINDS = [
  { id: 'coal', mat: 'coal', win: [2, 3] }, { id: 'iron', mat: 'iron', win: [3, 5] }, { id: 'copper', mat: 'copper', win: [3, 5] },
  { id: 'tin', mat: 'tin', win: [3, 5] }, { id: 'quartz', mat: 'quartz', win: [3, 5] }, { id: 'drill', win: [3, 5] },
];
/** Quality lifts (guarantee 7) by island ring: a deposit of the tier exists in the ring window (the lowest-hash deposit is lifted when none rolled it). Jittered by the recipe's `quality` key. */
// K7: the Harvinainen lift is on the START island (ring 0; was rings 1-2). A window lift only fires when no deposit of the whole window rolled the tier, and some ring-1 / ring-2 island nearly always
// does, so it never put a Harvinainen on the player's route: the bot's first 2 bridges saw one in 96 % of seeds, a random route in 89 %. On ring 0 it is 100 % (the continent's twin: d 5-8 always holds one).
export const LIFTS = [{ tier: 3, rings: [0, 0] }, { tier: 4, rings: [2, 3] }, { tier: 5, rings: [3, 5] }];
