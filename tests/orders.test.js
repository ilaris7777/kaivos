import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as O from '../js/shop/model/orders.js';

const FILL = ['soil', 'sand', 'clay', 'gravel', 'granite', 'limestone', 'chalk'].map((k) => MAT_INDEX[k]);
const ALL_UNLOCK = ['iron', 'copper', 'tin', 'quartz', 'silver'].map((k) => MAT_INDEX[k]);
function stateAt(kind, seed = 11) {
  const s = newGame(seed);
  if (kind === 'mid') { s.map.drills = ['a', 'b', 'c']; for (const k of Object.keys(s.player.upgrades)) s.player.upgrades[k] = 4; s.mine.unlocked = ALL_UNLOCK.slice(0, 3); }
  if (kind === 'late') { s.map.drills = new Array(10).fill('x'); for (const k of Object.keys(s.player.upgrades)) s.player.upgrades[k] = 10; s.mine.unlocked = ALL_UNLOCK; }
  return s;
}

test('estimateIncome hits the anchors and grows monotonically', () => {
  assert.equal(Math.round(O.estimateIncome(stateAt('start'))), 260);
  assert.equal(Math.round(O.estimateIncome(stateAt('mid'))), 430);
  assert.equal(Math.round(O.estimateIncome(stateAt('late'))), 1650);
  const top = stateAt('late'); for (const k of Object.keys(top.player.upgrades)) top.player.upgrades[k] = 15;   // effective level 13: the late anchor extends to ~2000 $/min
  assert.equal(Math.round(O.estimateIncome(top)), 2000);
  const l12 = stateAt('late'); for (const k of Object.keys(l12.player.upgrades)) l12.player.upgrades[k] = 12;
  assert.ok(O.estimateIncome(l12) > 1650 && O.estimateIncome(l12) < 2000);
  const s = stateAt('start'); const a = O.estimateIncome(s); s.player.upgrades.capacity = 3; assert.ok(O.estimateIncome(s) > a);
  s.money = 1e9; assert.equal(O.estimateIncome(s), O.estimateIncome(s));   // sales/money are not an input
});

test('generation: 3 orders, deterministic, never filler, only available minerals', () => {
  const a = stateAt('late'), b = stateAt('late');
  O.tickOrders(a, 0); O.tickOrders(b, 0);
  assert.equal(a.orders.list.length, 3);
  assert.deepEqual(a.orders, b.orders);
  const start = stateAt('start');
  for (let i = 0; i < 300; i++) {
    O.tickOrders(start, 400); O.tickOrders(start, 121);   // everything expires, slots refill after the delay: 300 fresh boards
    for (const o of start.orders.list) { assert.ok(!FILL.includes(o.mat)); assert.equal(o.mat, MAT_INDEX.coal); }   // schist (price < MIN_TRADE_PRICE) is never ordered
  }
  const late = stateAt('late'); const seen = new Set();
  for (let i = 0; i < 200; i++) { O.tickOrders(late, 800); O.tickOrders(late, 121); for (const o of late.orders.list) { assert.ok(!FILL.includes(o.mat)); seen.add(o.mat); } }
  assert.ok(seen.size >= 5);
  const mats = (st) => st.orders.list.map((o) => o.mat);
  const s2 = stateAt('late'); O.tickOrders(s2, 0);
  assert.equal(new Set(mats(s2)).size, 3, 'no duplicate minerals while alternatives exist');
});

test('qty, reward and time limit stay in bounds at start / mid / late', () => {
  for (const kind of ['start', 'mid', 'late']) {
    const s = stateAt(kind, 5); O.tickOrders(s, 0);
    for (let i = 0; i < 200; i++) {
      O.tickOrders(s, 800); O.tickOrders(s, 121);
      for (const o of s.orders.list) {
        const m = MATERIALS[o.mat], minutes = (o.expiresAt - s.orders.t) / 60;
        assert.ok(minutes >= 6 - 1e-9 && minutes <= 12 + 1e-9, 'time ' + minutes);
        assert.ok(o.qty >= 5 && Number.isInteger(o.qty));
        const same = s.orders.list.filter((x) => x.mat === o.mat).length;   // cap was divided by the open same-mineral orders at creation (<= same now)
        const cap = 0.4 * O.unitsPerMin(s, o.mat) * minutes / 3;
        assert.ok(o.qty >= Math.min(5, Math.round(cap)) && o.qty >= 5);
        assert.ok(o.qty <= Math.max(5, Math.round(0.4 * O.unitsPerMin(s, o.mat) * minutes)) + 1e-9, `${kind} ${m.id} qty ${o.qty}`);
        if (same > 1) assert.ok(o.qty <= Math.max(5, Math.round(0.4 * O.unitsPerMin(s, o.mat) * minutes)));
        const target = O.estimateIncome(s) * minutes * 0.35 / (m.price * 1.95);
        assert.ok(o.qty <= Math.max(5, Math.round(target)) + 1, `${kind} qty ${o.qty} target ${target}`);
        assert.ok(o.reward >= 200 && Number.isInteger(o.reward));
        const bonus = o.reward - o.qty * m.price, est = O.estimateIncome(s) * minutes;
        assert.ok(o.reward === 200 || (bonus >= est * 0.12 - 1 && bonus <= est * 0.2 + 1), `${kind} bonus ${bonus} vs ${est}`);
        assert.equal(o.delivered, 0);
      }
    }
  }
});

test('delivery: partial from backpack then storage, then complete pays the reward and refills', () => {
  const s = stateAt('start'); O.tickOrders(s, 0);
  const o = s.orders.list[0], id = o.id, mat = o.mat;
  assert.deepEqual(O.deliver(s, id), { given: 0, done: false, reward: 0 });
  s.backpack.items[mat] = 2; s.storage.items[mat] = 3;
  const r1 = O.deliver(s, id);
  assert.equal(r1.given, 5); assert.equal(r1.done, o.qty <= 5);
  if (o.qty > 5) {
    assert.equal(s.backpack.items[mat], undefined); assert.equal(s.storage.items[mat], undefined);
    assert.equal(o.delivered, 5);
    s.backpack.items[mat] = 1.5; s.storage.items[mat] = 1000;
    const money = s.money;
    const r2 = O.deliver(s, id);
    assert.equal(r2.done, true); assert.equal(r2.given, o.qty - 5); assert.equal(s.money, money + o.reward);
    assert.equal(s.backpack.items[mat], undefined, 'backpack first');
    assert.ok(Math.abs(s.storage.items[mat] - (1000 - (o.qty - 5 - 1.5))) < 1e-6);
    assert.equal(s.orders.list.length, 2); assert.equal(s.orders.wait.length, 1); assert.ok(!s.orders.list.some((x) => x.id === id));
  }
  assert.equal(O.deliver(s, 9999).given, 0);
});

test('expiry drops the order (and its partial delivery) and a new one appears', () => {
  const s = stateAt('start'); O.tickOrders(s, 0);
  const o = s.orders.list[0]; o.delivered = 3;
  const r = O.tickOrders(s, o.expiresAt - s.orders.t + 1);
  assert.ok(r.expired >= 1 && r.lost === 1 && r.created === 0);
  assert.ok(!s.orders.list.some((x) => x.id === o.id));
  assert.equal(s.orders.list.length + s.orders.wait.length, 3);
  O.tickOrders(s, 121);
  assert.ok(s.orders.list.length >= 2);
});

test('migration v4 -> v5 gives an empty board that fills on first tick', () => {
  const st = newGame(21); st.v = 4; delete st.orders;
  const out = migrate({ v: 4, state: st });
  assert.equal(out.v, SAVE_VERSION); assert.equal(SAVE_VERSION, 21);
  assert.deepEqual(out.orders.list, []);
  O.tickOrders(out, 0); assert.equal(out.orders.list.length, 3);
  assert.equal(newGame(1).orders.list.length, 0);
});

test('sanitise: garbage orders are dropped, numbers made finite', () => {
  assert.deepEqual(O.sanitizeOrders(null).list, []);
  const raw = { t: 'x', counter: NaN, next: -4, list: [
    { id: 1, mat: MAT_INDEX.coal, qty: 10, reward: 200, expiresAt: 500, delivered: 99 },
    { id: 2, mat: MAT_INDEX.soil, qty: 10, reward: 200, expiresAt: 500, delivered: 0 },
    { id: 3, mat: MAT_INDEX.iron, qty: NaN, reward: 200, expiresAt: 500, delivered: 0 },
    { id: 4, mat: MAT_INDEX.iron, qty: 10, reward: Infinity, expiresAt: 500, delivered: 0 },
    { id: 1, mat: MAT_INDEX.iron, qty: 10, reward: 200, expiresAt: 500, delivered: 0 },
    { id: 5, mat: MAT_INDEX.iron, qty: 8, reward: 100, expiresAt: 600, delivered: NaN },
    null, 'x'] };
  const o = O.sanitizeOrders(raw);
  assert.deepEqual(o.list.map((x) => x.id), [1, 5]);
  assert.equal(o.list[0].delivered, 9.99); assert.equal(o.list[1].delivered, 0);
  assert.ok(Number.isFinite(o.t) && Number.isFinite(o.counter) && o.next >= 6);
  const s = newGame(3); s.orders = JSON.parse(JSON.stringify(raw)); s.v = 5;
  assert.equal(migrate({ v: 5, state: s }).orders.list.length, 2);
});

test('refill delay: 1000 of each Common mineral completes at most 3 orders at once, the next only after 60..120 s', () => {
  const s = stateAt('start'); O.tickOrders(s, 0);
  s.storage.items[MAT_INDEX.coal] = 1000; s.storage.items[MAT_INDEX.schist] = 1000;
  let done = 0;
  for (let i = 0; i < 10; i++) { for (const o of [...s.orders.list]) if (O.deliver(s, o.id).done) done++; O.tickOrders(s, 0); }
  assert.equal(done, 3); assert.equal(s.orders.list.length, 0); assert.equal(s.orders.wait.length, 3);
  for (const w of s.orders.wait) assert.ok(w - s.orders.t >= 60 && w - s.orders.t <= 120);
  O.tickOrders(s, 59); assert.equal(s.orders.list.length, 0);
  O.tickOrders(s, 61); assert.equal(s.orders.list.length, 3);
  assert.ok(s.orders.list.every((o) => o.delivered === 0));
});

test('delivery works in cents: dust stays in the bag, credit equals what was removed', () => {
  const s = stateAt('start'); O.tickOrders(s, 0);
  const o = s.orders.list[0], mat = o.mat;
  s.backpack.items[mat] = 0.004; s.storage.items[mat] = 0.006;
  assert.equal(O.haveMat(s, mat), 0);
  assert.deepEqual(O.deliver(s, o.id), { given: 0, done: false, reward: 0 });
  assert.equal(s.backpack.items[mat], 0.004); assert.equal(s.storage.items[mat], 0.006); assert.equal(o.delivered, 0);
  s.backpack.items[mat] = 2.357; s.storage.items[mat] = 0.019;
  const r = O.deliver(s, o.id);
  assert.equal(r.given, 2.36); assert.equal(o.delivered, 2.36);   // 2.35 + 0.01
  assert.ok(Math.abs(s.backpack.items[mat] - 0.007) < 1e-9); assert.ok(Math.abs(s.storage.items[mat] - 0.009) < 1e-9);
  s.backpack.items[mat] = -3; s.storage.items[mat] = NaN;
  assert.equal(O.haveMat(s, mat), 0);
  assert.equal(O.deliver(s, o.id).given, 0);
});

test('shared cap: several open orders of one mineral split the per-mineral cap', () => {
  const s = stateAt('start'); O.tickOrders(s, 0);   // start: coal + schist, 3 orders, so one of them has two orders
  const cap = (o) => 0.4 * O.unitsPerMin(s, o.mat) * ((o.expiresAt - s.orders.t) / 60);
  const seenMat = {};
  s.orders.list.forEach((o) => { const k = seenMat[o.mat] = (seenMat[o.mat] || 0) + 1; assert.ok(o.qty <= Math.max(5, Math.round(cap(o) / k)), 'k-th order of a mineral uses cap/k'); });
});

test('sanitise: qty rounded first, expiry/reward/readyAt clamped', () => {
  const o = O.sanitizeOrders({ t: 100, list: [{ id: 1, mat: MAT_INDEX.coal, qty: 10.4, reward: 1e9, expiresAt: 1e9, delivered: 10.4 }], wait: [5e6, 'x', 150, 160] });
  const x = o.list[0];
  assert.equal(x.qty, 10); assert.equal(x.delivered, 9.99); assert.ok(x.expiresAt <= 100 + 720);
  assert.ok(x.reward <= 10 * MATERIALS[MAT_INDEX.coal].price * 2.3 + 3000 * 12 * 0.2 + 1);
  assert.equal(o.wait.length, 2); assert.ok(o.wait.every((w) => w <= 100 + 120));
});
