import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS, MIN_TRADE_PRICE } from '../js/mine/data/materials.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { hexAt } from '../js/map/model/mapgen.js';
import { distance, key } from '../js/map/model/hex.js';
import { stepTo, travel, path } from '../js/map/model/travel.js';
import * as W from '../js/map/model/wanderer.js';
import * as C from '../js/shop/model/contracts.js';
import * as E from '../js/shop/model/economy.js';
import * as M from '../js/shop/model/market.js';
import { sellRows, shelfStats, applyView } from '../js/shop/model/listModel.js';
import { LINES, MAX_LEVEL, effLevel, EFF_T3, PHASE1_UNLOCK } from '../js/shop/data/upgrades.js';
import { hitStrength } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { capacity } from '../js/mine/model/backpack.js';
import * as BP from '../js/mine/model/backpack.js';
import * as O from '../js/shop/model/orders.js';
import * as U from '../js/shop/data/upgrades.js';
import { VIEW_RADIUS } from '../js/map/data/discoveries.js';
import { contractCap } from '../js/shop/model/orders.js';

// player stands on the merchant's hex (the shop actions need it); returns the stop counter the window would carry
const atMerchant = (s) => { W.ensureStock(s); s.map.pos = { q: s.wanderer.q, r: s.wanderer.r }; return s.wanderer.moves; };

const HOME = { q: 0, r: 0 };
const SEEDS = [1, 7, 12345, 99999, 424242, 3141592];

test('merchant: new game places it 3-5 hexes from home on a reachable passable hex, hidden by fog', () => {
  for (const seed of SEEDS) {
    const s = newGame(seed), w = s.wanderer;
    const h = hexAt(seed, w.q, w.r);
    assert.ok(h.passable && !h.disc, 'passable, no find on it');
    const d = distance(w, HOME);
    assert.ok(d >= 3 && d <= 5, 'distance ' + d);
    assert.ok(path(seed, HOME, w).length > 0, 'reachable');
    assert.ok(!s.map.explored.includes(key(w.q, w.r)), 'fogged at start');
    assert.deepEqual(newGame(seed).wanderer, w, 'deterministic');
  }
});

test('merchant moves after 6 counted map steps: 2-4 hexes, passable, within 8 of home, deterministic', () => {
  for (const seed of SEEDS) {
    const run = () => {
      const s = newGame(seed); s.player.steps = 999; const trail = [];
      let prev = { q: s.wanderer.q, r: s.wanderer.r }, counted = 0, moves = 0;
      for (let i = 1; i <= 120; i++) {   // shuffle between home and a neighbour; steps within view of the merchant do not count
        const next = i % 2 ? { q: 1, r: 0 } : HOME;
        const meets = W.wandererAt(s, next.q, next.r), inView = distance(s.wanderer, next) <= VIEW_RADIUS;
        const ev = stepTo(s, next);
        assert.ok(ev);
        if (meets) { assert.equal(ev[0].type, 'wanderer'); assert.ok(!ev.some((e) => e.type === 'wandererMoved')); continue; }
        if (!inView) counted++;
        const w = s.wanderer;
        if (w.moves !== moves) {
          assert.equal(counted, W.STEPS_EVERY, 'moves exactly at the 6th counted step'); counted = 0; moves = w.moves;
          assert.ok(ev.some((e) => e.type === 'wandererMoved'));
          const d = distance(prev, w);
          assert.ok(d >= 2 && d <= 4, 'jump ' + d);
          assert.ok(hexAt(seed, w.q, w.r).passable);
          assert.ok(distance(w, HOME) <= W.HOME_MAX && distance(w, HOME) >= 1);
          assert.ok(!(w.q === s.map.pos.q && w.r === s.map.pos.r));
          assert.equal(w.stepsSince, 0); assert.equal(w.tSince, 0);
          prev = { q: w.q, r: w.r }; trail.push(key(w.q, w.r));
        } else assert.equal(w.stepsSince, counted);
      }
      assert.ok(trail.length >= 1);
      return trail;
    };
    assert.deepEqual(run(), run());
  }
});

test('a step onto the merchant is a meeting, not a counted step; in-view steps do not count', () => {
  for (const seed of SEEDS) {
    const s = newGame(seed); s.player.steps = 50;
    const w = s.wanderer;
    // stand one hex away with 5 counted steps already: the step onto him must meet him, never move him away
    const from = hexNeighbour(seed, w);
    s.map.pos = { q: from.q, r: from.r }; w.stepsSince = W.STEPS_EVERY - 1;
    const ev = stepTo(s, { q: w.q, r: w.r });
    assert.equal(ev[0].type, 'wanderer'); assert.ok(!ev.some((e) => e.type === 'wandererMoved'));
    assert.equal(s.wanderer.moves, 0); assert.equal(s.wanderer.stepsSince, W.STEPS_EVERY - 1, 'the meeting step is not counted');
    // approaching: every step that ends within the view radius is free
    const t = newGame(seed); t.player.steps = 50; t.wanderer.stepsSince = 5;
    const near = hexNeighbour(seed, t.wanderer);
    t.map.pos = { q: near.q, r: near.r };
    const other = ringAround(seed, t.wanderer, 2);   // two hexes away: still in view
    const ev2 = stepTo(t, other);
    assert.ok(distance(t.wanderer, other) <= VIEW_RADIUS);
    assert.ok(!ev2.some((e) => e.type === 'wandererMoved')); assert.equal(t.wanderer.moves, 0); assert.equal(t.wanderer.stepsSince, 5);
    // a step far away does count
    const far = newGame(seed); far.player.steps = 9; far.wanderer.stepsSince = 5;
    const farHex = [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: 0, r: 1 }, { q: 0, r: -1 }].find((h) => distance(far.wanderer, h) > VIEW_RADIUS && hexAt(seed, h.q, h.r).passable);
    if (farHex) { const e3 = stepTo(far, farHex); assert.ok(e3.some((e) => e.type === 'wandererMoved')); assert.equal(far.wanderer.moves, 1); }
  }
});
function hexNeighbour(seed, c) { for (const n of [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: 0, r: 1 }, { q: 0, r: -1 }, { q: 1, r: -1 }, { q: -1, r: 1 }]) { const h = { q: c.q + n.q, r: c.r + n.r }; if (hexAt(seed, h.q, h.r).passable) return h; } return { q: c.q + 1, r: c.r }; }
function ringAround(seed, c, d) { for (let dq = -d; dq <= d; dq++) for (let dr = -d; dr <= d; dr++) { const h = { q: c.q + dq, r: c.r + dr }; if (distance(c, h) === d && hexAt(seed, h.q, h.r).passable && !hexAt(seed, h.q, h.r).disc) return h; } return { q: c.q + d, r: c.r }; }

test('merchant moves after 8 minutes of game time (whichever comes first)', () => {
  const s = newGame(5); const q0 = s.wanderer.q, r0 = s.wanderer.r;
  assert.equal(W.tickWanderer(s, 479), false);
  assert.equal(s.wanderer.moves, 0);
  assert.equal(W.tickWanderer(s, 1), true);
  assert.equal(s.wanderer.moves, 1); assert.equal(s.wanderer.tSince, 0);
  const d = distance({ q: q0, r: r0 }, s.wanderer); assert.ok(d >= 2 && d <= 4);
  // steps reset the time counter too, and 5 steps do not move it yet
  const s2 = newGame(5); s2.player.steps = 50; W.tickWanderer(s2, 400);
  for (let i = 0; i < 5; i++) stepTo(s2, i % 2 ? HOME : { q: 1, r: 0 });
  assert.equal(s2.wanderer.moves, 0);
});

test('merchant stands on the player hex => meeting event; walking over it opens it', () => {
  const s = newGame(3); s.player.steps = 10;
  s.wanderer.q = 1; s.wanderer.r = 0;
  const ev = stepTo(s, { q: 1, r: 0 });
  assert.ok(ev.some((e) => e.type === 'wanderer' && e.q === 1));
  assert.ok(W.wandererAt(s, 1, 0));
});

test('offers: bounds, distinct unlocked minerals, deterministic, unit cap and fee rules', () => {
  for (const seed of SEEDS) {
    const s = newGame(seed); s.mine.unlocked = [MAT_INDEX.iron, MAT_INDEX.silver, MAT_INDEX.gold, MAT_INDEX.slate, MAT_INDEX.tin];
    const a = W.makeOffers(s, 4), b = W.makeOffers(s, 4);
    assert.deepEqual(a, b);
    assert.equal(a.length, 2); assert.notEqual(a[0].mat, a[1].mat);
    for (const o of a) {
      assert.ok(o.pct >= 25 && o.pct <= 50 && o.pct % 5 === 0);
      assert.ok(o.mins >= 8 && o.mins <= 12);
      assert.ok(MATERIALS[o.mat].price >= MIN_TRADE_PRICE);
      assert.ok(![MAT_INDEX.soil, MAT_INDEX.sand, MAT_INDEX.clay, MAT_INDEX.gravel, MAT_INDEX.granite, MAT_INDEX.limestone, MAT_INDEX.chalk].includes(o.mat));
      assert.ok([MAT_INDEX.coal, ...s.mine.unlocked].includes(o.mat), 'only coal + unlocked');
      assert.equal(o.cap, Math.max(1, Math.round(O.unitsPerMin(s, o.mat) * o.mins * 0.6)), 'cap = 60 % of the estimated digging');
      assert.equal(o.cap, contractCap(s, o.mat, o.mins));
      assert.equal(o.fee, Math.max(50, Math.round(0.4 * o.pct / 100 * o.cap * MATERIALS[o.mat].price / 5) * 5));
      assert.ok(o.fee >= 50 && o.fee % 5 === 0);
    }
  }
  // the fee grows with progress (bigger caps) and with the price of the mineral; early coal sits on the 50 $ floor
  const early = newGame(8), late = newGame(8);
  late.map.drills = new Array(10).fill('x'); for (const k of Object.keys(late.player.upgrades)) late.player.upgrades[k] = 10;
  const f = (st, mat, pct, mins) => W.offerFee(mat, pct, contractCap(st, mat, mins));
  assert.equal(f(early, MAT_INDEX.coal, 40, 10), 50);
  assert.ok(f(late, MAT_INDEX.iron, 40, 10) > f(early, MAT_INDEX.iron, 40, 10));
  assert.ok(f(late, MAT_INDEX.silver, 40, 10) > f(late, MAT_INDEX.coal, 40, 10));
  assert.equal(contractCap(late, MAT_INDEX.iron, 10), 314); assert.equal(f(late, MAT_INDEX.iron, 40, 10), 500);
});

test('accepting an offer: pays the fee, creates the capped contract, max 2 active, no duplicates, needs money, needs the player there', () => {
  const s = newGame(21); s.money = 1000; s.mine.unlocked = [MAT_INDEX.iron, MAT_INDEX.tin];
  const mv = atMerchant(s);
  const [o0, o1] = s.wanderer.offers;
  const r0 = W.acceptOffer(s, 0, mv);
  assert.ok(r0.ok); assert.equal(s.money, 1000 - o0.fee);
  assert.deepEqual(s.contracts, [{ mat: o0.mat, pct: o0.pct, left: o0.mins * 60, unitsLeft: o0.cap }]);
  assert.deepEqual(W.acceptOffer(s, 0, mv), { ok: false, reason: 'sold' });
  assert.ok(W.acceptOffer(s, 1, mv).ok); assert.equal(s.contracts.length, 2);
  // third contract from the next stop: max 2
  W.moveWanderer(s); const mv2 = atMerchant(s); s.money = 5000; assert.deepEqual(W.acceptOffer(s, 0, mv2), { ok: false, reason: 'max' }); assert.equal(s.money, 5000);
  assert.equal(W.offerBlock(s, 0), 'max');
  // not enough money
  const p = newGame(21); p.money = 10; const pm = atMerchant(p);
  assert.deepEqual(W.acceptOffer(p, 0, pm), { ok: false, reason: 'money' }); assert.equal(p.contracts.length, 0);
  assert.equal(W.offerBlock(p, 0), 'money');
  // same mineral twice
  const d = newGame(21); d.money = 1000; assert.ok(C.addContract(d, MAT_INDEX.coal, 30, 10).ok); assert.deepEqual(C.addContract(d, MAT_INDEX.coal, 40, 10), { ok: false, reason: 'dup' });
  const dd = newGame(21); dd.money = 1000; const dm = atMerchant(dd); C.addContract(dd, dd.wanderer.offers[0].mat, 30, 10);
  assert.equal(W.offerBlock(dd, 0), 'dup'); assert.deepEqual(W.acceptOffer(dd, 0, dm), { ok: false, reason: 'dup' });
});

test('merchant trades need the player on his hex and the stop counter of the open window', () => {
  const s = newGame(31); s.money = 1000; W.ensureStock(s);
  const mv = s.wanderer.moves;
  // not standing there
  for (const r of [W.acceptOffer(s, 0, mv), W.buyStepPack(s, mv), W.buyGood(s, 0, mv)]) assert.deepEqual(r, { ok: false, reason: 'gone' });
  atMerchant(s);
  // stale counter (the merchant moved on while a window was open) or none at all
  assert.deepEqual(W.buyStepPack(s, mv + 1), { ok: false, reason: 'gone' });
  assert.deepEqual(W.buyStepPack(s), { ok: false, reason: 'gone' });
  assert.deepEqual(W.acceptOffer(s, 0, mv - 1), { ok: false, reason: 'gone' });
  assert.equal(s.money, 1000); assert.equal(s.player.steps, 0); assert.deepEqual(s.contracts, []);
  assert.ok(W.buyStepPack(s, mv).ok);
  // he moves: the old window's counter is dead even if the player walked to the new hex
  W.moveWanderer(s); atMerchant(s);
  assert.deepEqual(W.buyGood(s, 0, mv), { ok: false, reason: 'gone' });
  assert.ok(W.buyGood(s, 0, s.wanderer.moves).ok);
});

test('contract pays x(1+N%) on sell and sellAll at the home merchant, only for the capped units', () => {
  const mk = () => { const s = newGame(77); s.market = M.createMarket(77); s.backpack.items[MAT_INDEX.iron] = 12; s.storage.items[MAT_INDEX.iron] = 8; s.backpack.items[MAT_INDEX.coal] = 5; return s; };
  const plain = mk(), withC = mk();
  C.addContract(withC, MAT_INDEX.iron, 40, 10, 100);   // cap larger than the batch: everything is covered
  const base = M.quote(plain, MAT_INDEX.iron, 12);
  const r0 = E.sell(plain, 'backpack', MAT_INDEX.iron, 12), r1 = E.sell(withC, 'backpack', MAT_INDEX.iron, 12);
  assert.equal(r0.gained, Math.round(base * 100) / 100);
  assert.equal(r1.gained, Math.round(base * 1.4 * 100) / 100);
  assert.equal(withC.market.supply[MAT_INDEX.iron], plain.market.supply[MAT_INDEX.iron], 'same selling pressure');
  assert.equal(withC.contracts[0].unitsLeft, 88, 'the sale ate 12 units of the cap');
  // quote (what the table shows) equals what is paid; other minerals untouched
  const q = mk(); C.addContract(q, MAT_INDEX.iron, 25, 8, 50);
  const shown = E.quote(q, MAT_INDEX.iron, 12), coalShown = E.quote(q, MAT_INDEX.coal, 5);
  assert.equal(shown, Math.round(M.quote(q, MAT_INDEX.iron, 12) * 1.25 * 100) / 100);
  assert.equal(coalShown, Math.round(M.quote(q, MAT_INDEX.coal, 5) * 100) / 100);
  const all = E.sellAll(q, 'backpack');
  assert.equal(all.gained, Math.round((shown + coalShown) * 100) / 100);
  const rows = sellRows(withC, (id) => String(id)); const row = rows.find((r) => r.matId === MAT_INDEX.iron);
  assert.deepEqual(row.contract, { pct: 40, left: 600, units: 88 }); assert.equal(rows.find((r) => r.matId === MAT_INDEX.coal).contract, null);
  const sto = E.sell(withC, 'storage', MAT_INDEX.iron, 8); assert.ok(sto.gained > 0);
});

test('contract cap: only that many units get the bonus (batch split), storage dumps consume it, the contract ends at 0', () => {
  const mk = () => { const s = newGame(78); s.market = M.createMarket(78); s.storage.items[MAT_INDEX.iron] = 100; s.backpack.items[MAT_INDEX.iron] = 10; return s; };
  const s = mk(); C.addContract(s, MAT_INDEX.iron, 50, 10, 30);
  const D = M.depthOf(MAT_INDEX.iron), P = MATERIALS[MAT_INDEX.iron].price;
  // 100 units in one batch: 30 at x1.5, 70 at x1 (supply grows through the whole batch)
  const expect = P * D * (1.5 * Math.log((D + 30) / D) + Math.log((D + 100) / (D + 30)));
  assert.equal(E.quote(s, MAT_INDEX.iron, 100), Math.round(expect * 100) / 100);
  assert.ok(E.quote(s, MAT_INDEX.iron, 100) < M.quote(s, MAT_INDEX.iron, 100) * 1.5 - 1);
  assert.ok(E.quote(s, MAT_INDEX.iron, 100) > M.quote(s, MAT_INDEX.iron, 100));
  // the shown unit price carries the multiplier while units are left
  assert.equal(E.unitPrice(s, MAT_INDEX.iron), M.unitPrice(s, MAT_INDEX.iron) * 1.5);
  const dump = E.sell(s, 'storage', MAT_INDEX.iron, Infinity);
  assert.equal(dump.gained, Math.round(expect * 100) / 100);
  assert.deepEqual(s.contracts, [], 'cap used up: the contract is gone (frees the slot)');
  // the backpack batch afterwards is plain market price
  const plain = mk(); plain.market = JSON.parse(JSON.stringify(s.market));
  assert.equal(E.sell(s, 'backpack', MAT_INDEX.iron, 10).gained, Math.round(M.quote(plain, MAT_INDEX.iron, 10) * 100) / 100);
  // partial: 20 of 30 used, 10 left cover the next sale only partly
  const t = mk(); C.addContract(t, MAT_INDEX.iron, 50, 10, 30);
  E.sell(t, 'storage', MAT_INDEX.iron, 20); assert.equal(t.contracts[0].unitsLeft, 10);
  assert.equal(C.contractInfo(t, MAT_INDEX.iron).units, 10);
  E.sellAll(t, 'backpack'); assert.deepEqual(t.contracts, []);
});

test('contract and surge never stack: the better multiplier of the two applies to the price without the surge', () => {
  const mk = (mult) => { const s = newGame(79); s.market = M.createMarket(79); s.market.surge = { mat: MAT_INDEX.iron, mult, endsAt: 1e9 }; s.backpack.items[MAT_INDEX.iron] = 10; return s; };
  const plain = mk(1); plain.market.surge = null;
  const noSurge = M.unitPrice(plain, MAT_INDEX.iron);
  // surge x1.3 vs contract +40 %: the contract's 1.4 wins, and the price is NOT 1.3 x 1.4
  const a = mk(1.3); C.addContract(a, MAT_INDEX.iron, 40, 10, 50);
  assert.ok(Math.abs(E.unitPrice(a, MAT_INDEX.iron) - noSurge * 1.4) < 1e-9);
  // surge x1.45 vs contract +25 %: the surge is better; units are still eaten by the contract
  const b = mk(1.45); C.addContract(b, MAT_INDEX.iron, 25, 10, 50);
  assert.ok(Math.abs(E.unitPrice(b, MAT_INDEX.iron) - noSurge * 1.45) < 1e-9);
  assert.equal(E.quote(b, MAT_INDEX.iron, 10), Math.round(M.quote(b, MAT_INDEX.iron, 10) * 100) / 100);
  // beyond the cap the surge still applies
  const c = mk(1.3); C.addContract(c, MAT_INDEX.iron, 40, 10, 4);
  assert.ok(E.quote(c, MAT_INDEX.iron, 10) < M.quote(c, MAT_INDEX.iron, 10) * 1.4);
  assert.ok(E.quote(c, MAT_INDEX.iron, 10) > M.quote(c, MAT_INDEX.iron, 10));
});

test('market rows: price column, sort and shelf marks include a live contract', () => {
  const s = newGame(80); s.market = M.createMarket(80); C.addContract(s, MAT_INDEX.coal, 50, 10, 20);
  const rows = sellRows(s, (id) => MATERIALS[id].id);
  const coal = rows.find((r) => r.matId === MAT_INDEX.coal), iron = rows.find((r) => r.matId === MAT_INDEX.iron);
  assert.equal(coal.price, M.unitPrice(s, MAT_INDEX.coal) * 1.5); assert.equal(iron.price, M.unitPrice(s, MAT_INDEX.iron));
  assert.equal(coal.contract.units, 20);
  const st = shelfStats(rows, {}); assert.equal(st[coal.shelf].contract, true); assert.equal(st[''].contract, true);
  assert.equal(applyView(rows, { sort: 'price', dir: 'desc' }).findIndex((r) => r.matId === MAT_INDEX.coal), applyView(rows, { sort: 'price', dir: 'desc' }).filter((r) => r.price > coal.price).length);
  C.consumeContract(s, MAT_INDEX.coal, 20);
  assert.equal(sellRows(s, (id) => id).find((r) => r.matId === MAT_INDEX.coal).contract, null);
});

test('contracts expire with game time and vanish', () => {
  const s = newGame(2); C.addContract(s, MAT_INDEX.coal, 30, 8); C.addContract(s, MAT_INDEX.iron, 50, 12);
  assert.equal(C.tickContracts(s, 479), 0); assert.equal(s.contracts.length, 2);
  assert.deepEqual(C.contractDeal(s, MAT_INDEX.coal), { mult: 1.3, units: s.contracts[0].unitsLeft });
  assert.equal(C.tickContracts(s, 1), 1); assert.deepEqual(s.contracts.map((c) => c.mat), [MAT_INDEX.iron]);
  assert.equal(C.contractDeal(s, MAT_INDEX.coal), undefined);
  assert.equal(C.tickContracts(s, 100), 0); assert.equal(C.contractInfo(s, MAT_INDEX.iron).left, 140);
  assert.equal(C.tickContracts(s, 1000), 1); assert.deepEqual(s.contracts, []);
});

test('merchant shop: ONE discounted step pack per stop, goods go to the backpack, money only', () => {
  const s = newGame(31); s.money = 500; const mv = atMerchant(s);
  assert.equal(W.stepPackPrice(), 40);
  assert.ok(W.buyStepPack(s, mv).ok); assert.equal(s.player.steps, 5); assert.equal(s.money, 460);
  assert.deepEqual(W.buyStepPack(s, mv), { ok: false, reason: 'sold' }); assert.equal(s.player.steps, 5);
  const g = s.wanderer.goods; assert.ok(g.length >= 1 && g.length <= 2);
  for (const x of g) { assert.ok(x.key === 'wood' || x.key === 'rope'); assert.equal(x.price, Math.round(x.n * (x.key === 'wood' ? E.WOOD_PRICE : E.ROPE_PRICE) * 0.8 * 100) / 100); }
  const m0 = s.money, chest = JSON.stringify(s.storage);
  const res = W.buyGood(s, 0, mv); assert.ok(res.ok);
  assert.equal(s.backpack.items[g[0].key], g[0].n); assert.equal(JSON.stringify(s.storage), chest, 'nothing teleported to the chest');
  assert.equal(s.money, Math.round((m0 - g[0].price) * 100) / 100);
  assert.deepEqual(W.buyGood(s, 0, mv), { ok: false, reason: 'sold' });
  const poor = newGame(31); poor.money = 1; const pm = atMerchant(poor); assert.equal(W.buyGood(poor, 0, pm).reason, 'money'); assert.equal(W.buyStepPack(poor, pm).reason, 'money');
  const full = newGame(31); full.money = 999; const fm = atMerchant(full); full.backpack.items[MAT_INDEX.granite] = 90; assert.equal(W.buyGood(full, 0, fm).reason, 'full');
  W.moveWanderer(s); assert.equal(s.wanderer.stepsBought, 0); assert.deepEqual(s.wanderer.soldOut.o0, undefined);
  atMerchant(s); assert.ok(W.buyStepPack(s, s.wanderer.moves).ok, 'a new stop has a new pack');
});

test('v5 saves get a merchant (never on the player) and no contracts; corrupt data is repaired', () => {
  assert.equal(SAVE_VERSION, 25);
  const st = newGame(41); st.v = 5; delete st.wanderer; delete st.contracts; st.money = 321;
  const out = migrate({ v: 5, state: st });
  assert.equal(out.v, SAVE_VERSION); assert.equal(out.money, 321); assert.deepEqual(out.contracts, []);
  assert.deepEqual(out.wanderer, newGame(41).wanderer);
  // the player stands exactly where the new merchant would be: he is placed somewhere else
  for (const seed of SEEDS) {
    const spot = W.createWanderer(seed);
    const old = newGame(seed); old.v = 5; delete old.wanderer; delete old.contracts; old.map.pos = { q: spot.q, r: spot.r };
    const m = migrate({ v: 5, state: old });
    assert.ok(!(m.wanderer.q === spot.q && m.wanderer.r === spot.r), 'seed ' + seed);
    assert.ok(path(seed, HOME, m.wanderer).length > 0 && distance(m.wanderer, HOME) >= 1);
    const direct = W.createWanderer(seed, { q: spot.q, r: spot.r }); assert.ok(!(direct.q === spot.q && direct.r === spot.r));
  }
  const bad = newGame(41);
  bad.wanderer = { q: 'x', r: null, moves: -4, stepsSince: 99, tSince: Infinity, offers: [{ mat: 9999, pct: 500, mins: 1, fee: -5, cap: 3 }, { mat: MAT_INDEX.iron, pct: 500, mins: 99, fee: 1, cap: 1e9 }, { mat: MAT_INDEX.coal, pct: 30, mins: 9, fee: 60 }], goods: [{ key: 'gold', n: 5, price: 1 }], soldOut: { o0: 'yes' }, stepsBought: 7 };
  bad.contracts = [{ mat: MAT_INDEX.iron, pct: 9999, left: 1e9, unitsLeft: 1e12 }, { mat: MAT_INDEX.iron, pct: 30, left: 60, unitsLeft: 5 }, { mat: 99, pct: 30, left: 60, unitsLeft: 5 }, null, { mat: MAT_INDEX.coal, pct: 30, left: -3, unitsLeft: 5 }, { mat: MAT_INDEX.coal, pct: 30, left: 60, unitsLeft: 0 }, { mat: MAT_INDEX.tin, pct: 30, left: 60 }];
  bad.player.upgrades = { pickPower: 99, pickSpeed: -3, shovelSpeed: 'x', capacity: 12 };
  const fixed = migrate({ v: 6, state: bad });
  assert.deepEqual([fixed.wanderer.q, fixed.wanderer.r], [newGame(41).wanderer.q, newGame(41).wanderer.r]);
  assert.equal(fixed.wanderer.moves, 0); assert.equal(fixed.wanderer.stepsSince, 5); assert.equal(fixed.wanderer.tSince, 0);
  assert.equal(fixed.wanderer.stepsBought, 1);
  assert.equal(fixed.wanderer.offers.length, 1); assert.deepEqual(fixed.wanderer.offers[0], { mat: MAT_INDEX.iron, pct: 50, mins: 12, fee: 50, cap: C.CAP_MAX });
  assert.deepEqual(fixed.wanderer.goods, []); assert.deepEqual(fixed.wanderer.soldOut.o0, undefined);
  assert.deepEqual(fixed.contracts, [{ mat: MAT_INDEX.iron, pct: 50, left: 720, unitsLeft: C.CAP_MAX }]);
  assert.deepEqual(fixed.player.upgrades, { pickPower: 50, pickSpeed: 0, shovelSpeed: 0, capacity: 12, drillBlade: 0, drillCool: 0, hammerTank: 0, hammerWidth: 0, blastRadius: 0, blastYield: 0, hookLen: 0, scanRange: 0, elevSpeed: 0, wedgeDepth: 0, swingPower: 0, diamondTip: 0, glint: 0, beam: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(fixed)), fixed);
});

test('hud uses the backpack helpers (one capacity / weight formula, relic included)', async () => {
  const { backpackStats } = await import('../js/mine/ui/hud.js').catch(() => ({}));
  if (!backpackStats) return;   // hud.js touches the DOM on import in some setups
  const s = newGame(9); s.player.upgrades.capacity = 12; s.player.relics.push('lightPack'); s.backpack.items[MAT_INDEX.coal] = 7; s.backpack.items.wood = 3;
  assert.deepEqual(backpackStats(s), { weight: BP.weight(s), max: BP.capacity(s) });
});

// ---------------------------------------------------------------- tier 3
const MONEY_LINES = Object.keys(LINES);
test('tier 3 costs: 5 levels per line, phase-1 minerals, money total 25,000-35,000 $', () => {
  assert.equal(MAX_LEVEL, 15);
  let total = 0;
  for (const line of MONEY_LINES) {
    let prev = 0;
    for (let lvl = 10; lvl < 15; lvl++) {
      const c = E.upgradeCost(line, lvl);
      assert.ok(c && c.money > prev, line + ' ' + lvl + ' money rises'); prev = c.money; total += c.money;
      const names = Object.keys(c.mats).map((id) => MATERIALS[id].id);
      assert.ok(names.every((n) => PHASE1_UNLOCK.includes(n)), line + ' only phase-1 minerals: ' + names);
      assert.ok(Object.values(c.mats).every((n) => Number.isInteger(n) && n >= 1));
      assert.equal(Object.keys(c.mats).length, lvl - 10 >= 2 ? 2 : 1);
    }
    assert.ok(E.upgradeCost(line, 15).slots.length === 1);   // the 50-level ladder goes on from 15
    // tiers 1-2 unchanged
    assert.equal(E.upgradeCost(line, 9).money, Math.round(LINES[line].base * 1.3 ** 9));
  }
  assert.ok(total >= 25000 && total <= 35000, 'total ' + total);
  assert.deepEqual(E.upgradeCost('pickPower', 10), { money: 700, mats: { [MAT_INDEX.slate]: 30 }, slots: [] });
});

test('tier 3 is locked until a phase-1 mineral is claimed; then buyable level by level', () => {
  const s = newGame(51); s.money = 1e6; s.player.upgrades = { pickPower: 10, pickSpeed: 10, shovelSpeed: 9, capacity: 10 };
  s.storage.items[MAT_INDEX.slate] = 500; s.storage.items[MAT_INDEX.garnet] = 500; s.storage.items[MAT_INDEX.coal] = 500; s.storage.items[MAT_INDEX.iron] = 500;
  assert.deepEqual(E.canBuyUpgrade(s, 'pickPower').reason, 'locked'); assert.equal(E.buyUpgrade(s, 'pickPower').ok, false); assert.equal(s.player.upgrades.pickPower, 10);
  assert.equal(E.canBuyUpgrade(s, 'shovelSpeed').ok, true, 'level 9 -> 10 is still tier 2');
  s.map.claims = [{ q: 2, r: 0, mat: MAT_INDEX.iron, w: 1 }];   // old minerals do not count
  assert.equal(E.canBuyUpgrade(s, 'pickPower').reason, 'locked');
  s.map.claims.push({ q: 3, r: 0, mat: MAT_INDEX.gold, w: 1 });
  assert.equal(E.tier3Unlocked(s), true);
  const slate0 = s.storage.items[MAT_INDEX.slate];
  assert.equal(E.buyUpgrade(s, 'pickPower').ok, true); assert.equal(s.player.upgrades.pickPower, 11);
  assert.equal(s.storage.items[MAT_INDEX.slate], slate0 - 30); assert.equal(s.money, 1e6 - 700);
  const poor = newGame(51); poor.map.claims = [{ q: 3, r: 0, mat: MAT_INDEX.slate, w: 1 }]; poor.player.upgrades.pickPower = 10; poor.money = 10000;
  assert.equal(E.canBuyUpgrade(poor, 'pickPower').reason, 'mats');
  poor.money = 100; poor.storage.items[MAT_INDEX.slate] = 99; assert.equal(E.canBuyUpgrade(poor, 'pickPower').reason, 'money');
});

test('tier 3 effects: diminishing, tiers 1-2 unchanged', () => {
  for (let l = 0; l <= 10; l++) assert.equal(effLevel(l), l);
  let prev = 10; const gains = [];
  for (let l = 11; l <= 15; l++) { const e = effLevel(l); gains.push(+(e - prev).toFixed(3)); prev = e; }
  assert.deepEqual(gains, EFF_T3); assert.ok(gains.every((g, i) => g < 1 && (i === 0 || g < gains[i - 1])));
  assert.ok(Math.abs(effLevel(15) - 13) < 1e-9);
  const pick = TOOLS.pickaxe, mat = MAT_INDEX.granite;
  assert.equal(hitStrength(pick, mat, 0, 10), hitStrength(pick, mat, 0, 10));
  const s10 = hitStrength(pick, mat, 0, 10), s15 = hitStrength(pick, mat, 0, 15), s11 = hitStrength(pick, mat, 0, 11);
  assert.ok(s11 > s10 && s15 > s11 && s15 / s10 < (1 + 0.08 * 15) / (1 + 0.08 * 10));
  const cap = (n) => capacity({ player: { upgrades: { capacity: n } } });
  assert.ok(Math.abs(cap(10) - 100 * 1.1 ** 10) < 1e-9); assert.ok(Math.abs(cap(15) - 100 * 1.1 ** 13) < 1e-9);
});

test('upgrade effect texts: now -> next through effLevel for every line and tier', () => {
  const { effectOf } = U;
  assert.deepEqual(effectOf('pickPower', 0), { unit: 'pct', value: 100 });
  assert.ok(Math.abs(effectOf('pickPower', 10).value - 180) < 1e-9);
  assert.ok(Math.abs(effectOf('pickPower', 11).value - 100 * (1 + 0.08 * 10.8)) < 1e-9);
  assert.ok(Math.abs(effectOf('pickSpeed', 15).value - 100 / 0.94 ** 13) < 1e-9);
  assert.ok(Math.abs(effectOf('shovelSpeed', 5).value - 100 / 0.94 ** 5) < 1e-9);
  assert.equal(effectOf('capacity', 0).unit, 'kg'); assert.ok(Math.abs(effectOf('capacity', 15).value - capacity({ player: { upgrades: { capacity: 15 } } })) < 1e-9);
  for (const line of Object.keys(LINES)) for (let l = 0; l < 15; l++) assert.ok(effectOf(line, l + 1).value > effectOf(line, l).value, line + ' ' + l);
});
