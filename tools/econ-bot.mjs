// Economy bot (Kartta 2, K7): a deterministic, abstract player of the MAP layer, for comparing map codes, seeds and recipe themes. It is a comparison tool, not a perfect player.
//   node tools/econ-bot.mjs [seeds=50] [--codes=1,3,2] [--themes=30] [--minutes=180] [--json] [--KNOB=value ...]   (50 seeds + 30 per theme: ~2.5 min)
//   node tools/econ-bot.mjs --seed=N --codes=2                                                                   (one seed, one personality, a trace every trip)
// Prints per map code: money / income / exploration / first Harvinainen / first biome / bridges (median, p10, p90), per-theme medians vs the global median, and the K7 acceptance table.
// Calibration (vaihe5 Balance, "income curve assumption": 120 $/min first 15 min, 250 at 30 min, 500 at 1 h; "about 380 passable hexes seen at 2 h"): the classic map gives a median of about 115 / 220 /
// 630 $/min at 15 / 30 / 60 min and ~615 explored hexes at 2 h with MAX_STEPS 8. Later the bot runs ahead of the plan's curve (chest money buys the tier-3 upgrades early).
// What it plays (everything below is read from the real model: hexOf / passableOf / qualityOf / boostsFor / affixesAt / estimateIncome / upgradeCost / bridgePrice / chestTier):
//  * MINE INCOME ($/min) = estimateIncome(progress) x mineral factor.
//    - progress: the real orders.js estimateIncome (depth from claimed drill sites, mean effective upgrade level of the 4 shop lines).
//    - mineral factor = sum over minerals IN THE MINE of value weight x boost / the same sum for a fully unlocked home mine without boosts (so a fully unlocked home mine = estimateIncome).
//      value weight = cell share x base price x yield (orders.js CELL_SHARE; the host-rock fillers that table leaves out get SHARE_FILL). A mineral is in the mine when it starts above the mine floor
//      (from < depth) and: it is Common (always), or it is unlocked by a claimed deposit (needsUnlock); a biome mineral also needs its claimed biome zone.
//    - boost of a claimed mineral: amount A = amountMul(collection bonus from boostsFor(..., 6), Runsas of the active deposit) x yieldMul(Puhdas), x1.1 with a signature affix (Eeppinen+);
//      income effect 1 + 0.7 x (A - 1) (vaihe5 Balance: +1 % amount = +0.7 % income).
//    - claims, zones, geodes / pipes only reach the income in a NEW mine (pinned, as newMine.js does). The bot makes a new mine after a map trip when the pending mineral factor is >= 5 % better
//      (or an ancient map is held), at most every 6 min; a new mine costs NEW_MINE_MIN minutes of no income. Drill sites deepen the live mine at once (claimDrill).
//    - geodes: +1.5 % income per geode of the next mine (geodesFor); pipes: +5 % per expected pipe (35 % per claimed pipe, max 2) when the volcanic zone is on and the mine reaches 55 m. Rough.
//  * UPGRADES: minerals for the shop lines are dug at unitsPerMin (110 cells/min x income / 260 x share x yield) while they are in the mine; the bot buys the cheapest affordable level (money and
//    minerals, real upgradeCost; tier 3 needs a claimed phase-1 mineral) whenever it can. Tools, gadgets, beacons are not modelled.
//  * MAP TRIPS every TRIP_MIN minutes of mining. Steps cost STEP_PRICE (10 $) each and SEC_PER_HEX of game time (no income while walking). Budget per trip: half of the spendable cash / 10 $,
//    at most MAX_STEPS. In a trip the bot repeatedly walks (BFS over passable hexes, built bridges included) to the best-value KNOWN unclaimed find in reach:
//    value = income gain x horizon (min(60, minutes left)) for deposits / drill sites / biome sites / geodes / pipes, the expected chest money for an abandoned mine (vault tier from chestTier) and an
//    ancient map (chamber, paid in the next mine), a flat TOWER_VALUE for a tower; score = (value - cost) / cost with cost = steps x (10 $ + walking time x income). Everything stepped on is claimed.
//    With no worthwhile find it explores: the frontier hex (explored passable hex next to fog; islands: next to unexplored LAND, the island outline is known) with the lowest
//    steps + EXPLORE_HOME x distance from home, walking at most the budget (a far frontier is reached over several trips). Fog: view radius 2, a tower reveals radius 5 (islands: its island).
//    A seed's result is the mean over PERSONALITIES (EXPLORE_HOME 0 ... 1.5), so the luck of one exploring path is not read as a property of the map.
//  * BRIDGES (map code 2): BRIDGE_SHARE (30 %, vaihe5 Balance: 25-35 %) of the mine income goes into a bridge fund. When the reached islands have no frontier and no worthwhile find left and
//    fund + BRIDGE_TOPUP (50 %) of the general cash pays the price, the bot walks to the pier of the best unreached neighbour (score: silhouette size x 1.5 for an unclaimed biome x 1.3 for a landmark
//    flag x (1 + 0.25 ring) / price) and builds (real bridgePrice). "Affordable" = the first minute fund + top-up pays the cheapest first bridge (the vaihe5 I2 acceptance wording).
//  * EVENTS (0.42, off by default so the K7 table stays comparable; --EVENTS=1 plays them): before each trip the bot walks (any passable hex, at most EVENT_MAX_STEPS) to a running
//    event it has not visited when its gain beats the home income it gives up; it plays EVENT_MIN minutes, digs EVENT_DIG of the level's theme value (themeCells with the
//    slot's eventScale) and sells it with the event bonus, and opens the prize (EVENT_PRIZE x scale x tier money factor). A myopic rule: it does not count the upgrade
//    minerals it does not dig meanwhile, so it over-plays events. VAULT_MUL: what-if multiplier of the vault money (1 = the real TREASURE.abandoned).
//  * Workshops, mineral caches (Tulossa), gear caches, relics and the merchant are not modelled.
// Output per seed: earned money at 15 / 30 / 60 / 120 / 180 min (mine income + chests - steps; upgrades and bridges are investments and are NOT subtracted), chest money, cash, income, explored hexes,
// bridges, the minute the first bridge is affordable / built, of the first Harvinainen (tier >= 3) deposit claim and of the first biome site claim, drill sites, claims.
import '../js/map/model/mapgen2.js';
import '../js/map/model/islandgen.js';
import { hexOf, passableOf, qualityOf, islandHexesOf } from '../js/map/model/mapApi.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { boostsFor, geodesFor } from '../js/map/model/claims.js';
import { affixesAt, chestTier, chestMoneyMul } from '../js/map/model/quality.js';
import { bridgePrice, bridgeKeyOf, siteOf, reachedIslands, frontierCells, silhouetteOf } from '../js/map/model/bridges.js';
import { estimateIncome, CELL_SHARE, CELL_SHARE_DEFAULT } from '../js/shop/model/orders.js';
import { upgradeCost } from '../js/shop/model/economy.js';
import { LINES, tierOf, PHASE1_UNLOCK } from '../js/shop/data/upgrades.js';
import { MATERIALS, MAT_INDEX, matBiome } from '../js/mine/data/materials.js';
import { needsUnlock } from '../js/mine/model/gen.js';
import { affixValues, amountMul, yieldMul } from '../js/map/data/quality.js';
import { TREASURE, FEATURES } from '../js/mine/data/features.js';
import { DIRS, within } from '../js/map/model/hex.js';
import { VIEW_RADIUS, TOWER_RADIUS } from '../js/map/data/discoveries.js';
import { eventsAt } from '../js/map/model/events.js';
import { EVENT } from '../js/map/data/events.js';
import * as GE from '../js/mine/model/genEvent.js';

export const BOT = {
  TRIP_MIN: 5, SEC_PER_HEX: 2, STEP_PRICE: 10, MAX_STEPS: 8, MIN_STEPS: 4,
  NEW_MINE_MIN: 1.5, NEW_MINE_GAIN: 1.05, NEW_MINE_EVERY: 6,
  BRIDGE_SHARE: 0.3, BRIDGE_TOPUP: 0.5, PRICE_MUL: 1, EXPLORE_HOME: 0.5, HORIZON: 60, TOWER_VALUE: 150, ABANDONED_MIN: 3,
  EVENTS: 0, EVENT_MIN: 6, EVENT_DIG: 0.8, EVENT_MAX_STEPS: 14, EVENT_PRIZE: 1500, VAULT_MUL: 1,
  GEODE_GAIN: 0.015, PIPE_GAIN: 0.05, SIGNATURE_AMOUNT: 1.1, AMOUNT_TO_INCOME: 0.7,
};
const SHARE_FILL = { soil: 0.06, sand: 0.06, clay: 0.06, gravel: 0.06, limestone: 0.08, granite: 0.12 };
const NOT_VEIN = new Set(['amethyst', 'topaz', 'diamond', 'ancient', 'ember', 'basalt', 'kimberlite'].map((id) => MAT_INDEX[id]));   // geode / pipe / chamber / deep-only: never in the 50-150 m vein mix of the bot
const BFS_MAX = 150;                                // the BFS horizon (steps) over explored ground
const D0 = (q, r) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
const K = (q, r) => q + ',' + r;

// ---- the mineral table: value weight, depth window, biome
const MATS = [];
for (let i = 1; i < MATERIALS.length; i++) {
  const m = MATERIALS[i];
  if (!m || !(m.price > 0) || m.cls === 'base' || NOT_VEIN.has(i)) continue;
  const share = SHARE_FILL[m.id] != null ? SHARE_FILL[m.id] : CELL_SHARE[m.id] != null ? CELL_SHARE[m.id] : CELL_SHARE_DEFAULT;
  MATS.push({ i, id: m.id, vw: share * m.price * (m.yield || 1), share, yld: m.yield || 1, from: m.from || 0, biome: matBiome(m) || null, unlock: needsUnlock(i) });
}
const refWeight = (depth) => MATS.reduce((s, x) => s + (!x.biome && x.from < depth ? x.vw : 0), 0);

/** Income of a pinned mine: { factor, base, rate ($/min) }. mine = { claims: [{mat, tier, affixes}], zones: Set, geodes, pipes }, live = { drills, up }. */
function incomeOf(mine, live) {
  const depth = 50 + 10 * live.drills;
  const base = estimateIncome({ map: { drills: { length: live.drills } }, mine: { genVersion: 6 }, player: { upgrades: live.up } });
  const unl = new Set(mine.claims.map((c) => c.mat)), boosts = boostsFor(mine.claims, 6), act = {};
  for (const c of mine.claims) if (!act[c.mat] || c.tier > act[c.mat].tier) act[c.mat] = c;
  let v = 0;
  for (const x of MATS) {
    if (x.from >= depth) continue;
    if (x.biome && !mine.zones.has(x.biome)) continue;
    if (x.unlock && !unl.has(x.i)) continue;
    let mul = 1;
    if (act[x.i]) {
      const av = affixValues(act[x.i].tier, act[x.i].affixes), kok = boosts[x.i] ? boosts[x.i].freq : 0;
      const A = amountMul(kok, av.runsas) * yieldMul(av.puhdas) * (av.signature ? BOT.SIGNATURE_AMOUNT : 1);
      mul = 1 + BOT.AMOUNT_TO_INCOME * (A - 1);
    }
    v += x.vw * mul;
  }
  let factor = v / refWeight(depth);
  factor *= 1 + BOT.GEODE_GAIN * mine.geodes;
  if (mine.zones.has('volcanic') && depth >= FEATURES.PIPE_TOP[0]) factor *= 1 + BOT.PIPE_GAIN * Math.min(FEATURES.MAX_PIPES, FEATURES.PIPE_CHANCE * mine.pipes);
  return { factor, base, rate: base * factor, depth };
}

/** Play one world. -> { seed, code, theme, money: {60, 180}, cash: {...}, bridges, firstBridge, firstRare, rareBy2Bridges, drills, claims, log? } */
export function runBot(seed, code, opts = {}) {
  const T_END = opts.minutes || 180, marks = opts.marks || [15, 30, 60, 120, 180];
  const P = { ...BOT, ...(opts.bot || {}) };
  const w = { seed: seed >>> 0, map: { version: code, bridges: [] } };
  const rc = code === 1 ? null : worldRecipe(seed, code);
  const st = {
    t: 0, cash: 0, fund: 0, earned: 0, chests: 0, steps: 0, pos: { q: 0, r: 0 }, explored: new Set(), taken: new Set(),
    claims: [], zones: new Set(), geodeN: 0, pipeN: 0, ancient: 0, drills: 0, up: { pickPower: 0, pickSpeed: 0, shovelSpeed: 0, capacity: 0 },
    vaults: 0, events: 0, eventN: 0, seenEv: new Set(), stock: {}, mine: { claims: [], zones: new Set(), geodes: 0, pipes: 0 }, lastNewMine: -99, chamberPending: 0,
    firstBridge: null, firstRare: null, firstBiome: null, bridgesAt: {}, rareIslands: null, log: [],
  };
  const firstPrice = code === 2 ? Math.min(...DIRS.map(([a, b]) => { const s0 = siteOf(w, bridgeKeyOf('0,0', a + ',' + b)); return s0 ? bridgePrice(0, s0.length) * P.PRICE_MUL : Infinity; })) : Infinity;
  const pinned = () => ({ claims: st.claims.slice(), zones: new Set(st.zones), geodes: geodesFor(st.geodeN), pipes: st.pipeN });
  const live = () => ({ drills: st.drills, up: st.up });
  const rate = () => incomeOf(st.mine, live()).rate;
  const out = { seed: seed >>> 0, code, theme: rc && rc.theme ? rc.theme.id : null, money: {}, cash: {}, bridgesAt: {} };
  const reveal = (q, r, rad) => { for (const h of within(q, r, rad)) st.explored.add(K(h.q, h.r)); };
  reveal(0, 0, VIEW_RADIUS);

  // ---- time passes in the mine
  const mineFor = (minutes) => {
    while (minutes > 1e-9) {
      let dt = Math.min(minutes, 1); const nm = nextMark() - st.t; if (nm > 1e-9) dt = Math.min(dt, nm);
      const inc = incomeOf(st.mine, live());
      const money = inc.rate * dt, toFund = code === 2 ? BOT.BRIDGE_SHARE * money : 0;
      st.cash += money - toFund; st.fund += toFund; st.earned += money;
      const cells = 110 * inc.rate / 260 * dt;                     // orders.js unitsPerMin: 110 cells/min at 260 $/min
      for (const x of MATS) if (x.from < inc.depth && (!x.biome || st.mine.zones.has(x.biome)) && (!x.unlock || st.mine.claims.some((c) => c.mat === x.i))) st.stock[x.i] = (st.stock[x.i] || 0) + cells * x.share * x.yld;
      st.t += dt; minutes -= dt; markCheck(); buyUpgrades();
      if (code === 2 && st.affordable == null && st.fund + P.BRIDGE_TOPUP * st.cash >= firstPrice) st.affordable = +st.t.toFixed(1);
    }
  };
  const idle = (minutes) => { st.t += minutes; markCheck(); };     // walking / new mine: no income
  const pendingMarks = marks.slice().sort((a, b) => a - b);
  function nextMark() { return pendingMarks.length ? pendingMarks[0] : Infinity; }
  function markCheck() { while (pendingMarks.length && st.t >= pendingMarks[0] - 1e-9) { const m = pendingMarks.shift(); out.money[m] = Math.round(st.earned); out.cash[m] = Math.round(st.cash + st.fund); out.bridgesAt[m] = w.map.bridges.length; out.chestsAt = out.chestsAt || {}; out.chestsAt[m] = Math.round(st.chests); out.vaultsAt = out.vaultsAt || {}; out.vaultsAt[m] = Math.round(st.vaults); out.eventsAt = out.eventsAt || {}; out.eventsAt[m] = Math.round(st.events); out.eventNAt = out.eventNAt || {}; out.eventNAt[m] = st.eventN; out.exploredAt = out.exploredAt || {}; out.exploredAt[m] = st.explored.size; out.rateAt = out.rateAt || {}; out.rateAt[m] = Math.round(rate()); } }

  function buyUpgrades() {
    const p1 = st.claims.some((c) => PHASE1_UNLOCK.includes(MATERIALS[c.mat].id));
    for (let guard = 0; guard < 60; guard++) {
      let best = null;
      for (const line of Object.keys(LINES)) {
        const lv = st.up[line], c = upgradeCost(line, lv);
        if (!c || lv >= 15 || (tierOf(lv) === 2 && !p1) || c.money > st.cash) continue;   // the bot plays the original 15 levels (the 50-level ladder has key slots: plan tyokalutasot50 chunk U4)
        if (Object.entries(c.mats).some(([id, n]) => (st.stock[id] || 0) < n)) continue;
        if (!best || c.money < best.c.money) best = { line, c };
      }
      if (!best) return;
      st.cash -= best.c.money; for (const [id, n] of Object.entries(best.c.mats)) st.stock[id] -= n;
      st.up[best.line]++;
    }
  }

  // ---- the value of a find (income gain x horizon, or one-off money)
  const H = () => Math.max(0, Math.min(BOT.HORIZON, T_END - st.t));
  function pendingWith(f) { const m = pinned(); f(m); return incomeOf(m, live()).rate; }
  function valueOf(q, r, x, memo) {
    const d = x.disc; if (!d) return 0;
    if (memo.base == null) memo.base = pendingWith(() => {});
    const base = memo.base, h = H(), once = (k, f) => (memo[k] != null ? memo[k] : (memo[k] = f()));
    if (d.type === 'deposit') {
      const tier = qualityOf(w, q, r), aff = affixesAt(w.seed, q, r, tier, d.mat);
      return once('d' + d.mat + ':' + tier + ':' + aff.join(','), () => Math.max(0, pendingWith((m) => m.claims.push({ mat: d.mat, tier, affixes: aff })) - base) * h);
    }
    if (d.type === 'drill') return once('drill', () => Math.max(0, incomeOf(st.mine, { drills: st.drills + 1, up: st.up }).rate - rate()) * h);
    if (d.type === 'biome') return st.zones.has(d.biome) ? 0 : once('b' + d.biome, () => Math.max(0, pendingWith((m) => m.zones.add(d.biome)) - base) * h + 1);
    if (d.type === 'special' && d.kind === 'geode') return once('geode', () => Math.max(0, pendingWith((m) => { m.geodes = geodesFor(st.geodeN + 1); }) - base) * h + 1);
    if (d.type === 'special' && d.kind === 'pipe') return once('pipe', () => Math.max(0, pendingWith((m) => { m.pipes = st.pipeN + 1; }) - base) * h + 1);
    if (d.type === 'abandoned') return abandonedMoney(q, r) - BOT.ABANDONED_MIN * once('rate', rate);
    if (d.type === 'ancientMap') return st.ancient >= 3 ? 0 : chamberMoney();
    if (d.type === 'tower') return BOT.TOWER_VALUE;
    return 0;
  }
  function abandonedMoney(q, r) { const T = TREASURE.abandoned, dist = D0(q, r); return P.VAULT_MUL * (T.money[0] + T.money[1]) / 2 * Math.max(1, (1 + dist / T.distRef) / 2) * chestMoneyMul(chestTier('vault', w.seed, dist, q, r)); }
  function chamberMoney() { const T = TREASURE.chamber; return (T.money[0] + T.money[1]) / 2 * Math.max(0.2, (50 + 10 * st.drills) / T.depthRef) * 1.2; }

  // ---- stepping on a hex: reveal, claim what is there
  function stepOn(q, r) {
    st.pos = { q, r }; reveal(q, r, VIEW_RADIUS);
    const k = K(q, r); if (st.taken.has(k)) return;
    const x = hexOf(w, q, r), d = x.disc; if (!d) return;
    if (d.type === 'deposit') {
      const tier = qualityOf(w, q, r);
      st.claims.push({ mat: d.mat, tier, affixes: affixesAt(w.seed, q, r, tier, d.mat) }); st.taken.add(k);
      if (tier >= 3 && st.firstRare == null) st.firstRare = +st.t.toFixed(1);
    } else if (d.type === 'drill') { st.drills++; st.taken.add(k); }
    else if (d.type === 'biome') { st.zones.add(d.biome); st.taken.add(k); if (st.firstBiome == null) st.firstBiome = +st.t.toFixed(1); }
    else if (d.type === 'special') { if (d.kind === 'geode') st.geodeN++; else st.pipeN++; st.taken.add(k); }
    else if (d.type === 'ancientMap') { if (st.ancient < 3) { st.ancient++; st.taken.add(k); } }
    else if (d.type === 'abandoned') { const m = abandonedMoney(q, r); st.cash += m; st.earned += m; st.chests += m; st.vaults += m; st.taken.add(k); idle(BOT.ABANDONED_MIN); }
    else if (d.type === 'tower') { st.taken.add(k); reveal(q, r, TOWER_RADIUS); for (const h of islandHexesOf(w, q, r)) st.explored.add(K(h.q, h.r)); }
    else st.taken.add(k);
  }

  // ---- BFS from the position over passable hexes, at most `lim` steps: Map key -> parent key
  function bfs(lim) {
    const par = new Map([[K(st.pos.q, st.pos.r), null]]), dist = new Map([[K(st.pos.q, st.pos.r), 0]]), order = [[st.pos.q, st.pos.r]];
    for (let i = 0; i < order.length; i++) {
      const [q, r] = order[i], k = K(q, r), d = dist.get(k);
      if (d >= lim) continue;
      for (const [dq, dr] of DIRS) {
        const nq = q + dq, nr = r + dr, nk2 = K(nq, nr);
        if (dist.has(nk2) || !st.explored.has(nk2) || !passableOf(w, nq, nr)) continue;   // walks on revealed ground only
        dist.set(nk2, d + 1); par.set(nk2, k); order.push([nq, nr]);
      }
    }
    return { par, dist, order };
  }
  function walkTo(B, tk, max = Infinity) {          // walk the BFS path to tk, at most `max` steps (a far target is reached over several trips)
    const path = []; for (let k = tk; k != null; k = B.par.get(k)) path.push(k);
    path.reverse().shift();
    const n = Math.min(max, path.length);
    for (let i = 0; i < n; i++) { const [q, r] = path[i].split(',').map(Number); stepOn(q, r); }
    return n;
  }

  // ---- a map trip
  function trip() {
    let budget = Math.min(P.MAX_STEPS, Math.floor(0.5 * st.cash / BOT.STEP_PRICE));
    if (budget < BOT.MIN_STEPS) return;
    let used = 0;
    const R = rate(), stepCost = BOT.STEP_PRICE + BOT.SEC_PER_HEX / 60 * R;
    while (used < budget) {
      const left = budget - used, B = bfs(BFS_MAX), memo = {};
      let best = null, front = null;
      for (const [q, r] of B.order) {
        const k = K(q, r), d = B.dist.get(k);
        if (d > 0 && d <= left && !st.taken.has(k)) {
          const x = hexOf(w, q, r);
          if (x.disc) { const v = valueOf(q, r, x, memo), c = d * stepCost, s = (v - c) / c; if (v > c && (!best || s > best.s)) best = { k, s, d }; }
        }
        if (d > 0 && DIRS.some(([dq, dr]) => !st.explored.has(K(q + dq, r + dr)) && (code !== 2 || hexOf(w, q + dq, r + dr).island != null))) {   // islands: the outline of a reached island is known, sea is not a frontier
           const sc = d + P.EXPLORE_HOME * D0(q, r); if (!front || sc < front.sc) front = { k, d, sc }; }
      }
      // islands: build a bridge when nothing is left to explore and the fund pays
      if (!best && !front && code === 2 && tryBridge(B, left)) { used = budget; break; }
      const tgt = best || front;
      if (!tgt) break;
      const n = walkTo(B, tgt.k, left);
      used += n;
      if (n === 0) break;
    }
    st.cash -= used * BOT.STEP_PRICE; st.earned -= used * BOT.STEP_PRICE; st.steps += used;
    idle(used * BOT.SEC_PER_HEX / 60);
  }

  function tryBridge(B, left) {
    let best = null;
    for (const A of reachedIslands(w)) {
      const [a, b] = A.split(',').map(Number);
      for (const [da, db] of DIRS) {
        const Bc = (a + da) + ',' + (b + db); if (reachedIslands(w).has(Bc)) continue;
        const key = bridgeKeyOf(A, Bc), site = key && siteOf(w, key); if (!site) continue;
        const end = site.ends[site.cells[0] === A ? 0 : 1], ek = K(end.q, end.r);
        if (!B.dist.has(ek)) continue;
        const price = bridgePrice(w.map.bridges.length, site.length) * P.PRICE_MUL, sil = silhouetteOf(w, Bc);   // PRICE_MUL: what-if only (1 = the real price)
        const sc = sil.size * (sil.biome !== 'home' && !st.zones.has(sil.biome) ? 1.5 : 1) * (sil.landmark ? 1.3 : 1) * (1 + 0.25 * sil.ring) / price;
        if (!best || sc > best.sc) best = { key, ek, price, sc, Bc, steps: B.dist.get(ek) };
      }
    }
    const topUp = P.BRIDGE_TOPUP * Math.max(0, st.cash);                // the reached islands are exhausted: the bot also spends part of its general cash on the bridge
    if (!best || st.fund + topUp < best.price) return false;
    if (best.steps > left) { walkTo(B, best.ek, left); return true; }   // on the way to the pier: build on a later trip
    walkTo(B, best.ek);
    const fromFund = Math.min(st.fund, best.price); st.fund -= fromFund; st.cash -= best.price - fromFund; w.map.bridges = [...w.map.bridges, best.key];
    const site = siteOf(w, best.key); for (const h of site.hexes) st.explored.add(K(h.q, h.r));
    const far = site.ends.find((e) => K(e.q, e.r) !== best.ek); reveal(far.q, far.r, VIEW_RADIUS);
    if (st.firstBridge == null) st.firstBridge = +st.t.toFixed(1);
    if (w.map.bridges.length === 2) st.rareIslands = rareOnReached();
    return true;
  }
  // does an island reached so far (start island included) hold a Harvinainen-or-better deposit? (map fact, claimed or not)
  function rareOnReached() {
    for (const c of reachedIslands(w)) { const [a, b] = c.split(',').map(Number); const sil = silhouetteOf(w, c); for (const h of sil.hexes) { const x = hexOf(w, h.q, h.r); if (x.disc && x.disc.type === 'deposit' && qualityOf(w, h.q, h.r) >= 3) return true; } }
    return false;
  }

  function maybeNewMine() {
    if (st.t - st.lastNewMine < BOT.NEW_MINE_EVERY) return;
    const now = incomeOf(st.mine, live()).rate, next = incomeOf(pinned(), live()).rate;
    if (next >= now * BOT.NEW_MINE_GAIN || st.ancient > 0) {
      idle(BOT.NEW_MINE_MIN);
      st.mine = pinned(); st.lastNewMine = st.t;
      if (st.ancient > 0) { st.ancient--; const m = chamberMoney(); st.cash += m; st.earned += m; st.chests += m; }
    }
  }

  // ---- rotating events (phase 5 chunk 11): the bot walks to a running event it has not visited (pins are visible through fog), plays EVENT_MIN minutes there (no home
  //      income), digs EVENT_DIG of the theme value (themeCells x price x yield, the real level plan), sells it with the event bonus and opens the prize chest
  //      (TREASURE.event mean x chest tier money factor). Prize and theme value follow the event's scale (eventScale, 0.42 ramp) when the model has one.
  function bfsAny(lim) {
    const par = new Map([[K(st.pos.q, st.pos.r), null]]), dist = new Map([[K(st.pos.q, st.pos.r), 0]]), order = [[st.pos.q, st.pos.r]];
    for (let i = 0; i < order.length; i++) { const [q, r] = order[i], k = K(q, r), d = dist.get(k); if (d >= lim) continue;
      for (const [dq, dr] of DIRS) { const nq = q + dq, nr = r + dr, nk2 = K(nq, nr); if (dist.has(nk2) || !passableOf(w, nq, nr)) continue; dist.set(nk2, d + 1); par.set(nk2, k); order.push([nq, nr]); } }
    return { par, dist, order };
  }
  function eventTrip() {
    if (!P.EVENTS) return;
    const now = st.t * 60000;
    for (const ev of eventsAt(w, now)) {
      if (st.seenEv.has(ev.key) || ev.end - now < (P.EVENT_MIN + 1) * 60000) continue;
      const B = bfsAny(P.EVENT_MAX_STEPS), d = B.dist.get(K(ev.q, ev.r));
      if (d == null || st.cash < d * BOT.STEP_PRICE) continue;
      const sc = typeof GE.eventScale === 'function' ? GE.eventScale(ev.slot) : 1;
      let theme = 0; for (const [m, n] of Object.entries(GE.themeCells(ev.theme, ev.tier, sc))) theme += n * MATERIALS[m].price * (MATERIALS[m].yield || 1);
      const gain = P.EVENT_DIG * theme * (1 + ev.bonus) + P.EVENT_PRIZE * sc * chestMoneyMul(ev.tier);
      if (gain < d * BOT.STEP_PRICE + (P.EVENT_MIN + d * BOT.SEC_PER_HEX / 60) * rate()) continue;   // not worth leaving the home mine
      st.seenEv.add(ev.key);
      walkTo(B, K(ev.q, ev.r)); st.cash -= d * BOT.STEP_PRICE; st.earned -= d * BOT.STEP_PRICE; st.steps += d; idle(d * BOT.SEC_PER_HEX / 60);
      idle(P.EVENT_MIN); st.cash += gain; st.earned += gain; st.events += gain; st.eventN++;
    }
  }

  // ---- the loop: trip, new mine?, mine for TRIP_MIN minutes
  while (st.t < T_END - 1e-6) {
    eventTrip(); trip(); maybeNewMine();
    mineFor(Math.min(BOT.TRIP_MIN, T_END - st.t));
    if (opts.trace) { const inc = incomeOf(st.mine, live()); st.log.push(`${st.t.toFixed(0)}m rate ${inc.rate.toFixed(0)} base ${inc.base.toFixed(0)} f ${inc.factor.toFixed(2)} drills ${st.drills} up ${Object.values(st.up).join('/')} claims ${st.claims.length} earned ${st.earned.toFixed(0)} fund ${st.fund.toFixed(0)} br ${w.map.bridges.length}`); }
  }
  if (opts.trace) out.log = st.log;
  markCheck();
  Object.assign(out, { bridges: w.map.bridges.length, firstBridge: st.firstBridge, affordable: st.affordable ?? null, firstBiome: st.firstBiome, firstRare: st.firstRare, rareBy2Bridges: st.rareIslands, drills: st.drills, claims: st.claims.length,
    upgrades: Object.values(st.up).join('/'), rate: Math.round(rate()), explored: st.explored.size });
  return out;
}

/** The bot's PERSONALITIES: how strongly exploring prefers hexes close to home. A seed's result is the mean over them (rareBy2Bridges: true when most say so), so the luck of one exploring path
 *  does not pass for a property of the map. */
export const PERSONALITIES = [0, 0.25, 0.5, 0.75, 1, 1.5].map((e) => ({ EXPLORE_HOME: e }));
export function runSeed(seed, code, opts = {}) {
  const runs = PERSONALITIES.map((p) => runBot(seed, code, { ...opts, bot: { ...p, ...(opts.bot || {}) } }));
  const mean = (f) => { const v = runs.map(f).filter((x) => x != null); return v.length === runs.length ? v.reduce((a, b) => a + b, 0) / v.length : (v.length ? null : null); };
  const avgObj = (k) => Object.fromEntries(Object.keys(runs[0][k] || {}).map((m) => [m, Math.round(mean((r) => r[k][m]))]));
  const out = { ...runs[0], money: avgObj('money'), cash: avgObj('cash'), chestsAt: avgObj('chestsAt'), vaultsAt: avgObj('vaultsAt'), eventsAt: avgObj('eventsAt'), eventNAt: avgObj('eventNAt'), bridgesAt: avgObj('bridgesAt'), exploredAt: avgObj('exploredAt'), rateAt: avgObj('rateAt') };
  for (const k of ['firstBridge', 'firstRare', 'affordable', 'firstBiome']) { const v = runs.map((r) => r[k]); out[k] = v.some((x) => x == null) ? null : +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1); }
  for (const k of ['bridges', 'drills', 'claims', 'rate']) out[k] = Math.round(mean((r) => r[k]));
  out.rareBy2Bridges = code === 2 ? runs.filter((r) => r.rareBy2Bridges).length * 2 > runs.length : null;
  out.runs = runs;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const pct = (v, p) => { const s = v.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((s.length - 1) * p + 0.5))] : null; };
export const summary = (v) => ({ n: v.filter((x) => x != null).length, p10: pct(v, 0.1), median: pct(v, 0.5), p90: pct(v, 0.9) });
export const seedOf = (i) => (i * 2654435761) >>> 0;

/** Seeds of a theme (in seedOf order) for the per-theme medians: the first k seeds whose recipe has the theme. */
export function themeSeeds(code, theme, k) { const out = []; for (let i = 1; out.length < k && i < 200000; i++) { const rc = worldRecipe(seedOf(i), code); if (rc.theme && rc.theme.id === theme) out.push(seedOf(i)); } return out; }
/** Map fact (islands): a Harvinainen-or-better deposit on the start island or on ANY ring-1 island (one bridge away, whichever the player picks first). */
export function rareWithinOneBridge(seed) {
  const w = { seed, map: { version: 2, bridges: [] } };
  for (const c of ['0,0', '1,0', '1,-1', '0,-1', '-1,0', '-1,1', '0,1']) for (const h of silhouetteOf(w, c).hexes) { const x = hexOf(w, h.q, h.r); if (x.disc && x.disc.type === 'deposit' && qualityOf(w, h.q, h.r) >= 3) return true; }
  return false;
}
/** Map fact (continents): walking steps from home to the nearest Harvinainen-or-better deposit at d <= D, over passable hexes that stay within d <= corridor; null when none. */
export function rareNear(seed, D, code = 3, corridor = 50) {
  const w = { seed, map: { version: code } }, dist = new Map([['0,0', 0]]), queue = [[0, 0]];
  for (let i = 0; i < queue.length; i++) for (const [dq, dr] of DIRS) {
    const q = queue[i][0] + dq, r = queue[i][1] + dr, k = K(q, r);
    if (dist.has(k) || D0(q, r) > corridor || !passableOf(w, q, r)) continue;
    const st = dist.get(K(queue[i][0], queue[i][1])) + 1; dist.set(k, st); queue.push([q, r]);
    const x = hexOf(w, q, r); if (D0(q, r) <= D && x.disc && x.disc.type === 'deposit' && qualityOf(w, q, r) >= 3) return st;
  }
  return null;
}
const THEME_IDS = ['tunturi', 'tulivuori', 'koyha', 'suo', 'rauniot', 'kristalli'];

if (import.meta.url === 'file://' + process.argv[1]) {
  const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : d; };
  const botOpt = {}; for (const a of process.argv) { const m = /^--([A-Z_]+)=([\d.]+)$/.exec(a); if (m) botOpt[m[1]] = +m[2]; }
  const N = +process.argv.find((a) => /^\d+$/.test(a)) || 50, codes = arg('codes', '1,3,2').split(',').map(Number), minutes = +arg('minutes', 180), one = arg('seed', null), perTheme = +arg('themes', 30);
  const t0 = Date.now(), all = {}, verdicts = [];
  const ok = (c) => (c ? 'ok' : 'FAIL');
  for (const code of codes) {
    if (one != null) { const { log, runs, ...rest } = runBot(+one, code, { minutes, trace: true, bot: botOpt }); console.log(JSON.stringify(rest)); console.log(log.join('\n')); continue; }
    const res = []; for (let i = 1; i <= N; i++) res.push(runSeed(seedOf(i), code, { minutes, bot: botOpt }));
    all[code] = res;
    const m60 = summary(res.map((r) => r.money[60])), m180 = summary(res.map((r) => r.money[180]));
    console.log(`\n=== map code ${code} (${['', 'Manner (klassinen)', 'Saaristo', 'Manner'][code]}), ${N} seeds x ${PERSONALITIES.length} bot personalities ===`);
    const ratio = (s) => ({ 'p10/median': +(s.p10 / s.median).toFixed(2), 'p90/median': +(s.p90 / s.median).toFixed(2) });
    console.table({
      'money 1 h ($)': { ...m60, ...ratio(m60) },
      'money 3 h ($)': { ...m180, ...ratio(m180) },
      'chest money 1 h ($)': summary(res.map((r) => r.chestsAt[60])), '  of it vaults 1 h ($)': summary(res.map((r) => r.vaultsAt[60])),
      'chest share of money 30 min (%)': summary(res.map((r) => Math.round(100 * r.chestsAt[30] / Math.max(1, r.money[30])))), 'chest share of money 1 h (%)': summary(res.map((r) => Math.round(100 * r.chestsAt[60] / Math.max(1, r.money[60])))),
      'event money 1 h ($)': summary(res.map((r) => r.eventsAt[60])), 'events played by 1 h': summary(res.map((r) => r.eventNAt[60])), 'event money 3 h ($)': summary(res.map((r) => r.eventsAt[180])),
      'event share of money 1 h (%)': summary(res.map((r) => Math.round(100 * r.eventsAt[60] / Math.max(1, r.money[60])))),
      'mine money 1 h ($)': summary(res.map((r) => r.money[60] - r.chestsAt[60] - r.eventsAt[60])),
      'income at 30 min ($/min)': summary(res.map((r) => r.rateAt[30])), 'income at 1 h ($/min)': summary(res.map((r) => r.rateAt[60])), 'income at 3 h ($/min)': summary(res.map((r) => r.rateAt[180])),
      'explored hexes at 2 h': summary(res.map((r) => r.exploredAt[120])),
      'first Harvinainen claim (min)': summary(res.map((r) => r.firstRare)), 'first biome site claim (min)': summary(res.map((r) => r.firstBiome)),
      ...(code === 2 ? { 'first bridge affordable (min)': summary(res.map((r) => r.affordable)), 'first bridge (min)': summary(res.map((r) => r.firstBridge)), 'bridges by 1 h': summary(res.map((r) => r.bridgesAt[60])), 'bridges by 3 h': summary(res.map((r) => r.bridgesAt[180])) } : {}),
      'drill sites by 3 h': summary(res.map((r) => r.drills)), 'deposit claims by 3 h': summary(res.map((r) => r.claims)),
    });
    if (code === 1) { console.log('(reference baseline: the classic map has no recipe, themes or acceptance limits)'); continue; }
    const rows = [];
    rows.push([`code ${code}: money 1 h p10 >= 0.75 x median`, (m60.p10 / m60.median).toFixed(2), ok(m60.p10 >= 0.75 * m60.median)]);
    rows.push([`code ${code}: money 1 h p90 <= 1.4 x median`, (m60.p90 / m60.median).toFixed(2), ok(m60.p90 <= 1.4 * m60.median)]);
    if (code === 2) {
      const fb = summary(res.map((r) => r.firstBridge)), fa = summary(res.map((r) => r.affordable)), b2 = res.filter((r) => r.rareBy2Bridges).length, b1 = res.filter((r) => rareWithinOneBridge(r.seed)).length;
      rows.push([`code 2: first bridge affordable, median 25-30 min`, `${fa.median} (p10 ${fa.p10}, p90 ${fa.p90})`, fa.median >= 25 && fa.median <= 30 ? 'ok' : fa.median >= 20 && fa.median <= 40 ? 'in window 20-40' : 'FAIL']);
      rows.push([`code 2: first bridge built (window 20-40 min)`, `${fb.median} (p10 ${fb.p10}, p90 ${fb.p90})`, fb.median >= 20 && fb.median <= 40 ? 'ok' : 'FAIL']);
      rows.push([`code 2: Harvinainen on the islands of the first 2 bridges >= 95 %`, `${(100 * b2 / N).toFixed(0)} % (${b2}/${N}); start or any ring-1 island ${(100 * b1 / N).toFixed(0)} %`, ok(b2 >= 0.95 * N)]);
    } else {
      const steps = res.map((r) => rareNear(r.seed, 8)), near = steps.filter((x) => x != null).length, tight = res.filter((r) => rareNear(r.seed, 8, 3, 8) != null).length, st = summary(steps);
      rows.push([`code 3: Harvinainen deposit at d <= 8 (reachable) >= 95 %`, `${(100 * near / N).toFixed(0)} % (walk p50 ${st.median}, p90 ${st.p90} steps; path inside d <= 8: ${(100 * tight / N).toFixed(0)} %)`, ok(near >= 0.95 * N)]);
    }
    // per theme: perTheme seeds of each theme, median 1 h vs the global median (the N seeds above)
    if (perTheme > 0) {
      const tt = {};
      for (const th of THEME_IDS) {
        const v = themeSeeds(code, th, perTheme).map((sd) => runSeed(sd, code, { minutes, bot: botOpt }));
        const a = summary(v.map((r) => r.money[60])), b = summary(v.map((r) => r.money[180]));
        tt[th] = { n: v.length, 'median 1 h': a.median, 'x global 1 h': +(a.median / m60.median).toFixed(2), 'p10 1 h x global': +(a.p10 / m60.median).toFixed(2), 'median 3 h': b.median, 'x global 3 h': +(b.median / m180.median).toFixed(2), 'first bridge': code === 2 ? summary(v.map((r) => r.firstBridge)).median : '' };
        rows.push([`code ${code}: theme ${th} median 1 h in 0.8-1.25 x global`, tt[th]['x global 1 h'], ok(tt[th]['x global 1 h'] >= 0.8 && tt[th]['x global 1 h'] <= 1.25)]);
      }
      console.log(`themes (${perTheme} seeds each) vs the global median of the ${N} seeds:`); console.table(tt);
    }
    verdicts.push(...rows);
  }
  if (verdicts.length) { console.log('\n=== K7 acceptance (economy bot) ==='); console.table(verdicts.map(([what, value, verdict]) => ({ what, value, verdict }))); }
  if (process.argv.includes('--json')) console.log(JSON.stringify(all));
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
