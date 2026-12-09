// Where the museum stands on the surface. Pure, render-only: it never changes terrain (every genVersion keeps its exact cells), the hut
// just stands on posts down to the ground. It sits left of the shop's flat ground (shop.x0 - 7), clear of the shop, chest and trees.
export const MUSEUM_W = 16;          // sprite width in cells (same as the shop)
export const MUSEUM_H = 12;          // sprite height in cells
const GAP = 3;                       // cells between the museum and the shop's flat ground
const SEARCH_V7 = 60;                // v7 mines: farthest search distance from the first spot next to the shop
const TREE_MARGIN = 4;               // a free spot keeps trees this far from the building

/**
 * museumSite({ w, surface, shop, trees }) -> { x0, x1, cx, y (floor row: the highest ground under the building), low (lowest ground row), posts: [x] }.
 * Takes the leftmost-to-rightmost walk of candidate spots (3 cells apart, starting next to the shop) and prefers the flattest one without a tree.
 */
export function museumSite(mine) {
  const first = mine.shop.x0 - 7 - GAP - MUSEUM_W;
  let best = null;
  // v7 mines are 640 wide: the search stops about 60 cells from the shop so the hut never ends up at the far edge (v6 and older: the whole width, as before)
  const lim = (mine.genVersion | 0) >= 7 ? Math.max(6, first - SEARCH_V7) : 6;
  for (let x0 = first; x0 >= lim; x0 -= 3) {
    let hi = 1e9, lo = -1e9;
    for (let x = x0; x < x0 + MUSEUM_W; x++) { const s = mine.surface[x]; if (s < hi) hi = s; if (s > lo) lo = s; }
    // a tree near the building costs 100, one in front of the door 1000 (a narrow 160-cell mine has no tree-free spot in about a fifth of the seeds: then a tree stands in front of the wall, never the door)
    let trees = 0;
    for (const t of mine.trees || []) { if (t.x > x0 - TREE_MARGIN && t.x < x0 + MUSEUM_W + TREE_MARGIN) trees += 100; if (Math.abs(t.x - (x0 + MUSEUM_W / 2)) < 5) trees += 1000; }
    const score = (lo - hi) + trees + (first - x0) * 0.1;
    if (!best || score < best.score) best = { score, x0, hi, lo };
  }
  if (!best) best = { x0: Math.max(2, first), hi: mine.shop.y, lo: mine.shop.y };
  const x0 = best.x0;
  return { x0, x1: x0 + MUSEUM_W, cx: x0 + MUSEUM_W / 2, y: best.hi, low: best.lo, posts: [x0 + 1, x0 + 4, x0 + 11, x0 + 14] };
}
