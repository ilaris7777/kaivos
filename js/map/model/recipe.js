// Kartta 2 (K2): the world recipe. worldRecipe(seed, code) is a pure function of the seed and the map code (2 = Saaristo, 3 = Manner): it rolls the theme, the biome weights,
// the scarce biomes, the per-category densities, the placement styles, the terrain and the jitter of the guarantee windows. K3 / K4 read it; nothing in the live game does yet.
import { hash32, mulberry32 } from '../../shared/rng.js';
import { BIOMES_V2, BIOME_SIGMA, SCARCE, HOME_SHARE, HOME_SHARE_MIN, DENSITY_CATS, DENSITY, STYLES, STYLE_GROUPS, TERRAIN_V2, CONTINENT, ISLANDS, QUALITY_SHIFT, JITTER, THEME_RATE, THEMES } from '../data/mapv2.js';

const clamp = (x, [a, b]) => Math.min(b, Math.max(a, x));
const cache = new Map();

/** The map type of a map code: 2 = islands, anything else (3) = continent. */
export const typeOfCode = (code) => (code === 2 ? 'islands' : 'continent');

/** The recipe of a world. Pure and cached per (seed, code); treat the result as read-only.
 *  -> { seed, code, type, theme: {id, name} | null, biomeW, scarce[], inner, guaranteeBy, homeShare, density, style, terrain, cell | spacing + radiusShift, qualityShift, jitter } */
export function worldRecipe(seed, code = 3) {
  const s = seed >>> 0, type = typeOfCode(code), ck = type + s;
  let rc = cache.get(ck);
  if (rc) return rc;
  const u = mulberry32(hash32(s, 0x2ec1, type === 'islands' ? 2 : 3));
  const gauss = () => { let a = 0; for (let i = 0; i < 6; i++) a += u(); return (a - 3) / Math.sqrt(0.5); };   // ~N(0,1), bounded
  const range = ([a, b]) => a + u() * (b - a);
  const th = u() < THEME_RATE ? THEMES[Math.floor(u() * THEMES.length)] : null;
  const tb = (th && th.biome) || {}, td = (th && th.density) || {};

  const biomeW = {}, scarce = [];
  for (const b of BIOMES_V2) {
    const w = Math.exp(gauss() * BIOME_SIGMA), sc = u() < SCARCE.chance && !tb[b];   // a theme's own biomes are never scarce
    biomeW[b] = sc ? 0 : w * (tb[b] || 1);
    if (sc) scarce.push(b);
  }
  // at least minPresent biomes stay non-scarce: bring scarce ones back (picked by a fresh roll)
  while (BIOMES_V2.length - scarce.length < SCARCE.minPresent) { const b = scarce.splice(Math.floor(u() * scarce.length), 1)[0]; biomeW[b] = Math.exp(gauss() * BIOME_SIGMA); }

  const density = {};
  for (const c of DENSITY_CATS) density[c] = clamp(clamp(Math.exp(gauss() * DENSITY.sigma), DENSITY.range) * (td[c] || 1), DENSITY.final);
  const style = {};
  for (const g of STYLE_GROUPS) style[g] = STYLES[Math.floor(u() * STYLES.length)];
  const T = TERRAIN_V2;
  const terrain = {
    lake: clamp(th && th.lake ? th.lake : range(T.lake), T.clamp.lake),
    mountain: clamp(th && th.mountain ? th.mountain : range(T.mountain), T.clamp.mountain),
    forest: range(T.forest), hill: range(T.hill),
  };
  const homeShare = Math.max(HOME_SHARE_MIN, Math.min(1, range(HOME_SHARE) + (th && th.homeShare ? th.homeShare : 0)));   // themes shift it (additive), never below the floor
  const geo = type === 'islands'
    ? { spacing: ISLANDS.spacing[0] + Math.floor(u() * (ISLANDS.spacing[1] - ISLANDS.spacing[0] + 1)), radiusShift: range(ISLANDS.radiusShift) }
    : { cell: CONTINENT.cell[0] + Math.floor(u() * (CONTINENT.cell[1] - CONTINENT.cell[0] + 1)) };
  const qualityShift = clamp(th && th.qualityShift != null ? th.qualityShift : range(QUALITY_SHIFT.range), QUALITY_SHIFT.clamp);
  const jitter = {};
  for (const k of JITTER.keys) jitter[k] = Math.floor(u() * (2 * JITTER.range + 1)) - JITTER.range;

  rc = { seed: s, code: type === 'islands' ? 2 : 3, type, theme: th ? { id: th.id, name: th.name[type] } : null, biomeW, scarce, inner: SCARCE.inner[type], guaranteeBy: SCARCE.guaranteeBy[type],
    homeShare, density, style, terrain, ...geo, qualityShift, jitter };
  if (cache.size > 64) cache.clear();
  cache.set(ck, rc);
  return rc;
}
