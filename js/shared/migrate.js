// Save migrations. migrations[i] upgrades a state from version i+1 to i+2.
import { SAVE_VERSION, newGame } from './state.js';
import { TOOL_LINES, ALL_LINES, maxLevelOf, WORKSHOP_ORDER } from '../shop/data/upgrades.js';
import { sanitizeWorkshops } from '../map/model/workshop.js';
import { BUYABLE_TOOLS, GADGETS } from '../mine/data/tools.js';
import { unlockedFor, mineDepth } from '../map/model/claims.js';
import { sanitizeTier, sanitizeAffixes, qualityAt, affixesAt } from '../map/model/quality.js';
import { createMarket, sanitizeMarket } from '../shop/model/market.js';
import { createOrders, sanitizeOrders } from '../shop/model/orders.js';
import { sanitizeMapCode } from '../map/model/mapApi.js';
import { sanitizeBridges } from '../map/model/bridges.js';
import { sanitizeEvents } from '../map/model/events.js';
import { sanitizeHoards } from '../map/model/hoardMap.js';
import { createWanderer, sanitizeWanderer } from '../map/model/wanderer.js';
import { sanitizeContracts } from '../shop/model/contracts.js';
import { createMuseum, sanitizeMuseum } from '../shop/model/museum.js';
import { sanitizeBiome, sanitizeZones } from '../mine/data/biomes.js';
import { sanitizeElevator } from '../mine/model/elevator.js';
import { FEATURES, CHAMBER } from '../mine/data/features.js';
import { DEPTH } from '../mine/data/depth.js';
const MAX_M = DEPTH.MAX_M;
import { SPECIAL_KINDS } from '../map/data/discoveries.js';

/** Mine width in cells: 160 (phones, every mine made before widths existed) or 320 (new desktop mines). Anything else is 160. */
export const MINE_WIDTHS = [160, 320, 480, 640];   // 480 = the v6 mines of the first builds, 640 = new desktop mines from generator v7
export function sanitizeFeatures(f) {
  const n = (v, max) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
  return { geodes: n(f && f.geodes, FEATURES.MAX_GEODES), pipes: n(f && f.pipes, FEATURES.MAX_PIPES) };
}
/**
 * A pinned treasure chamber {x, y, opened, d}: whole cells inside a mine of this width, or null. y is clamped so the shell fits above the mine floor (mine depth
 * `depthM`); d (the loot depth, metres) is clamped to 50-150 and defaults to the current depth.
 */
export function sanitizeChamber(c, width = 160, depthM = 50) {
  if (!c || typeof c !== 'object' || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  const x = Math.round(c.x), hx = CHAMBER.ROOM_W / 2 + CHAMBER.WALL, hy = CHAMBER.ROOM_H / 2 + CHAMBER.WALL;
  const yMax = 24 + Math.round(depthM * 4) - hy, y = Math.min(Math.round(c.y), yMax);
  if (x < hx + 3 || x > width - hx - 3 || y < 24 + 8 + hy) return null;
  const d = Math.min(Math.max(MAX_M, depthM), Math.max(50, Math.round(Number.isFinite(c.d) ? c.d : depthM)));
  return { x, y, opened: c.opened === true, d, ...(Number.isInteger(c.tier) && c.tier >= 1 && c.tier <= 6 ? { tier: c.tier } : {}) };   // tier = the chest's quality (v6 mines pin it at creation; none = pays the old formula)
}
/** mine.deposits: { [mineral index]: { k: 'q,r', tier, affixes } } pinned by a v6 mine; older mines have none. */
export function sanitizeDeposits(d, genVersion) {
  const out = {};
  if (genVersion < 6 || !d || typeof d !== 'object' || Array.isArray(d)) return out;
  for (const m of Object.keys(d)) {
    const x = d[m];
    if (!/^\d+$/.test(m) || !x || typeof x !== 'object') continue;
    out[m] = { k: typeof x.k === 'string' ? x.k : '', tier: sanitizeTier(x.tier), affixes: sanitizeAffixes(x.affixes) };
  }
  return out;
}
export const sanitizeWidth = (w) => (MINE_WIDTHS.includes(w) ? w : 160);

export const migrations = [
  // v1 -> v2: minerals are unlocked by map claims, the mine deepens via drill sites. The generator changed too
  // (GEN_VERSION 2), so main.js starts the mine terrain fresh; money, items, map and claims are kept.
  (state) => {
    state.map = state.map || {};
    state.map.drills = state.map.drills || [];
    state.mine = state.mine || {};
    if (state.mine.genVersion == null) state.mine.genVersion = 1;   // pre-versioning mine: main.js starts it fresh. Existing versions are never bumped here.
    state.mine.unlocked = unlockedFor(state.map.claims || []);
    return state;
  },
  // v2 -> v3: trees are felled with the new axe only; put it in the first free hotbar slot (last slot when the bar is full).
  (state) => {
    const pl = state.player || (state.player = {});
    const hb = Array.isArray(pl.hotbar) ? pl.hotbar : null;
    if (hb && !hb.includes('axe')) {
      const free = hb.indexOf(null);
      if (free >= 0) hb[free] = 'axe'; else hb[hb.length - 1] = 'axe';
    }
    // cell size 3/4/5 px becomes a zoom % over the 4 px base
    const st = state.settings || (state.settings = {});
    if (st.cellPx && st.cellPx !== 4 && st.zoom == null) { st.zoom = Math.round(st.cellPx / 4 * 100); st.cellPx = 4; }
    return state;
  },
  // v3 -> v4: living mineral prices (state.market) start fresh.
  (state) => {
    state.market = createMarket(state.seed || 1);
    return state;
  },
  // v4 -> v5: order board (state.orders) starts empty and fills on the first tick.
  (state) => {
    state.orders = createOrders();
    return state;
  },
  // v5 -> v6: travelling merchant (state.wanderer) and price contracts (state.contracts); upgrade lines reach level 15 (nothing to convert).
  (state) => {
    state.wanderer = createWanderer({ seed: state.seed || 1, map: state.map }, state.map && state.map.pos);   // never on the player's hex
    state.contracts = [];
    return state;
  },
  // v6 -> v7: biomes (phase 2). Every existing mine is the home mine and keeps its genVersion; the next mine is a home mine too.
  (state) => {
    state.mine = state.mine || {};
    if (!state.mine.biome) state.mine.biome = 'home';
    state.map = state.map || {};
    if (!state.map.nextBiome) state.map.nextBiome = 'home';
    return state;
  },
  // v7 -> v8: biome sites claimed on the map (state.map.biomes) unlock biomes for the next mine. None yet.
  (state) => {
    state.map = state.map || {};
    state.map.biomes = [];
    return state;
  },
  // v8 -> v9: tools (phase T1). Bought tools (player.owned) start empty, the four tool upgrade lines start at 0.
  (state) => {
    const pl = state.player || (state.player = {});
    pl.owned = [];
    pl.upgrades = pl.upgrades || {};
    for (const k of Object.keys(TOOL_LINES)) pl.upgrades[k] = 0;
    return state;
  },
  // v9 -> v10: dynamite (phase T2). The stick count starts at 0; the kit is a bought tool (player.owned); the two blast upgrade lines start at 0.
  (state) => {
    const pl = state.player || (state.player = {});
    pl.upgrades = pl.upgrades || {};
    for (const k of ['blastRadius', 'blastYield']) if (pl.upgrades[k] === undefined) pl.upgrades[k] = 0;
    state.storage = state.storage || { items: {} };
    state.storage.items = state.storage.items || {};
    if (state.storage.items.dynamite === undefined) state.storage.items.dynamite = 0;
    return state;
  },
  // v10 -> v11: grappling hook + scanner (phase T3). The hook is a bought tool (player.owned), its Pituus line starts at 0, gadgets (no hotbar slot) start unowned.
  (state) => {
    const pl = state.player || (state.player = {});
    pl.upgrades = pl.upgrades || {};
    if (pl.upgrades.hookLen === undefined) pl.upgrades.hookLen = 0;
    pl.gadgets = { scanner: false };
    return state;
  },
  // v11 -> v12: museum (phase 2). Nothing donated yet, no grant paid; it lives on the player save and survives new mines.
  (state) => {
    state.museum = createMuseum();
    return state;
  },
  // v12 -> v13: elevator. No kit owned, no shaft in the current mine (the cabin lives in state.mine.elevator = {x, top, bot, y}).
  (state) => {
    const pl = state.player || (state.player = {});
    pl.elevator = { owned: 0 };
    state.mine = state.mine || {};
    state.mine.elevator = null;
    return state;
  },
  // v13 -> v14: hot zone (phase 4, chunk 3). The cooling vest gadget starts unowned. Body heat is runtime-only (never saved); the magma pockets are part of generator v5, so older mines are untouched.
  (state) => {
    const pl = state.player || (state.player = {});
    pl.gadgets = pl.gadgets && typeof pl.gadgets === 'object' ? pl.gadgets : { scanner: false };
    if (pl.gadgets.coolVest === undefined) pl.gadgets.coolVest = false;
    return state;
  },
  // v14 -> v15: geodes and kimberlite pipes (phase 4, chunk 4). No special finds claimed yet; the current mine has no pinned features (it stays exactly as it was generated).
  (state) => {
    state.map = state.map || {};
    state.map.special = [];
    state.mine = state.mine || {};
    state.mine.features = { geodes: 0, pipes: 0 };
    return state;
  },
  // v15 -> v16: ancient map and treasure chamber (phase 4, chunk 5). No map held; the current mine has no chamber.
  (state) => {
    state.map = state.map || {};
    state.map.ancientMaps = 0;
    state.mine = state.mine || {};
    state.mine.chamber = null;
    return state;
  },
  // v16 -> v17: abandoned mine as a level scene (phase 4, chunk 7). No mine visited yet; no level is open (the level scene is never saved: a save made inside one loads on the map).
  (state) => {
    state.map = state.map || {};
    state.map.abandoned = {};
    state.level = null;
    return state;
  },
  // v17 -> v18: new-mine choices (phase 4.5 chunk 4). Zone toggles replace the single biome choice (nextBiome is dropped), the ancient map is optional, old mines have no zones / pinned
  // deposits. Every claim is appraised once (tier + affixes stored, the collection points follow the tier), the best claim of each mineral becomes active, a toast lists the result.
  // The current mine is not touched (its terrain, boosts and genVersion stay), mines with genVersion < 6 ignore quality.
  (state) => {
    const m = state.map = state.map || {}, mine = state.mine = state.mine || {};
    m.zonesOff = []; m.useAncient = false; m.mythic = null; delete m.nextBiome;
    if (!(mine.genVersion === 6 && Array.isArray(mine.zones))) mine.zones = [];   // a v6 mine of the dev builds keeps its pinned zone list
    if (!Array.isArray(mine.lodesSeen)) mine.lodesSeen = [];
    mine.deposits = {};
    const seed = state.seed || 1, claims = Array.isArray(m.claims) ? m.claims : [], counts = [0, 0, 0, 0, 0, 0, 0];
    for (const c of claims) {
      if (!c || !Number.isInteger(c.q) || !Number.isInteger(c.r)) continue;
      if (c.tier === undefined) { c.tier = qualityAt(seed, c.q, c.r); c.affixes = affixesAt(seed, c.q, c.r, c.tier, Number(c.mat)); counts[sanitizeTier(c.tier)]++; }
    }
    const act = m.active && typeof m.active === 'object' && !Array.isArray(m.active) ? m.active : {}, best = {};
    for (const c of claims) {
      if (!c || !Number.isInteger(c.q) || !Number.isInteger(c.r)) continue;
      const k = String(Number(c.mat)), b = best[k];
      if (!b || sanitizeTier(c.tier) > sanitizeTier(b.tier)) best[k] = c;   // ties: the earliest claim stays
    }
    for (const k of Object.keys(best)) if (act[k] === undefined || !claims.some((c) => c && String(Number(c.mat)) === k && c.q + ',' + c.r === act[k])) act[k] = best[k].q + ',' + best[k].r;
    m.active = act;
    if (counts.some((n) => n > 0)) m.appraisal = counts;   // one-time toast (main.js shows it and deletes the field)
    return state;
  },
  // v18 -> v19: temperature, exposure and instruments (phase 4.5, chunk 6). The cooling vest becomes heat gear tier 1 (no refund); both instruments are free for
  // saves that had the HUD numbers; coolVest is left as a dead key (the gadget sanitizer strips it).
  (state) => {
    const pl = state.player || (state.player = {});
    const gd = pl.gadgets && typeof pl.gadgets === 'object' ? pl.gadgets : (pl.gadgets = {});
    pl.gear = { heat: gd.coolVest === true ? 1 : 0, cold: 0 };
    if (gd.coolVest === true) pl.gearNote = true;   // one-time toast (main.js shows it and deletes the field)
    gd.thermometer = true; gd.depthGauge = true;
    return state;
  },
  // v19 -> v20: gear on the map (phase 4.5, chunk 7). No gear cache is claimed yet and the merchant has sold no gear (map.revealed ideas ride on map.explored: no new key).
  (state) => {
    const m = state.map || (state.map = {});
    m.caches = [];
    if (state.wanderer && typeof state.wanderer === 'object') delete state.wanderer.gearSold;
    return state;
  },
  // v20 -> v21: elevator chest (Hissin arkku). Not bought yet; player.elevator = { owned, chest }.
  (state) => {
    const pl = state.player || (state.player = {});
    if (pl.elevator && typeof pl.elevator === 'object') { if (pl.elevator.chest === undefined) pl.elevator.chest = 0; }
    else pl.elevator = { owned: 0, chest: 0 };
    return state;
  },
  // v21 -> v22: Mestaripaja (phase 5, chunk 10). No workshop claimed yet; the three workshop lines start at level 0.
  (state) => {
    const m = state.map || (state.map = {});
    m.workshops = [];
    const pl = state.player || (state.player = {});
    const u = pl.upgrades && typeof pl.upgrades === 'object' ? pl.upgrades : (pl.upgrades = {});
    for (const k of WORKSHOP_ORDER) u[k] = 0;
    return state;
  },
  // v22 -> v23: event levels (phase 5, chunk 11). No event visited yet (map.events: visited / prize-taken per event key).
  (state) => {
    const m = state.map || (state.map = {});
    m.events = {};
    return state;
  },
  // v23 -> v24: Mineraalikätkö (phase 5, chunk 11b). No cache opened yet and no best cache value.
  (state) => {
    const m = state.map || (state.map = {});
    m.hoards = {};
    const st = state.stats || (state.stats = { playMs: 0 });
    st.hoardBest = 0;
    return state;
  },
  // v24 -> v25: Kiila ja lekka (phase 5, chunk 12). The current mine was made before fault seams existed: it stays without them (only new mines get faults);
  // the two wedge lines start at level 0.
  (state) => {
    const mine = state.mine || (state.mine = {});
    mine.faults = false;
    const pl = state.player || (state.player = {});
    const u = pl.upgrades && typeof pl.upgrades === 'object' ? pl.upgrades : (pl.upgrades = {});
    u.wedgeDepth = 0; u.swingPower = 0;
    return state;
  },
  // v25 -> v26 (multiplayer M3): a save blob may be a multiplayer world (kind 'mp': party + cash log next to the state, js/shared/mpWorld.js). The state itself is unchanged.
  (state) => state,
];

/** map.abandoned: { 'q,r': { visited: true, opened, active } } for whole-number hexes only (a hand-edited / corrupt entry is dropped). */
export function sanitizeAbandoned(a) {
  const out = {};
  if (!a || typeof a !== 'object' || Array.isArray(a)) return out;
  for (const k of Object.keys(a)) {
    if (!/^-?\d+,-?\d+$/.test(k) || !a[k] || typeof a[k] !== 'object') continue;
    out[k] = { visited: true, opened: a[k].opened === true, active: a[k].active === true };
  }
  return out;
}

/** The most money (and steps, and of one item) a save may hold: far above any real game, small enough that sums and display stay exact. */
export const MONEY_MAX = 1e15;
/** A stored amount -> a finite number in 0..max. A numeric string counts as its number; anything else (NaN, Infinity, objects, junk text) is 0. */
export function sanitizeAmount(v, max = MONEY_MAX) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
}

// Fill keys missing from an older/partial state with defaults (never overwrites existing values).
export function withDefaults(state, defaults) {
  if (defaults === null || typeof defaults !== 'object' || Array.isArray(defaults)) return state === undefined ? defaults : state;
  const out = (state && typeof state === 'object' && !Array.isArray(state)) ? state : {};
  for (const k of Object.keys(defaults)) {
    if (out[k] === undefined) out[k] = JSON.parse(JSON.stringify(defaults[k]));
    else if (defaults[k] && typeof defaults[k] === 'object' && !Array.isArray(defaults[k]) && k !== 'items') out[k] = withDefaults(out[k], defaults[k]);
  }
  return out;
}

// saved = { v, state, mineDelta } (or a bare state). Returns a state at SAVE_VERSION.
export function migrate(saved) {
  if (!saved || typeof saved !== 'object') throw new Error('bad save');
  let state = saved.state || saved;
  let v = saved.v || state.v || 1;
  if (v > SAVE_VERSION) throw new Error('save is from a newer version');
  while (v < SAVE_VERSION) {
    const fn = migrations[v - 1];
    if (!fn) throw new Error('missing migration from v' + v);
    state = fn(state) || state;
    v++;
  }
  state.v = SAVE_VERSION;
  if (state.mine && typeof state.mine === 'object' && state.mine.width === undefined) state.mine.width = 160;   // mines made before widths existed stay 160 wide
  const out = withDefaults(state, newGame(state.seed || 1));
  out.market = sanitizeMarket(out.market, out.seed || 1);   // a hand-edited / corrupt market must not poison prices
  out.orders = sanitizeOrders(out.orders);               // same for the order board
  out.map.version = sanitizeMapCode(out.map.version);   // map code first: the merchant below is placed on that map. 1 = classic continent (missing = 1), 2 = Saaristo, 3 = Manner. No SAVE_VERSION bump
  if (out.map.version === 2) out.map.bridges = sanitizeBridges(out.map.bridges); else delete out.map.bridges;   // K5: the built bridges of a Saaristo save: canonical keys, real neighbour pairs, joined to the start island; the other maps have none (no SAVE_VERSION bump)
  out.wanderer = sanitizeWanderer(out.wanderer, { seed: out.seed || 1, map: out.map });   // hand-edited / corrupt merchant must stay on a reachable hex
  out.contracts = sanitizeContracts(out.contracts);
  out.museum = sanitizeMuseum(out.museum);               // only real specimens, only real grant milestones
  out.mine.biome = sanitizeBiome(out.mine.biome);        // an unknown / hand-edited biome id is the home mine
  out.map.biomes = [...new Set(Array.isArray(out.map.biomes) ? out.map.biomes : [])].filter((b) => b !== 'home' && sanitizeBiome(b) === b);   // only real biome ids
  delete out.map.nextBiome;                              // replaced by the zone toggles (v18)
  out.map.zonesOff = sanitizeZones(Array.isArray(out.map.zonesOff) ? out.map.zonesOff : []);   // zone kinds the player switched off for the next mine
  out.map.useAncient = out.map.useAncient === true;
  if (out.map.appraisal !== undefined && !(Array.isArray(out.map.appraisal) && out.map.appraisal.length === 7 && out.map.appraisal.every((n) => Number.isInteger(n) && n >= 0))) delete out.map.appraisal;
  out.mine.width = sanitizeWidth(out.mine.width);
  out.mine.zones = out.mine.genVersion >= 6 && Array.isArray(out.mine.zones) ? sanitizeZones(out.mine.zones) : [];   // pinned zone list of a v6 mine: real kinds, canonical order (older mines have none)
  out.mine.deposits = sanitizeDeposits(out.mine.deposits, out.mine.genVersion);
  { const L = out.mine.lahde; if (L && typeof L === 'object' && Number.isInteger(L.n) && L.n >= 0 && Number.isFinite(L.t) && L.t >= 0) out.mine.lahde = { n: Math.min(L.n, 1e6), t: L.t }; else delete out.mine.lahde; }   // Lähde (6b): veins grown in this mine and the time of the last one
  out.mine.lodesSeen = Array.isArray(out.mine.lodesSeen) && out.mine.lodesSeen.every((b) => Number.isInteger(b) && b >= 0 && b < 1256) ? [...new Set(out.mine.lodesSeen)] : [];   // lode ids already met in this mine: 50 m bands (< 1000) and guaranteed lodes (1000 + mineral index)
  out.mine.faults = out.mine.faults === true;                       // fault seams (chunk 12): a pinned flag of the current mine, plain true / false
  out.mine.features = sanitizeFeatures(out.mine.features);          // pinned structure counts of the current mine: whole numbers inside the caps
  out.mine.chamber = out.mine.genVersion >= 5 ? sanitizeChamber(out.mine.chamber, out.mine.width, mineDepth(out)) : null;   // a chamber needs generator v5 and a place inside the mine
  out.level = null;                                                  // the level scene is runtime only: whatever a save says, it loads on the map / in the home mine
  out.map.abandoned = sanitizeAbandoned(out.map.abandoned);          // visited abandoned mines: whole hexes, { visited: true, opened: boolean }
  out.map.events = sanitizeEvents(out.map.events);                  // visited events (chunk 11): keys 'slot.j', { visited: true, prize: boolean }
  out.map.hoards = sanitizeHoards(out.map.hoards);                  // used mineral caches (chunk 11b): whole hexes, { used, tier, alloc, plan, run, res }
  if (out.stats && typeof out.stats === 'object') out.stats.hoardBest = Number.isFinite(out.stats.hoardBest) && out.stats.hoardBest > 0 ? Math.round(out.stats.hoardBest * 100) / 100 : 0;
  if (out.scene !== 'map' && out.scene !== 'mine') out.scene = 'mine';
  out.map.ancientMaps = Number.isFinite(out.map.ancientMaps) ? Math.min(CHAMBER.MAX_HELD, Math.max(0, Math.floor(out.map.ancientMaps))) : 0;
  const seenSp = new Set();                                          // claimed special finds: real kinds on whole hexes, once each
  out.map.special = (Array.isArray(out.map.special) ? out.map.special : []).filter((c) => c && Number.isInteger(c.q) && Number.isInteger(c.r) && SPECIAL_KINDS.includes(c.kind) && !seenSp.has(c.q + ',' + c.r) && seenSp.add(c.q + ',' + c.r)).map((c) => ({ q: c.q, r: c.r, kind: c.kind }));
  { const seenC = new Set();                                          // claimed gear caches: real kinds on whole hexes, once each
    out.map.caches = (Array.isArray(out.map.caches) ? out.map.caches : []).filter((c) => c && Number.isInteger(c.q) && Number.isInteger(c.r) && (c.kind === 'heat' || c.kind === 'cold') && !seenC.has(c.q + ',' + c.r) && seenC.add(c.q + ',' + c.r)).map((c) => ({ q: c.q, r: c.r, kind: c.kind })); }
  out.map.workshops = sanitizeWorkshops(out.map.workshops);         // claimed workshops (chunk 10): whole hexes, once each, in claim order
  out.map.off = (Array.isArray(out.map.off) ? out.map.off : []).filter((x) => (typeof x === 'number' && Number.isFinite(x)) || SPECIAL_KINDS.includes(x));   // off-switches: mineral ids and 'geode' / 'pipe'
  out.map.claims = (Array.isArray(out.map.claims) ? out.map.claims : []).filter((c) => c && typeof c === 'object' && Number.isInteger(c.q) && Number.isInteger(c.r) && Number.isInteger(Number(c.mat)));   // only real claims
  for (const c of out.map.claims) {   // find quality (chunk 3b, fields ride along): a claim keeps a tier 0-6 and known affix ids; claims from before quality have neither (Perus)
    if (c.tier !== undefined) c.tier = sanitizeTier(c.tier); if (c.affixes !== undefined) c.affixes = sanitizeAffixes(c.affixes);
  }
  const act = out.map.active && typeof out.map.active === 'object' && !Array.isArray(out.map.active) ? out.map.active : null;   // map.active: { mat: 'q,r' } of a claim that exists
  if (act) { for (const m of Object.keys(act)) if (!(Array.isArray(out.map.claims) && out.map.claims.some((c) => c && String(c.mat) === m && c.q + ',' + c.r === act[m]))) delete act[m]; out.map.active = act; } else delete out.map.active;
  out.map.mythic = Number.isInteger(out.map.mythic) ? out.map.mythic : null;
  const ev = out.player.elevator && typeof out.player.elevator === 'object' ? out.player.elevator : {};   // 0 or 1 kit; a placed shaft needs the kit
  out.mine.elevator = sanitizeElevator(out.mine.elevator, out.mine.width);
  const evOwned = ev.owned >= 1 || out.mine.elevator ? 1 : 0;
  out.player.elevator = { owned: evOwned, chest: evOwned && ev.chest === 1 ? 1 : 0 };   // the chest needs the kit
  for (const k of [...new Set([...ALL_LINES, ...WORKSHOP_ORDER, ...Object.keys(out.player.upgrades)])]) { const v = out.player.upgrades[k]; out.player.upgrades[k] = Number.isFinite(v) ? Math.min(maxLevelOf(k), Math.max(0, Math.floor(v))) : 0; }   // every known line has a level (a line added later starts at 0); never past the line's maximum
  out.player.owned = [...new Set(Array.isArray(out.player.owned) ? out.player.owned : [])].filter((id) => BUYABLE_TOOLS.includes(id));   // only real buyable tool ids
  const gd = out.player.gadgets && typeof out.player.gadgets === 'object' ? out.player.gadgets : {};   // only known gadgets, true / false
  out.player.gadgets = Object.fromEntries(GADGETS.map((g) => [g, gd[g] === true]));
  const gr = out.player.gear && typeof out.player.gear === 'object' ? out.player.gear : {};   // gear tiers: whole numbers 0..3
  const tier = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(3, Math.floor(v))) : 0);
  out.player.gear = { heat: tier(gr.heat), cold: tier(gr.cold) };
  if (out.player.gearNote !== true) delete out.player.gearNote;
  out.money = sanitizeAmount(out.money, MONEY_MAX);           // money and steps: finite, 0..cap (a numeric string is read as its number; junk is 0)
  out.player.steps = Math.floor(sanitizeAmount(out.player.steps, MONEY_MAX));
  for (const key of ['storage', 'backpack']) {               // item amounts: finite numbers >= 0; junk entries are dropped
    if (!out[key] || typeof out[key] !== 'object' || Array.isArray(out[key])) out[key] = { items: {} };
    const bag = out[key], items = bag.items && typeof bag.items === 'object' && !Array.isArray(bag.items) ? bag.items : {}, clean = {};
    for (const k of Object.keys(items)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const v = typeof items[k] === 'string' && items[k].trim() !== '' ? Number(items[k]) : items[k];
      if (Number.isFinite(v) && v >= 0) clean[k] = Math.min(v, MONEY_MAX);
    }
    if (items.dynamite !== undefined) clean.dynamite = Math.floor(clean.dynamite || 0);   // stick counts are whole numbers (a junk count is 0, as before)
    bag.items = clean;
  }
  const hb = out.player.hotbar;                      // hotbar grew from 9 to 10 slots (key 0): pad older saves
  if (Array.isArray(hb)) while (hb.length < 10) hb.push(null);
  if (Array.isArray(hb)) for (let i = 0; i < hb.length; i++) if (BUYABLE_TOOLS.includes(hb[i]) && !out.player.owned.includes(hb[i])) hb[i] = null;   // a bought tool that is not owned (hand-edited save)
  const m = out.map;                                 // visited hexes are new: older saves know at least home and the current hex
  if (m && Array.isArray(m.visited)) for (const k of ['0,0', m.pos ? m.pos.q + ',' + m.pos.r : '0,0']) if (!m.visited.includes(k)) m.visited.push(k);
  return out;
}
