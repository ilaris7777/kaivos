// Kartta 2, K6: "Kartan luonne" - the theme of the world (worldRecipe(seed, code).theme) stays hidden until 150 hexes are explored, then the side panel names it ("Tavallinen" when the map has none).
// Pure; nothing is saved (the explored count is the state). Map code 1 (the frozen classic map) has no character at all.
import { codeOf, seedOf } from './mapApi.js';
import { worldRecipe } from './recipe.js';

export const THEME_REVEAL_HEXES = 150;

/** The map's character for the side panel: null on code 1, else { revealed: false, n, need } or { revealed: true, name: theme name | null, id }. */
export function mapCharacter(state) {
  const code = codeOf(state); if (code === 1) return null;
  const n = (state.map && state.map.explored ? state.map.explored.length : 0);
  if (n < THEME_REVEAL_HEXES) return { revealed: false, n, need: THEME_REVEAL_HEXES };
  const th = worldRecipe(seedOf(state), code).theme;
  return { revealed: true, name: th ? th.name : null, id: th ? th.id : null };
}
