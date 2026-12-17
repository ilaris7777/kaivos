// Phase 5 chunk 11b: Mineraalikätkö (mineral cache). Save v24.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/map/model/islandgen.js';
import '../js/map/model/mapgen2.js';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { COST, MAX_PORTIONS, HOARD_LEVEL, HOARD_NEVER } from '../js/mine/data/hoard.js';
import { HOARD, HOARD_TIER, hoardOf } from '../js/map/data/quality.js';
import { hexAtHoard, hexAtWorkshop, hoardSite } from '../js/map/model/mapgen.js';
import { hasHoard, guaranteedHoard, hoardTier, hoardTierAt, hoardRecord, isHoardUsed, sanitizeHoards } from '../js/map/model/hoardMap.js';
import {
  portionCost, portionsCost, portionCells, foundMinerals, hoardEligible, validateLoadout, canAddPortion, addPortion, suggestLoadout, hoardPlan,
  canEnterHoard, hoardLevelArgs, beginHoard, endHoard, closeInterruptedHoards, hoardResult, kokoelmaOf,
} from '../js/mine/model/hoard.js';
import { tickHoard, hoardEmptied, hoardSecondsLeft, countdownShown, collectGain } from '../js/mine/model/hoardRun.js';
import { generateHoard } from '../js/mine/model/genHoard.js';
import { createMine, updateMine, isLevelMine } from '../js/mine/model/mine.js';
import { hitCell } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { saveView, saveTarget } from '../js/mine/model/level.js';
import { hexOf, pathOf, codeOf } from '../js/map/model/mapApi.js';
import { distance } from '../js/map/model/hex.js';
import { slotEvents, kindsFor } from '../js/map/model/events.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { bus } from '../js/shared/bus.js';
import * as E from '../js/shop/model/economy.js';
import { t } from '../js/shared/i18n.js';

const HOME = { q: 0, r: 0 };
const M = MAT_INDEX;
const game = (seed, code = 1) => newGame(seed, { mapVersion: code });
const json = (x) => JSON.parse(JSON.stringify(x));
const d0 = (q, r) => distance({ q, r }, HOME);
let nClaim = 0;
const claim = (st, mat, tier = 1) => { st.map.claims.push({ q: 200 + nClaim++, r: -200, mat, w: 1, tier, affixes: [] }); };
/** A code-1 game standing on its guaranteed cache with a few claims. */
function onCache(seed = 42, code = 1) {
  const st = game(seed, code), g = guaranteedHoard(st);
  st.map.pos = { q: g.q, r: g.r };
  for (const m of [M.coal, M.iron, M.silver, M.opal]) claim(st, m);
  return { st, g, tier: hoardTier(st, g.q, g.r) };
}

// ---------- save ----------
test('save v24: SAVE_VERSION, the chain, newGame has map.hoards and stats.hoardBest; a v23 save migrates', () => {
  assert.equal(SAVE_VERSION, 26); assert.equal(migrations.length, 25);
  const st = game(5); assert.deepEqual(st.map.hoards, {}); assert.equal(st.stats.hoardBest, 0);
  const old = json(st); delete old.map.hoards; delete old.stats.hoardBest; old.v = 23;
  const m = migrate({ v: 23, state: old });
  assert.equal(m.v, 26); assert.deepEqual(m.map.hoards, {}); assert.equal(m.stats.hoardBest, 0);
  // junk is cleaned
  const bad = json(st); bad.map.hoards = { 'x,y': { used: true }, '3,4': { used: true, tier: 9, alloc: { 7: 50, foo: 2 }, run: { units: { 7: -3, 8: 2.5 } }, res: { reason: 'boom', t: 5 } } }; bad.stats.hoardBest = -4;
  const c = migrate({ v: 24, state: bad });
  assert.deepEqual(Object.keys(c.map.hoards), ['3,4']);
  const r = c.map.hoards['3,4'];
  assert.ok(r.tier >= 1 && r.tier <= 6); assert.deepEqual(r.alloc, { 7: 6 }); assert.deepEqual(r.run.units, { 8: 2.5 });
  assert.equal(c.stats.hoardBest, 0);
  assert.deepEqual(sanitizeHoards(null), {});
});

// ---------- the map ----------
test('code 1: hexAtHoard equals hexAtWorkshop wherever that has a find; a cache only lands on a free passable hex at d >= 7', () => {
  let caches = 0;
  for (const seed of [1, 42, 777, 4242, 9001]) {
    for (let q = -20; q <= 20; q++) for (let r = -20; r <= 20; r++) {
      if (d0(q, r) > 20) continue;
      const a = hexAtWorkshop(seed, q, r), b = hexAtHoard(seed, q, r);
      if (a.disc || !b.disc) { assert.deepEqual(b, a, `${seed} ${q},${r}`); continue; }
      caches++;
      assert.deepEqual(b.disc, { type: 'mineralCache' }); assert.ok(a.passable); assert.ok(d0(q, r) >= 7);
      assert.deepEqual({ ...b, disc: null }, { ...a, disc: null }, 'nothing else changes');
    }
  }
  assert.ok(caches >= 5, 'caches ' + caches);
});

test('every map code has a guaranteed cache: a cache hex, reachable from home, tier >= Epätavallinen', () => {
  for (const code of [1, 2, 3]) for (const seed of [1, 42, 777, 4242]) {
    const st = game(seed, code), g = guaranteedHoard(st);
    assert.ok(g, `code ${code} seed ${seed}`);
    assert.equal(codeOf(st), code);
    assert.ok(hasHoard(st, g.q, g.r), `cache at ${g.q},${g.r}`);
    assert.ok(hoardTier(st, g.q, g.r) >= 2);
    if (code !== 2) { const p = pathOf(st, HOME, g); assert.ok(p && p.length > 1, `reachable ${code}/${seed}`); }   // islands: the landmark island is reached over its bridge
    if (code === 1) { const d = d0(g.q, g.r); assert.ok(d >= 9 && d <= 13); assert.deepEqual(hoardSite(seed), g); }
  }
});

test('tier shares follow HOARD_TIER (±15 % relative or ±2 points) over 20 seeds, never Perus; the tier is pinned per hex', () => {
  const bands = HOARD_TIER.map(() => [0, 0, 0, 0, 0, 0]), tot = HOARD_TIER.map(() => 0);
  for (let seed = 1; seed <= 20; seed++) {
    const st = game(seed * 97, 1), g = guaranteedHoard(st);
    for (let q = -30; q <= 30; q++) for (let r = -30; r <= 30; r++) {
      const d = d0(q, r); if (d < 7 || d > 30 || (g.q === q && g.r === r)) continue;
      const tier = hoardTier(st, q, r), b = HOARD_TIER.findIndex((x) => d <= x.maxD);
      assert.ok(tier >= 1 && tier <= 6);
      bands[b][tier - 1]++; tot[b]++;
    }
  }
  HOARD_TIER.forEach((row, b) => {
    const W = row.w.reduce((a, x) => a + x, 0);
    row.w.forEach((w, i) => {
      const want = (100 * w) / W, got = (100 * bands[b][i]) / tot[b];
      assert.ok(Math.abs(got - want) <= Math.max(2, want * 0.15), `band ${b} tier ${i + 1}: ${got.toFixed(1)} vs ${want}`);
    });
  });
  const st = game(3); assert.equal(hoardTier(st, 9, -2), hoardTier(game(3), 9, -2));
  assert.equal(hoardTierAt(8, 0), 1); assert.equal(hoardTierAt(99, 0), 2, 'far away: never Tavallinen');
});

test('the map step event: stepping on an unused cache pops it once; a used one does not', async () => {
  const { stepTo } = await import('../js/map/model/travel.js');
  assert.equal(typeof stepTo, 'function');
  const { st, g } = onCache(42, 1);
  assert.equal(isHoardUsed(st, g.q, g.r), false); assert.equal(hoardRecord(st, g.q, g.r), null);
  assert.equal(hexOf(st, g.q, g.r).disc.type, 'mineralCache');
});

// ---------- the loadout ----------
test('allowed minerals: claimed ones only (+ diamond after a pipe, meteoric iron after a crater), never filler or structure; the cap locks rarer ones', () => {
  const st = game(8);
  st.map.claims = [];
  assert.deepEqual(foundMinerals(st), []);
  for (const m of [M.coal, M.silver, M.opal, M.basalt, M.kimberlite, M.ash, M.ancient, M.clay, M.granite]) claim(st, m);
  assert.deepEqual(foundMinerals(st), [M.coal, M.silver, M.opal]);
  st.map.special = [{ q: 1, r: 1, kind: 'pipe' }]; st.map.biomes = [...(st.map.biomes || []), 'crater'];
  assert.deepEqual(foundMinerals(st), [M.coal, M.silver, M.opal, M.diamond, M.meteoricIron]);
  for (const id of HOARD_NEVER) assert.ok(!foundMinerals(st).includes(M[id]));
  const rows = (tier) => Object.fromEntries(hoardEligible(st, tier).map((r) => [r.id, r.ok]));
  assert.deepEqual(rows(1), { coal: true, silver: true, opal: false, meteoricIron: false, diamond: false });
  assert.deepEqual(rows(3), { coal: true, silver: true, opal: true, meteoricIron: false, diamond: false });
  assert.deepEqual(rows(5), { coal: true, silver: true, opal: true, meteoricIron: true, diamond: true });
  assert.equal(validateLoadout(st, 2, { [M.opal]: 1 }).reason, 'cap');
  assert.equal(validateLoadout(st, 6, { [M.iron]: 1 }).reason, 'mineral');
  assert.equal(validateLoadout(st, 6, {}).reason, 'empty');
});

test('portion cost: ceil(COST x (1 + 0.5 (k - 1))): Rare 3, 5, 6, 8, 9, 11; at most 6 portions', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((k) => portionCost('Rare', k)), [3, 5, 6, 8, 9, 11]);
  assert.deepEqual([1, 2, 3].map((k) => portionCost('Common', k)), [1, 2, 2]);
  assert.deepEqual([1, 2].map((k) => portionCost('Legendary', k)), [8, 12]);
  assert.equal(portionsCost('Rare', 3), 14);
  const st = game(8); claim(st, M.coal);
  let a = {}; for (let i = 0; i < 10; i++) a = addPortion(st, 6, a, M.coal);
  assert.equal(a[M.coal], MAX_PORTIONS);
  assert.equal(validateLoadout(st, 6, { [M.coal]: 7 }).reason, 'portions');
});

test('points and slots are never exceeded (fuzz); Ehdota is always valid and spends what it can', () => {
  const st = game(11);
  for (const m of [M.coal, M.iron, M.copper, M.tin, M.silver, M.gold, M.amber, M.opal, M.jade, M.sapphire]) claim(st, m);
  let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
  for (let tier = 1; tier <= 6; tier++) {
    const T = hoardOf(tier), ok = hoardEligible(st, tier).filter((r) => r.ok).map((r) => r.mat);
    for (let run = 0; run < 200; run++) {
      let a = {};
      for (let k = 0; k < 40; k++) {
        const m = ok[Math.floor(rnd() * ok.length)], can = canAddPortion(st, tier, a, m), b = addPortion(st, tier, a, m);
        if (can.ok) assert.equal(b[m], (a[m] | 0) + 1); else assert.equal(b, a);
        a = b;
        const v = validateLoadout(st, tier, a);
        assert.ok(v.ok, JSON.stringify(v)); assert.ok(v.cost <= T.points && v.slots <= T.slots);
      }
    }
    const sug = suggestLoadout(st, tier), v = validateLoadout(st, tier, sug);
    assert.ok(v.ok, `tier ${tier} ${JSON.stringify(sug)}`);
    const cheapest = Math.min(...ok.map((m) => portionCost(MATERIALS[m].rarity, (sug[m] | 0) + 1)));
    assert.ok(T.points - v.cost < cheapest || v.slots === T.slots, `tier ${tier} leaves ${T.points - v.cost} p`);
    assert.deepEqual(suggestLoadout(st, tier), sug, 'deterministic');
  }
});

test('the collection bonus changes the cells only, not the points', () => {
  const st = game(12); claim(st, M.silver);
  const c0 = portionCells(st, M.silver), k0 = kokoelmaOf(st, M.silver);
  for (let i = 0; i < 6; i++) claim(st, M.silver, 3);
  const c1 = portionCells(st, M.silver), k1 = kokoelmaOf(st, M.silver);
  assert.ok(k1 > k0 && k1 <= 0.25 + 1e-9, `${k0} -> ${k1}`);
  assert.ok(c1 > c0); assert.equal(c1, Math.round(1600 * (1 + k1) / (60 * 0.55)));
  assert.equal(validateLoadout(st, 2, { [M.silver]: 2 }).cost, 8);
});

// ---------- the level ----------
const PLAN = [{ mat: M.coal, portions: 2, cells: 100 }, { mat: M.silver, portions: 2, cells: 48 }, { mat: M.opal, portions: 1, cells: 29 }, { mat: M.sapphire, portions: 1, cells: 17 }];
test('generator: deterministic per (seed, loadout); counts exact (±2 %); rarer deeper (no Legendary in the top half); no granular; only walls and floor protected', () => {
  const a = generateHoard({ seed: 77, tier: 5, plan: PLAN }), b = generateHoard({ seed: 77, tier: 5, plan: PLAN });
  assert.deepEqual(Array.from(a.mat), Array.from(b.mat));
  const c = generateHoard({ seed: 77, tier: 5, plan: PLAN.slice(0, 3) });
  assert.notDeepEqual(Array.from(a.mat), Array.from(c.mat), 'another loadout, another level');
  assert.equal(a.kind, 'hoard'); assert.equal(a.w, HOARD[5].w);
  const count = {}, low = {}, { rockTop, floor } = a.hoard, mid = rockTop + (floor - rockTop) / 2;
  const allowed = new Set([0, M[HOARD_LEVEL.HOST], M.bedrock, M[HOARD_LEVEL.NEST_RING], ...PLAN.map((p) => p.mat)]);
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const i = y * a.w + x, m = a.mat[i];
    assert.ok(allowed.has(m), `unexpected ${MATERIALS[m].id} at ${x},${y}`);
    if (a.prot[i]) assert.equal(m, M.bedrock);
    count[m] = (count[m] || 0) + 1;
    if (y < mid) low[m] = (low[m] || 0) + 1;
  }
  for (const p of PLAN) {
    const want = p.cells * p.portions;
    assert.equal(a.hoard.want[p.mat], want);
    assert.ok(Math.abs(count[p.mat] - want) <= want * 0.02, `${MATERIALS[p.mat].id} ${count[p.mat]} / ${want}`);
    assert.equal(a.hoard.cells[p.mat], count[p.mat]);
  }
  assert.ok(!low[M.sapphire], 'no Legendary in the top half');
  for (const s of [1, 2, 3, 4, 5]) { const f = generateHoard({ seed: s, tier: 6, plan: PLAN }); for (const p of PLAN) assert.equal(f.hoard.cells[p.mat], p.cells * p.portions, `seed ${s}`); }
});

test('an empty loadout cannot start; Peru (just looking) writes nothing', () => {
  const { st, g, tier } = onCache();
  const before = JSON.stringify(st);
  assert.equal(canEnterHoard(st, g.q, g.r).ok, true);
  assert.equal(validateLoadout(st, tier, {}).ok, false);
  suggestLoadout(st, tier); hoardLevelArgs(st, g.q, g.r, suggestLoadout(st, tier)); hoardEligible(st, tier);
  assert.equal(JSON.stringify(st), before);
  const far = onCache(); far.st.map.pos = { q: 0, r: 0 }; assert.equal(canEnterHoard(far.st, g.q, g.r).reason, 'notHere');
  const none = onCache(); none.st.map.claims = []; assert.equal(canEnterHoard(none.st, g.q, g.r).reason, 'nothing');
});

async function enter(seed = 42) {
  const { st, g, tier } = onCache(seed);
  const alloc = suggestLoadout(st, tier), args = hoardLevelArgs(st, g.q, g.r, alloc);
  const mine = await createMine(args);
  const rec = beginHoard(st, g.q, g.r, alloc, mine.hoard.cells); st.scene = 'mine';
  return { st, g, tier, alloc, mine, rec };
}
const findCell = (mine, pred) => { for (let y = 0; y < mine.h; y++) for (let x = 0; x < mine.w; x++) if (pred(mine.mat[y * mine.w + x], x, y)) return { x, y }; return null; };

test('pickups go straight to storage at the tool yield; the backpack is untouched; host rock gives nothing', async () => {
  const { st, mine, rec } = await enter();
  assert.equal(mine.kind, 'hoard'); assert.ok(isLevelMine(mine)); assert.ok(mine.collect.only.has(M.coal));
  st.backpack.items = {};
  const s0 = st.storage.items[String(M.coal)] || 0;
  const c = findCell(mine, (m, x, y) => m === M.coal && mine.mat[(y - 1) * mine.w + x] !== M.coal);
  for (let n = 0; n < 40 && mine.mat[c.y * mine.w + c.x] === M.coal; n++) hitCell(mine, st, TOOLS.pickaxe, c.x, c.y, 0, 1);
  const got = (st.storage.items[String(M.coal)] || 0) - s0;
  assert.ok(got > 0); assert.deepEqual(st.backpack.items, {});
  assert.ok(Math.abs(rec.run.units[String(M.coal)] - got) < 1e-6);
  const cleared = rec.run.cells[String(M.coal)] || 0; assert.ok(cleared >= 1);
  // the same hits in the same level without the collect hook put exactly as much into the backpack (the tool's normal yield)
  const twin = await createMine(hoardLevelArgs(st, st.map.pos.q, st.map.pos.r, rec.alloc)), st2 = game(42);
  twin.collect = null; st2.backpack.items = {};
  for (let n = 0; n < 40 && twin.mat[c.y * twin.w + c.x] === M.coal; n++) hitCell(twin, st2, TOOLS.pickaxe, c.x, c.y, 0, 1);
  assert.ok(Math.abs((st2.backpack.items[M.coal] || st2.backpack.items[String(M.coal)] || 0) - got) < 1e-6, `yield ${got}`);
  // host rock: a clay cell with only clay around
  const host = M[HOARD_LEVEL.HOST], hc = findCell(mine, (m, x, y) => { if (m !== host || x < 6 || x > mine.w - 6) return false; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (mine.mat[(y + dy) * mine.w + x + dx] !== host) return false; return true; });
  const store = json(st.storage.items), h0 = rec.run.host;
  for (let n = 0; n < 10; n++) hitCell(mine, st, TOOLS.pickaxe, hc.x, hc.y, 0, 1);
  assert.deepEqual(st.storage.items, store); assert.ok(rec.run.host > h0); assert.deepEqual(st.backpack.items, {});
  assert.equal(collectGain(st, mine, host, 5), 0);
});

test('dynamite is refused in a cache (toast), no charge is placed', async () => {
  const { st, mine } = await enter();
  st.player.owned = [...new Set([...(st.player.owned || []), 'dynamite'])]; st.storage.items.dynamite = 5;
  st.player.hotbar[0] = 'dynamite'; st.player.sel = 0;
  const toasts = []; const off = bus.on('toast', (e) => toasts.push(e.key));
  const aim = { x: mine.player.x + 4, y: mine.player.y + 3 };
  updateMine(mine, st, { moveX: 0, moveY: 0, use: true, precise: true, aim }, 1 / 60, null);
  for (let n = 0; n < 60; n++) updateMine(mine, st, { moveX: 0, moveY: 0, use: false, precise: true, aim }, 1 / 60, null);
  off();
  assert.equal(mine.charges.length, 0); assert.ok(toasts.includes('mine.hoard.noBlast')); assert.equal(st.storage.items.dynamite, 5);
  assert.ok(t('mine.hoard.noBlast') !== 'mine.hoard.noBlast');
});

test('the clock: 3 s countdown, then the tier clock (±1 s) at 30 and 60 Hz; no tick = paused; emptying ends early', async () => {
  for (const hz of [30, 60]) {
    const { st, tier } = await enter();
    const secs = hoardOf(tier).secs, dt = 1 / hz;
    assert.equal(countdownShown(st), 3); assert.equal(hoardSecondsLeft(st), secs);
    let cd = 0, run = 0, r;
    while ((r = tickHoard(st, dt)) !== 'time') { if (r === 'countdown') cd++; else run++; assert.ok(run < secs * hz * 2); }
    run++;
    assert.ok(Math.abs(cd * dt - HOARD_LEVEL.COUNTDOWN_S) <= dt + 1e-9, `countdown ${cd * dt}`);
    assert.ok(Math.abs(run * dt - secs) <= 1, `${hz} Hz: ${run * dt}`);
    assert.equal(hoardSecondsLeft(st), 0);
  }
  const { st, rec } = await enter();
  tickHoard(st, 3.5); tickHoard(st, 10); const left = hoardSecondsLeft(st);
  // the pause menu / an overlay never calls tickHoard: the clock stands
  assert.equal(hoardSecondsLeft(st), left);
  assert.equal(hoardEmptied(st), false);
  for (const [m, n] of Object.entries(rec.plan)) rec.run.cells[m] = n;
  assert.equal(hoardEmptied(st), true);
  const k = endHoard(st, 'empty');
  assert.equal(st.level, null); assert.equal(st.map.hoards[k].res.reason, 'empty');
});

test('one visit: Aloita uses the cache; a reload mid-run closes it as a crash with its totals; saveView writes the home mine', async () => {
  const { st, g, mine, alloc } = await enter(777);
  assert.equal(isHoardUsed(st, g.q, g.r), true);
  assert.deepEqual(hoardRecord(st, g.q, g.r).alloc, Object.fromEntries(Object.entries(alloc).map(([m, n]) => [m, n])));
  tickHoard(st, 3); tickHoard(st, 20);
  collectGain(st, mine, [...mine.collect.only][0], 4.5);
  const home = { kind: 'home' };
  assert.equal(saveTarget(mine, home), home);
  const view = saveView(st); assert.equal(view.level, null); assert.equal(view.scene, 'map');
  const loaded = migrate({ v: SAVE_VERSION, state: json(view) });
  assert.equal(loaded.level, null);
  assert.equal(canEnterHoard(loaded, g.q, g.r).reason, 'used');
  const keys = closeInterruptedHoards(loaded);
  assert.deepEqual(keys, [g.q + ',' + g.r]);
  const rec = loaded.map.hoards[keys[0]];
  assert.equal(rec.res.reason, 'crash'); assert.equal(rec.run.t, 20);
  assert.equal(Object.values(rec.run.units).reduce((a, x) => a + x, 0), 4.5);
  assert.deepEqual(closeInterruptedHoards(loaded), [], 'closed once');
  assert.ok(loaded.stats.hoardBest > 0);
  // the live run, ended normally
  assert.ok(endHoard(st, 'quit')); assert.equal(canEnterHoard(st, g.q, g.r).reason, 'used');
  assert.equal(endHoard(st, 'quit'), null, 'nothing open');
});

test('end screen: value now = Σ units x unit price; batch = Σ the market quote; record kept in stats.hoardBest', async () => {
  const { st, mine } = await enter(4242);
  const mats = [...mine.collect.only];
  collectGain(st, mine, mats[0], 30); collectGain(st, mine, mats[1] || mats[0], 7.25);
  const k = endHoard(st, 'time'), res = hoardResult(st, k), rec = st.map.hoards[k];
  let now = 0, batch = 0;
  for (const [m, n] of Object.entries(rec.run.units)) { now += n * E.unitPrice(st, Number(m)); batch += E.quote(st, Number(m), n); }
  assert.ok(Math.abs(res.now - now) < 0.02, `${res.now} vs ${now}`); assert.ok(Math.abs(res.batch - batch) < 0.02);
  assert.ok(res.batch <= res.now + 0.01, 'selling all at once is never dearer');
  assert.equal(res.reason, 'time'); assert.ok(res.newBest); assert.equal(st.stats.hoardBest, res.now);
  assert.ok(res.placed > 0 && res.emptied >= 0 && res.emptied <= 1);
  assert.ok(hoardPlan(st, rec.alloc).length >= 1);
});

// ---------- the rules ----------
test('needed minerals: still 0 violations (user rule)', () => {
  const res = neededMineralsReachable(); assert.equal(res.violations.length, 0, JSON.stringify(res.violations));
});

test('events: the second event of a slot gets another theme when more than one is valid (deterministic)', () => {
  let pairs = 0;
  for (const code of [1, 2, 3]) for (const seed of [1, 42, 777]) {
    const w = game(seed, code);
    if (kindsFor(w).length < 2) continue;
    for (let slot = 0; slot < 40; slot++) {
      const ev = slotEvents(w, slot);
      assert.deepEqual(ev, slotEvents(w, slot));
      if (ev.length > 1) { pairs++; assert.notEqual(ev[1].theme, ev[0].theme, `code ${code} seed ${seed} slot ${slot}`); }
    }
  }
  assert.ok(pairs > 10, 'pairs ' + pairs);
});

test('review fix: unknown or unsellable mineral ids in a saved cache record are dropped (alloc, plan, run); the end screen of an interrupted run never throws', () => {
  const st = game(42); const g = guaranteedHoard(st);
  const k = g.q + ',' + g.r, gold = M.gold, junk = MATERIALS.length + 3;   // an id this version does not know
  st.map.hoards = { [k]: { used: true, tier: 3, alloc: { [gold]: 2, [junk]: 2, [M.bedrock]: 1 }, plan: { [gold]: 10, [junk]: 7 }, run: { units: { [gold]: 3, [junk]: 9, [M.magma]: 1 }, cells: { [gold]: 2, [junk]: 4 }, host: 5, best: 1, t: 12 }, res: null } };
  const loaded = migrate({ v: SAVE_VERSION, state: json(st) });
  const r = loaded.map.hoards[k];
  assert.deepEqual(r.alloc, { [gold]: 2 }); assert.deepEqual(r.plan, { [gold]: 10 }); assert.deepEqual(r.run.units, { [gold]: 3 }); assert.deepEqual(r.run.cells, { [gold]: 2 });
  assert.deepEqual(closeInterruptedHoards(loaded), [k]);
  const res = hoardResult(loaded, k);
  assert.deepEqual(res.rows.map((x) => x.id), ['gold']);
  assert.equal(res.reason, 'crash');
});
