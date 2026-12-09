// Buildable structures (C menu). Costs drawn from storage first, then backpack.
// size in cells; relic 'cheapLadder' halves wood costs (rounded up).
export const RECIPES = [
  { id: 'ladder', name: 'build.ladder', cost: { wood: 1 }, size: { w: 1, h: 8 }, layer: 1 },
  { id: 'platform', name: 'build.platform', cost: { wood: 2 }, size: { w: 8, h: 1 }, layer: 2 },
  { id: 'rope', name: 'build.rope', cost: { rope: 1 }, size: { w: 1, h: 40 }, layer: 3 },   // hangs down until solid, max 40 cells (10 m)
  { id: 'beacon', name: 'build.beacon', cost: {}, size: { w: 3, h: 4 }, layer: 4 },         // needs an owned, unplaced beacon
  { id: 'elevator', name: 'build.elevator', cost: { wood: 2 }, size: { w: 5, h: 8 }, layer: 5 },   // needs the elevator kit; 2 wood per 2 m of rails (the real cost is per laid cell, see elevatorBuild.js)
];
export const RECIPE_INDEX = Object.fromEntries(RECIPES.map(r => [r.id, r]));
