// Event level (phase 5, chunk 11): the small level of a rotating map event (map/data/events.js). Pure data.
// EVENT_GEN_VERSION pins what generateEvent() produces for (seed, theme, tier, scale): the level is never saved, so the same event must always give the same level
// (the prize, the vein layout, tests). Change the layout only behind a new version.
export const EVENT_GEN_VERSION = 1;
export const EVENT_LEVEL = {
  W: 160,                        // cells wide (40 m)
  DEPTH_M: 24,                   // 24 m of rock: 160 x 126 cells with the sky and the bedrock floor (about 1/4 of a phone-sized home mine)
  // Theme value at base prices by the event's quality tier (2 Epätavallinen .. 5 Legendaarinen): the cells of each theme mineral are value x share / (price x yield).
  // About 2.5-7 k$ before the shop bonus: 2-5 min of late-game income (1 500-1 800 $/min) for 5-10 min of play, the same band as a far vault or a mineral cache.
  VALUE: [0, 2000, 2500, 3500, 5000, 7000, 9000],
  BLOB_CELLS: 28,                // cells per theme blob (a mineral gets ceil(cells / 28) blobs, at most MAX_BLOBS)
  MAX_BLOBS: 14,
  BAND: { Common: [0.08, 1], Uncommon: [0.08, 1], Rare: [0.15, 1], Epic: [0.4, 1], Legendary: [0.6, 1] },   // where a blob centre may sit, as a share of the rock depth (rarer = deeper)
  SNOW_M: 1.25, ICE_M: [7, 11],  // glacier melt: a snow cap, then glacier ice down to 7-11 m (noisy), over the host rock
  SHOP_GROUND_ROWS: 4,           // protected rows under the event shop (it cannot be undermined)
  ENTRANCE_DX: 4,                // the player lands this many cells right of the shop
};
