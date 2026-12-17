// Map discoveries for the MVP. Chance per passable hex, by distance ring from home.
// Deposit rarity weights per ring: [Common, Uncommon, Rare] (Epic/Legendary come in later phases).
export const RINGS = [
  { maxD: 4, rarity: [70, 30, 0], w: 1 },
  { maxD: 12, rarity: [25, 55, 20], w: 1.5 },
  { maxD: Infinity, rarity: [5, 45, 50], w: 2.5 },
];
export const CHANCE = { deposit: 0.12, relic: 0.015, tower: 0.02, drill: 0.015 };
// Drill sites deepen the home mine (see js/mine/data/depth.js). One is guaranteed at DRILL_GUARANTEE_D.
export const DRILL_MIN_D = 3;
export const DRILL_GUARANTEE_D = 7;
export const RELIC_MIN_D = 4;
export const TOWER_RADIUS = 5;
export const VIEW_RADIUS = 2;
// which mats can appear as deposits, by rarity (repeated ids weigh more); rarity weights per ring above keep the Rare ones further out.
// DEPOSIT_MATS is the original list: existing unclaimed deposits keep their mineral. A second roll (P_NEW, see mapgen) picks from
// DEPOSIT_MATS_NEW instead (the phase-1 minerals). Chalk is filler and never a deposit.
export const DEPOSIT_MATS = {
  Common: ['coal'],
  Uncommon: ['iron', 'copper', 'tin', 'quartz'],
  Rare: ['silver'],
};
export const P_NEW = 30;   // percent of deposits that come from the new list
export const DEPOSIT_MATS_NEW = {
  Common: ['schist'],
  Uncommon: ['soapstone', 'slate'],
  Rare: ['malachite', 'gold', 'garnet'],
};

// ---- phase 2 (map biomes). Everything below only rolls on hexes that had NO discovery before, so existing finds never change.
export const BIOME_MIN_D = 6;                 // biome regions (tint) start at this distance from home
export const BIOME_SITE_RANGE = { bog: [6, 9], karst: [10, 14], desert: [15, 20], volcanic: [18, 24], fells: [12, 18] };   // guaranteed biome site distance (inclusive)
export const BIOME_SITE_RADIUS = 2;           // a site always sits in a region of its biome at least this wide
export const BIOME_REACH_D = 22;              // reachability search limit for the guaranteed bog / karst / desert sites (shared: raising it would move the desert site)
export const CHANCE2 = { biomeDeposit: 0.07, leadZinc: 0.025, leadZincHill: 0.05, leadZincMinD: 3 };
// Biome deposits, only inside a region of that biome. wt = weight in the pick, minD = nearest distance (Epics only in ring 3, d > 12).
export const DEPOSIT_MATS_BIOME = {
  bog: [{ mat: 'amber', wt: 3, minD: 6 }, { mat: 'bogoak', wt: 1, minD: 13 }],
  karst: [{ mat: 'marble', wt: 3, minD: 6 }, { mat: 'fossil', wt: 2, minD: 6 }, { mat: 'fluorite', wt: 2, minD: 8 }],
  desert: [{ mat: 'opal', wt: 1, minD: 13 }],
  volcanic: [{ mat: 'chalcedony', wt: 3, minD: 14 }, { mat: 'obsidian', wt: 1, minD: 18 }],
  fells: [{ mat: 'scheelite', wt: 1, minD: 13 }],
};
export const DEPOSIT_MATS_ANY = ['lead', 'zinc'];

// ---- phase 4 (volcanic biome). Regions are carved only out of hexes that the phase-2 overlay calls 'home', from VOLCANIC_MIN_D outward.
export const VOLCANIC_MIN_D = 14;
export const VOLCANIC_REACH_D = 28;           // the volcanic site has its own reachability search (BIOME_REACH_D stays 22)
export const VOLCANIC_SITE_RADIUS = 2;        // home hexes within this many hexes of the site are always volcanic
export const VOLCANIC_NOISE = { scale: 6, thr: 0.68 };   // value-noise threshold: higher = fewer volcanic hexes
export const CHANCE4 = { volcanicDeposit: 0.07 };

// ---- phase 4, chunk 4 (special finds that change the NEXT mine). Rolled with their own hash salts, only on passable hexes that have no find in hexAt.
export const SPECIAL_KINDS = ['geode', 'pipe'];
export const SPECIAL_MIN_D = 12;               // geode fields start this far from home
export const SPECIAL_GEODE_GUARANTEE = [12, 16];   // one geode field is guaranteed in this distance range
export const SPECIAL_PIPE_NEAR = 3;            // one pipe is guaranteed within this many hexes of the volcanic site
export const CHANCE5 = { geode: 0.003, pipe: 0.004 };   // per free hex: geode anywhere from SPECIAL_MIN_D, pipe only on volcanic hexes

// ---- phase 4, chunk 5: the ancient map ({type:'ancientMap'}). Same layer as the special finds (hexAtFull), its own hash salts, only on a free passable hex.
export const ANCIENT_MIN_D = 9;                // the ancient map appears this far from home
export const CHANCE6 = { ancientMap: 0.01 };   // per free hex

// ---- phase 4, chunk 6/7: the abandoned mine ({type:'abandoned'}): a separate small level, entered from the map card, one visit only. Its own hash salt; only on a free passable hex.
export const ABANDONED_MIN_D = 8;              // abandoned mines appear this far from home
export const ABANDONED_GUARANTEE = [9, 13];    // one is guaranteed in this distance range
export const CHANCE7 = { abandoned: 0.007 };   // per free hex

// ---- phase 4.5, chunk 7: the gear cache ({type:'cache', kind:'heat'|'cold'}, tier 2 gear). Same layer as the abandoned mine (hexAtFull), its own hash salts, only on a free passable hex.
export const CACHE_MIN_D = 10;                 // gear caches appear this far from home
export const CACHE_GUARANTEE = [14, 20];       // one heat cache is guaranteed in this distance range (a reachable free hex)
export const CACHE_COLD_NEAR = 4;              // one cold cache is guaranteed within this many hexes of the fells site (chunk 8; none until the fells exist)
export const CACHE_VOLCANIC_NEAR = 2;          // a hex within this many hexes of a volcanic hex rolls heat gear
export const CHANCE8 = { cache: 0.0035 };      // per free hex
export const CACHE_TIER = 2;                   // caches hold T2 gear

// ---- phase 4.5, chunk 8: the fells (Tunturi). A layer on top of hexAtFull (hexAtFells): only a hex that is 'home' and has NO find at all can become fells (tint, the site, scheelite deposits),
// so no earlier terrain, tint or find ever changes. Regions lie near mountain hexes; the site has its own reachability search and always sits in a small region.
export const FELLS_MIN_D = 10;                 // fells regions start this far from home (above HOME_MAX 8 of the travelling merchant)
export const FELLS_REACH_D = 26;               // own reachability search of the fells site (BIOME_REACH_D and VOLCANIC_REACH_D stay)
export const FELLS_SITE_RADIUS = 2;            // free home hexes within this many hexes of the site are always fells
export const FELLS_MOUNTAIN_R = 2;             // a region hex lies within this many hexes of a mountain hex
export const FELLS_NOISE = { scale: 5, thr: 0.4 };   // value-noise threshold on the hexes near mountains: higher = fewer fells hexes
export const CHANCE9 = { fellsDeposit: 0.07 };

// ---- phase 5, chunk 10: Mestaripaja (master workshop), map code 1. A layer on top of hexAtFells (hexAtWorkshop): only a passable hex with NO find after every earlier layer can hold one,
// with its own hash salt, so no earlier terrain, tint or find ever changes. One is guaranteed at distance 12-16 on a reachable free hex. (Map codes 2 / 3 roll their own, frozen.)
export const WORKSHOP_MIN_D = 12;              // random workshops from this distance
export const WORKSHOP_GUARANTEE = [12, 16];    // the guaranteed one
export const WORKSHOP_REACH_D = 18;            // its reachability search (a walk that stays within 18 of home)
export const CHANCE10 = { workshop: 0.005 };   // per free hex (plan: 0.5 %)

// ---- phase 5, chunk 11b: Mineraalikätkö (mineral cache, {type:'mineralCache'}), map code 1. A layer on top of hexAtWorkshop (hexAtHoard): only a passable hex with NO find after every earlier
// layer (workshops included) can hold one, with its own hash salt, so no earlier terrain, tint or find ever changes. One is guaranteed at distance 9-13 on a reachable free hex (at least
// Epätavallinen). Map codes 2 / 3 placed theirs in their frozen generators (the same disc type); they only became openable here.
export const HOARD_MIN_D = 7;                  // random caches from this distance
export const HOARD_GUARANTEE = [9, 13];        // the guaranteed one
export const HOARD_REACH_D = 15;               // its reachability search (a walk that stays within 15 of home)
export const CHANCE11 = { hoard: 0.0025 };     // per free hex (plan: 0.25 %)
