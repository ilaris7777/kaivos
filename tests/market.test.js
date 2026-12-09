import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS, MIN_TRADE_PRICE } from '../js/mine/data/materials.js';
import { newGame } from '../js/shared/state.js';
import * as M from '../js/shop/model/market.js';
import * as E from '../js/shop/model/economy.js';
import { migrate } from '../js/shared/migrate.js';
import { SAVE_VERSION } from '../js/shared/state.js';
import { sellRows, applyView } from '../js/shop/model/listModel.js';

const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(p * (b.length - 1))]; };

test('rate range after 2 minutes matches the rarity targets (10-90 %)', () => {
  const targets = { coal: [0.83, 1.19], iron: [0.72, 1.30], silver: [0.69, 1.42] };
  const N = 1500;
  const finals = { coal: [], iron: [], silver: [] };
  for (let run = 0; run < N; run++) {
    const s = newGame(1000 + run); s.market.nextSurge = 1e9;
    M.tickMarket(s, 120);
    for (const k of Object.keys(finals)) finals[k].push(s.market.rates[MAT_INDEX[k]]);
  }
  for (const [k, [lo, hi]] of Object.entries(targets)) {
    const p10 = pct(finals[k], 0.1), p90 = pct(finals[k], 0.9);
    assert.ok(Math.abs(p10 - lo) < 0.035, `${k} p10 ${p10} vs ${lo}`);
    assert.ok(Math.abs(p90 - hi) < 0.045, `${k} p90 ${p90} vs ${hi}`);
  }
});

test('rate stays in [0.5, 2] and mean-reverts', () => {
  const s = newGame(5); s.market.nextSurge = 1e9;
  let lo = 9, hi = 0, sum = 0, n = 0;
  for (let i = 0; i < 20000; i++) { M.tickMarket(s, 5); const r = s.market.rates[MAT_INDEX.silver]; lo = Math.min(lo, r); hi = Math.max(hi, r); sum += Math.log(r); n++; }
  assert.ok(lo >= 0.5 && hi <= 2);
  assert.ok(Math.abs(sum / n) < 0.1);
});

test('deterministic given state and time', () => {
  const a = newGame(77), b = newGame(77);
  M.tickMarket(a, 600);
  for (let i = 0; i < 2400; i++) M.tickMarket(b, 0.25);   // different dt slicing, same game time
  assert.equal(Math.round(b.market.t), a.market.t);
  assert.deepEqual(JSON.parse(JSON.stringify(a.market)), JSON.parse(JSON.stringify(b.market)));
  assert.notDeepEqual(newGame(78).market.rates, a.market.rates);
});

test('quote is the integral of the unit price and falls with pressure', () => {
  const s = newGame(3), id = MAT_INDEX.iron, D = M.depthOf(id);
  assert.equal(D, 400);
  assert.equal(M.depthOf(MAT_INDEX.soil), 2500); assert.equal(M.depthOf(MAT_INDEX.coal), 1000); assert.equal(M.depthOf(MAT_INDEX.silver), 300);
  const base = MATERIALS[id].price;
  assert.ok(Math.abs(M.quote(s, id, 100) - base * D * Math.log((D + 100) / D)) < 1e-9);
  // numeric integral of the unit price
  let sum = 0; const n = 200;
  for (let i = 0; i < n; i++) { sum += M.unitPrice(s, id); s.market.supply[id] += 1; }
  s.market.supply[id] = 0;
  assert.ok(Math.abs(sum - M.quote(s, id, n)) / sum < 0.01);
  assert.ok(M.quote(s, id, 1) <= base);
  assert.equal(M.quote(s, id, 0), 0);
});

test('selling lowers the next quote; supply decays with a 120 s half-life', () => {
  const s = newGame(4), id = MAT_INDEX.silver; s.market.nextSurge = 1e9;
  s.backpack.items[id] = 500;
  const before = E.quote(s, id, 10);
  const res = E.sell(s, 'backpack', id, 400);
  assert.equal(res.sold, 400); assert.ok(res.gained > 0 && res.gained < 400 * 60);
  assert.ok(E.quote(s, id, 10) < before * 0.5);
  const sup = s.market.supply[id]; assert.equal(sup, 400);
  const s2 = JSON.parse(JSON.stringify(s)); s2.market.supply[id] = 400;
  M.tickMarket(s2, 120);
  assert.ok(Math.abs(s2.market.supply[id] - 200) < 1);
  // sellAll adds pressure per mineral too
  s.backpack.items[MAT_INDEX.coal] = 50; E.sellAll(s, 'backpack');
  assert.equal(s.market.supply[MAT_INDEX.coal], 50);
  // wood is not sellable
  s.backpack.items.wood = 5; assert.deepEqual(E.sell(s, 'backpack', 'wood', 5), { sold: 0, gained: 0 });
});

test('splitting a batch pays the same as one batch (integral pricing)', () => {
  const a = newGame(6), b = newGame(6), id = MAT_INDEX.tin;
  a.backpack.items[id] = 100; b.backpack.items[id] = 100;
  const one = E.sell(a, 'backpack', id, 100).gained;
  let two = 0; for (let i = 0; i < 4; i++) two += E.sell(b, 'backpack', id, 25).gained;
  assert.ok(Math.abs(one - two) < 0.05);
});

test('surges: one at a time, 25-45 %, 150 s, only eligible non-filler minerals, no immediate repeat', () => {
  const FILL = ['soil', 'sand', 'clay', 'gravel', 'limestone', 'granite', 'chalk'].map((k) => MAT_INDEX[k]);
  const s = newGame(11); s.mine.unlocked = ['iron', 'copper', 'tin', 'quartz'].map((k) => MAT_INDEX[k]);
  const seen = new Set(); let active = 0, starts = 0, prev = null, lastMat = null;
  const N = 6000;
  for (let i = 0; i < N; i++) {
    M.tickMarket(s, 5);
    const g = s.market.surge;
    if (g) {
      assert.ok(g.mult >= 1.25 && g.mult <= 1.45);
      assert.ok(MATERIALS[g.mat].rarity === 'Common' || s.mine.unlocked.includes(g.mat));
      assert.ok(MATERIALS[g.mat].price > 0);
      assert.ok(!FILL.includes(g.mat), 'filler never surges');
      if (!prev || prev.endsAt !== g.endsAt) {
        starts++;
        if (prev) assert.ok(prev.endsAt <= s.market.t, 'no overlap');
        assert.notEqual(g.mat, lastMat, 'no immediate repeat');
        lastMat = g.mat;
      }
      seen.add(g.mat); assert.ok(g.endsAt - s.market.t <= 150);
    }
    prev = g || null;
    active += g ? 1 : 0;
  }
  assert.ok(starts > 50 && seen.size >= 4);
  // nothing unlocked or held: coal is the only Common mineral priced >= MIN_TRADE_PRICE (schist, chalk and filler are out)
  const f = newGame(14); const fs = new Set();
  for (let i = 0; i < 2000; i++) { M.tickMarket(f, 5); if (f.market.surge) fs.add(f.market.surge.mat); }
  assert.deepEqual([...fs], [MAT_INDEX.coal]);
  assert.ok(MATERIALS[MAT_INDEX.schist].price < MIN_TRADE_PRICE);
  const share = active / N;                 // 150 s on, 60..150 s off: about 0.59
  assert.ok(share > 0.3 && share < 0.75, 'active share ' + share);
  // an unlocked / held Rare mineral can be picked; a locked one that is not held cannot
  const t2 = newGame(12); t2.mine.unlocked = []; t2.storage.items[MAT_INDEX.silver] = 3;
  const picks = new Set();
  for (let i = 0; i < 6000; i++) { M.tickMarket(t2, 5); if (t2.market.surge) picks.add(t2.market.surge.mat); }
  assert.ok(picks.has(MAT_INDEX.silver)); assert.ok(!picks.has(MAT_INDEX.tin));
  const info = (() => { const u = newGame(13); u.market.surge = { mat: MAT_INDEX.coal, mult: 1.35, endsAt: 100 }; u.market.t = 40; return M.surgeInfo(u, MAT_INDEX.coal); })();
  assert.deepEqual(info, { pct: 35, left: 60 });
});

test('history is short, change is vs the last visit, markSeen resets it', () => {
  const s = newGame(8), id = MAT_INDEX.coal;
  M.tickMarket(s, 5 * 100);
  assert.ok(M.historyOf(s, id).length === 30);
  assert.equal(M.changeFor(s, id) === 0, false);
  M.markSeen(s);
  assert.ok(Math.abs(M.changeFor(s, id)) < 1e-3);
  // base x rate only: supply pressure and surge do not count as a market move
  s.market.supply[id] = 900; s.market.surge = { mat: id, mult: 1.4, endsAt: s.market.t + 100 };
  assert.ok(Math.abs(M.changeFor(s, id)) < 1e-3);
  assert.ok(Math.abs(s.market.last[id] - Math.round(M.baseOf(id) * s.market.rates[id] * 1e3) / 1e3) < 1e-9);
  s.market.supply[id] = 0; s.market.surge = null;
  const rows = sellRows(s, (i) => 'n' + i);
  const r = rows.find((x) => x.matId === id);
  assert.ok(r.hist.length === 30 && 'change' in r && 'surge' in r && r.base === 4.5);
  assert.equal(applyView(rows, { sort: 'change' }).length, rows.length);
  assert.ok(JSON.stringify(s.market).length < 30000);
});

test('a market loaded with garbage is repaired', () => {
  const bad = { t: NaN, acc: null, tick: 'x', nextSurge: Infinity, surge: { mat: 9999, mult: NaN, endsAt: 1 }, rates: {}, supply: {}, hist: { [MAT_INDEX.coal]: [1, NaN, null, 2] }, last: {} };
  bad.rates[MAT_INDEX.coal] = NaN; bad.rates[MAT_INDEX.iron] = -2; bad.rates[MAT_INDEX.tin] = null; bad.rates[MAT_INDEX.silver] = 1.3;
  bad.supply[MAT_INDEX.coal] = NaN; bad.supply[MAT_INDEX.iron] = -5; bad.supply[MAT_INDEX.tin] = Infinity; bad.supply[MAT_INDEX.silver] = 12;
  const m = M.sanitizeMarket(bad, 5);
  assert.equal(m.t, 0); assert.equal(m.acc, 0); assert.equal(m.tick, 0); assert.ok(Number.isFinite(m.nextSurge)); assert.equal(m.surge, null);
  for (const id of M.SELLABLE) { assert.ok(Number.isFinite(m.rates[id]) && m.rates[id] > 0); assert.ok(Number.isFinite(m.supply[id]) && m.supply[id] >= 0); }
  assert.equal(m.rates[MAT_INDEX.coal], 1); assert.equal(m.rates[MAT_INDEX.iron], 1); assert.equal(m.rates[MAT_INDEX.silver], 1.3);
  assert.equal(m.supply[MAT_INDEX.coal], 0); assert.equal(m.supply[MAT_INDEX.iron], 0); assert.equal(m.supply[MAT_INDEX.tin], 0); assert.equal(m.supply[MAT_INDEX.silver], 12);
  assert.deepEqual(m.hist[MAT_INDEX.coal], [1, 2]);
  assert.ok(M.sanitizeMarket(null, 3).tick === 0 && M.sanitizeMarket('x', 3).t === 0);
  // via migrate, and the repaired market still ticks and prices sanely
  const s = newGame(5); s.market = bad;
  const out = migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(s)) });
  M.tickMarket(out, 100);
  for (const id of M.SELLABLE) assert.ok(Number.isFinite(M.unitPrice(out, id)) && M.unitPrice(out, id) > 0);
  const good = newGame(6); M.tickMarket(good, 300);
  assert.deepEqual(M.sanitizeMarket(JSON.parse(JSON.stringify(good.market)), 6), good.market);
});

test('sellAll pays exactly the sum of the per-item cent quotes (label == paid)', () => {
  const s = newGame(21); s.market.nextSurge = 1e9; M.tickMarket(s, 50);
  for (const k of ['coal', 'iron', 'tin', 'silver', 'copper']) s.backpack.items[MAT_INDEX[k]] = 7.37;
  const label = E.mineralStock(s, 'backpack').reduce((a, r) => a + r.value, 0);
  const m0 = s.money, res = E.sellAll(s, 'backpack');
  assert.equal(res.gained, Math.round(label * 100) / 100);
  assert.equal(Math.round((s.money - m0) * 100) / 100, res.gained);
});
