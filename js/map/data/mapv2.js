// ==============================================================================================================================================================================================
// FROZEN for map codes 2/3 v1 — changing numbers changes existing maps; add a new map code instead.
// Balanced in K7 (2026-12-08, tools/econ-bot.mjs + tools/mapv2-sim.mjs 500 --hex) and pinned by tests/k7freeze.test.js (a hash of every export of this file).
// ==============================================================================================================================================================================================
// Kartta 2 (K2): the data of the world recipe (js/map/model/recipe.js). Pure numbers and Finnish names, no logic. Every range is [min, max].
// The recipe and the K3 / K4 generators freeze together (plan section 2): change a number here only before they ship, or bump the map code.

/** The biomes a v2 map can have (home = the plain regions, not listed). */
export const BIOMES_V2 = ['bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater'];
/** Placement hints for the K3 / K4 generators (chunk 9; the classic map code 1 has none of this). Distances are hexes from home (islands: ring = ceil(d / 6.4)).
 *  river: regions follow lake shores (a land hex next to a lake hex, `shore`), from d `minD`; crater: one circular region (a disc of `radius` hexes around a site) at d `siteD`; both are ordinary biome kinds in the
 *  weight / scarce pool above, so the scarce rule, the themes and guarantee 6 (every biome has a site by d 45 / ring 7) treat them like bog or fells. Their minerals are museum / market only (no upgrade needs them). */
export const BIOME_PLACEMENT = {
  river: { kind: 'shore', minD: 8, along: 'lake', width: 2 },
  crater: { kind: 'disc', siteD: [16, 26], radius: 3, minD: 14 },
};
/** Weight of a biome in a region pick: exp(BIOME_SIGMA x N(0,1)). */
export const BIOME_SIGMA = 0.8;
/** Scarce-biome rule (Q4): each biome is independently scarce with this chance. A scarce biome has no site inside `inner` (continent: d < 25, islands: ring < 4). */
export const SCARCE = { chance: 0.15, minPresent: 3, inner: { continent: 25, islands: 4 }, guaranteeBy: { continent: 45, islands: 7 } };
/** Share of plain home regions (continent) or home islands (islands). */
export const HOME_SHARE = [0.55, 0.80];
/** Floor of the home share after a theme's `homeShare` shift (additive): no map may fall below it (most land is normal, biomes are rare). */
export const HOME_SHARE_MIN = 0.45;

/** Find categories that get a density multiplier. */
export const DENSITY_CATS = ['deposit', 'relic', 'tower', 'drill', 'geode', 'pipe', 'ancientMap', 'abandoned', 'cache', 'workshop', 'mineralCache'];
/** Base chance per free hex of every category (the v1 numbers; workshop and mineral cache are new, rare). Used by the harness for expected counts. */
export const BASE_CHANCE = { deposit: 0.12, relic: 0.015, tower: 0.02, drill: 0.015, geode: 0.004, pipe: 0.03, ancientMap: 0.01, abandoned: 0.007, cache: 0.006, workshop: 0.002, mineralCache: 0.003 };
/** The rolled multiplier: exp(sigma x N(0,1)) clamped to this range. Themes multiply on top; the final value is clamped to DENSITY_FINAL. */
export const DENSITY = { sigma: 0.4, range: [0.4, 2], final: [0.2, 6] };

/** Placement styles. `groups`: deposits roll one style, the specials (everything else) another. */
export const STYLES = ['scatter', 'cluster', 'veins'];
export const STYLE_GROUPS = ['deposit', 'special'];
/** Terrain. Lake / mountain are noise thresholds (higher mountain threshold = fewer mountains); forest / hill are shares of the passable land. */
export const TERRAIN_V2 = { lake: [0.08, 0.28], mountain: [0.72, 0.88], forest: [0.12, 0.35], hill: [0.1, 0.3], clamp: { lake: [0.05, 0.4], mountain: [0.6, 0.9] } };
/** Continent: region cell size. Islands: lattice spacing and a radius-weight shift (negative = skerries, positive = big islands). */
export const CONTINENT = { cell: [5, 11] };
export const ISLANDS = { spacing: [12, 16], radiusShift: [-1, 1] };
/** Quality shift (dv) of the whole map; themes may reach +-2. */
export const QUALITY_SHIFT = { range: [-1, 1], clamp: [-2, 2] };
/** Guarantee windows are jittered per seed by an integer in [-J, J] (a range start moves, never a fixed point). */
export const JITTER = { range: 2, keys: ['coal', 'ironCopper', 'drill', 'firstBiome', 'heatCache', 'workshop', 'mineralCache', 'quality'] };

/** Themes: 20 % of the seeds get one (hidden until 150 hexes are explored). `name` per map type (Finnish). Effects: `biome` multipliers (those biomes are never scarce),
 *  `density` multipliers, `lake` / `mountain` overrides (the mean of a range), `homeShare`, `qualityShift`. Weights are equal. */
export const THEME_RATE = 0.2;
export const THEMES = [
  { id: 'tunturi', name: { continent: 'Rikas tunturi', islands: 'Rikas tunturi' }, biome: { fells: 10 }, density: { deposit: 1.3 }, mountain: 0.76 },
  { id: 'tulivuori', name: { continent: 'Tulivuorimaa', islands: 'Tulivuorisaaristo' }, biome: { volcanic: 6, crater: 2 }, density: { pipe: 2, cache: 1.5 } },
  { id: 'koyha', name: { continent: 'Köyhä manner', islands: 'Köyhä saaristo' }, density: { deposit: 0.55, relic: 0.5 }, qualityShift: 2 },
  { id: 'suo', name: { continent: 'Suomaa', islands: 'Suosaaristo' }, biome: { bog: 4, river: 4 }, lake: 0.3 },
  { id: 'rauniot', name: { continent: 'Raunioiden maa', islands: 'Raunioiden saaristo' }, density: { abandoned: 1.8, ancientMap: 1.5 } },   // K7: was 2.5 / 2 (1 h money 1.26 x the global median on the continent, 1.23 on islands; now 1.06 / 1.12)
  { id: 'kristalli', name: { continent: 'Kristalliranta', islands: 'Kristalliranta' }, biome: { karst: 3 }, density: { geode: 3 } },
];
