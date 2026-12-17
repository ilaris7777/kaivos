// Runtime lines of the pinned find deposits (phase 4.5 chunk 6b): which Legendary mechanics and which Mythic rule are live in THIS mine.
// Read from state.mine.deposits (pinned at creation, quality chunk 3b). Pure, DOM-free. A mine without such lines gets the shared frozen EMPTY object back,
// so every caller can bail out with one test and nothing extra (no rng draw, no scan) happens.
import { affixValues } from '../../map/data/quality.js';
import { isLevelMine } from '../data/level.js';

const NONE = Object.freeze([]);
export const EMPTY_LINES = Object.freeze({ any: false, glint: NONE, light: NONE, cool: NONE, malmisade: 0, kaiku: 0, alkemia: 0, lahde: 0 });

/** { any, glint: [mat], light: [mat], cool: [mat], malmisade, kaiku, alkemia, lahde } (a rule is the mineral index, 0 = none). Always a fresh read of state.mine.deposits (a handful of entries). */
export function linesOf(state) {
  const mine = state && state.mine, dep = mine && mine.deposits;
  if (!dep || !(mine.genVersion >= 6)) return EMPTY_LINES;
  let out = null;
  for (const m of Object.keys(dep)) {
    const d = dep[m], v = d && affixValues(d.tier, d.affixes), id = Number(m);
    if (!v || (!v.mechanic && !v.rule)) continue;
    out = out || { any: true, glint: [], light: [], cool: [], malmisade: 0, kaiku: 0, alkemia: 0, lahde: 0 };
    if (v.mechanic === 'kimallus') out.glint.push(id);
    if (v.mechanic === 'kevyt') out.light.push(id);
    if (v.mechanic === 'viilea') out.cool.push(id);
    if (v.rule === 'malmisade') out.malmisade = id;
    if (v.rule === 'kaiku') out.kaiku = id;
    if (v.rule === 'alkemia') out.alkemia = id;
    if (v.rule === 'lahde') out.lahde = id;
  }
  return out || EMPTY_LINES;
}
/** The lines that act inside a given mine: a level scene (abandoned mine, event level) is a different mine and never has them. */
export const mineLines = (mine, state) => (isLevelMine(mine) ? EMPTY_LINES : linesOf(state));
