// Map API: the one door to the map layers. Every caller asks for a hex, passability, a path, the sites or a find's quality through here, and the call is
// dispatched on the map code (state.map.version): 1 = classic continent (the frozen hexAt* layers of mapgen.js), 2 = Saaristo, 3 = Manner (new generators
// plug in with registerMapGenerator; until one is registered a code falls back to the classic layers, so no save ever breaks).
// `w` = the world: a state (seed + map.version) or a bare seed number (= code 1; used by seed-only helpers and tests). The hot path allocates nothing.
import { hexAtBase, hexAtFull, hexAtHoard, allBiomeSites, specialSites, abandonedSite, fellsSite, cacheSites, workshopSite, hoardSite } from './mapgen.js';
import { distance } from './hex.js';
import { qualityAt as qualityV1 } from './qualityV1.js';
import { astar } from './astar.js';

// A generator impl: { hex(seed,q,r), full?(seed,q,r), passable?(seed,q,r,w), quality?(seed,q,r), qdist?(seed,q,r), sites?(seed), path?(seed,from,to,w) } (only hex is required). `w` = the world (a state or a bare seed) so the islands can honour state.map.bridges.
const V1 = {
  hex: hexAtHoard,                                     // the game's hex (the fells layer and, on top, the workshop layer of chunk 10 and the mineral-cache layer of chunk 11b included)
  full: hexAtFull,                                     // the hex without the fells tint: the biome of a level / claim scene
  passable: (seed, q, r) => hexAtBase(seed, q, r).passable,   // passability is the base terrain; no overlay changes it
  quality: qualityV1,
  sites: (seed) => ({ biome: allBiomeSites(seed), special: specialSites(seed), abandoned: abandonedSite(seed), fells: fellsSite(seed), cache: cacheSites(seed), workshop: workshopSite(seed), mineralCache: hoardSite(seed) }),
};
const GEN = [null, V1, V1, V1];                        // by map code; index 0 unused

/** Plug in the generator of map code 2 or 3 (K3 / K4; tests register stubs). `null` restores the classic fallback. */
export function registerMapGenerator(code, impl) {
  if (code !== 2 && code !== 3) throw new Error('registerMapGenerator: code must be 2 or 3');
  GEN[code] = impl || V1;
}

/** A stored map code -> 1 | 2 | 3 (anything else is the classic map). */
export const sanitizeMapCode = (v) => (v === 2 || v === 3 ? v : 1);

const genOf = (w) => (typeof w === 'number' ? V1 : GEN[sanitizeMapCode(w.map && w.map.version)]);   // the same code as codeOf (a string '2' is the classic map, as the sanitizer says)
/** The seed of a world (state or bare seed). */
export const seedOf = (w) => (typeof w === 'number' ? w : w.seed);
/** The map code of a world: 1 | 2 | 3 (a bare seed is the classic map). */
export const codeOf = (w) => (typeof w === 'number' ? 1 : sanitizeMapCode(w.map && w.map.version));

/** The game's hex at (q, r): { terrain, passable, biome, disc, ... }. Pure per world. */
export function hexOf(w, q, r) { return genOf(w).hex(seedOf(w), q, r); }
/** The hex without the fells layer (what the level scene and the claim checks read). Same as hexOf for generators that have one pass. */
export function fullHexOf(w, q, r) { const g = genOf(w); return (g.full || g.hex)(seedOf(w), q, r); }
export function passableOf(w, q, r) { const g = genOf(w); return g.passable ? g.passable(seedOf(w), q, r, w) : g.hex(seedOf(w), q, r).passable; }
/** Hexes from (excluding) `from` to (including) `to` over passable hexes; [] when unreachable. */
export function pathOf(w, from, to) { const g = genOf(w); return g.path ? g.path(seedOf(w), from, to, w) : astar((q, r) => passableOf(w, q, r), from, to); }
/** The sites of a world's landmarks (per generator; the classic one: biome, special, abandoned, fells, cache, workshop). {} when the generator lists none. */
export function sitesOf(w) { const g = genOf(w); return g.sites ? g.sites(seedOf(w)) : {}; }
/** The island-map extras of a world's generator (bridge sites, silhouettes, the hexes of an island): { site(seed, A, B), silhouette(seed, a, b), cell(seed, a, b), islandHexes(seed, q, r) } or null (continents). Kept behind the API so the pure model never imports the generator itself. */
export function islandsOf(w) { return genOf(w).islands || null; }
/** The hexes of the island the hex (q, r) stands on ([] on a continent or at sea): a tower reveals the whole island (K5). */
export function islandHexesOf(w, q, r) { const x = genOf(w).islands; return x ? x.islandHexes(seedOf(w), q, r) : []; }
/** Quality tier 0..6 of the find at (q, r) (0 when the generator has no quality roll). */
export function qualityOf(w, q, r) { const g = genOf(w); return g.quality ? g.quality(seedOf(w), q, r) : 0; }
/** The quality distance of a hex: what a distance-keyed quality table reads (continent: the distance from home, shifted by Manner's recipe; islands: the virtual distance dvQ). */
export function qualityDistOf(w, q, r) { const g = genOf(w); return g.qdist ? g.qdist(seedOf(w), q, r) : distance({ q, r }, { q: 0, r: 0 }); }
