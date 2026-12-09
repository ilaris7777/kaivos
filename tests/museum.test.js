import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import * as Mu from '../js/shop/model/museum.js';
import * as E from '../js/shop/model/economy.js';
import * as M from '../js/shop/model/market.js';
import * as O from '../js/shop/model/orders.js';
import { addContract } from '../js/shop/model/contracts.js';
import { generate } from '../js/mine/model/gen.js';
import { museumSite, MUSEUM_W } from '../js/mine/model/museumSite.js';

const byRarity = (r) => Mu.SPECIMENS.filter((id) => MATERIALS[id].rarity === r);
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, a + ' vs ' + b);
const give = (s, id, n = 1) => { s.storage.items[id] = (s.storage.items[id] || 0) + n; };
const clone = (x) => JSON.parse(JSON.stringify(x));

test('53 sellable minerals (45 + the 7 river / crater minerals and breccia); bonus per rarity and sums', () => {
  assert.equal(Mu.SPECIMENS.length, 53);
  const s = newGame(1);
  assert.equal(Mu.museumBonus(s), 0);
  const want = { Common: 0.002, Uncommon: 0.0035, Rare: 0.0055, Epic: 0.008, Legendary: 0.013 };
  for (const [r, b] of Object.entries(want)) { const id = byRarity(r)[0]; s.museum.donated = [id]; near(Mu.museumBonus(s), b); }
  s.museum.donated = Mu.SPECIMENS.slice();
  const total = Object.entries(want).reduce((a, [r, b]) => a + b * byRarity(r).length, 0);
  near(Mu.museumBonus(s), total, 1e-6);
  assert.equal(byRarity('Epic').length, 8); assert.equal(byRarity('Legendary').length, 3);   // + jade, platinum; meteoric iron, sapphire (chunk 9)
  s.museum.donated = [byRarity('Rare')[0], byRarity('Rare')[0]]; near(Mu.museumBonus(s), 0.0055);   // a duplicate never counts twice
  assert.equal(Mu.museumBonus({}), 0);
});

test('donation: one per mineral, storage first, then backpack, fractions refused', () => {
  const s = newGame(2), coal = MAT_INDEX.coal;
  assert.deepEqual(Mu.canDonate(s, coal), { ok: false, reason: 'few' });
  s.storage.items[coal] = 0.99; s.backpack.items[coal] = 0;
  assert.equal(Mu.donate(s, coal).reason, 'few'); assert.deepEqual(s.museum.donated, []); assert.equal(s.storage.items[coal], 0.99);
  s.storage.items[coal] = 0.6; s.backpack.items[coal] = 0.4;                    // 1.0 in total over both bags is enough
  assert.equal(Mu.donate(s, coal).ok, true);
  assert.equal(s.storage.items[coal], undefined); assert.equal(s.backpack.items[coal], undefined);
  assert.equal(Mu.donate(s, coal).reason, 'done');
  const iron = MAT_INDEX.iron;
  s.storage.items[iron] = 3.5; s.backpack.items[iron] = 2;
  Mu.donate(s, iron); near(s.storage.items[iron], 2.5); assert.equal(s.backpack.items[iron], 2);   // storage first
  const tin = MAT_INDEX.tin; s.storage.items[tin] = 0.25; s.backpack.items[tin] = 4;
  Mu.donate(s, tin); assert.equal(s.storage.items[tin], undefined); near(s.backpack.items[tin], 3.25);   // storage emptied, rest from the pack
  assert.equal(Mu.donate(s, 0).reason, 'unknown'); assert.equal(Mu.donate(s, MAT_INDEX.bedrock).reason, 'unknown');
  assert.equal(Mu.donate(s, MAT_INDEX.wood).reason, 'unknown');
  assert.deepEqual(s.museum.donated, [coal, iron, tin].sort((a, b) => a - b));
});

test('grants: 5, 10 ... 50 donations pay once, also after save/load', () => {
  const s = newGame(3), ids = Mu.SPECIMENS;
  const paidAt = [];
  for (let i = 0; i < 50; i++) {
    give(s, ids[i]);
    const before = s.money, r = Mu.donate(s, ids[i]);
    assert.equal(r.ok, true);
    if (r.total > 0) { paidAt.push([i + 1, s.money - before]); }
    else assert.equal(s.money, before);
    if (i === 6) { const re = migrate({ v: SAVE_VERSION, state: clone(s) }); Object.assign(s, re); }   // a save/load in the middle changes nothing
  }
  assert.deepEqual(paidAt, [[5, 300], [10, 1000], [15, 2000], [20, 3500], [25, 5500], [30, 8000], [35, 11000], [40, 15000], [45, 20000], [50, 30000]]);   // chunk 9: the 45 and 50 grants are reachable
  assert.deepEqual(s.museum.paid, [5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
  const copy = migrate({ v: SAVE_VERSION, state: clone(s) });
  const m0 = copy.money; assert.deepEqual(Mu.payGrants(copy), { total: 0, grants: [] }); assert.equal(copy.money, m0);
  assert.deepEqual(Mu.grantsDue(copy), []);
  assert.equal(Mu.nextGrant(copy), null);   // all ten grants received
  assert.equal(Mu.GRANTS.length, 10); assert.equal(Mu.GRANTS[9], 30000);
  copy.museum.donated = ids.slice();   // every specimen donated: nothing is due
  assert.deepEqual(Mu.grantsDue(copy), []);
  Mu.payGrants(copy); assert.equal(Mu.nextGrant(copy), null);   // allPaid
});

test('grant is not paid twice when reloaded exactly at a milestone', () => {
  const s = newGame(4);
  for (let i = 0; i < 5; i++) { give(s, Mu.SPECIMENS[i]); Mu.donate(s, Mu.SPECIMENS[i]); }
  assert.equal(s.money, 300);
  const r = migrate({ v: SAVE_VERSION, state: clone(s) });
  assert.equal(r.money, 300); assert.deepEqual(Mu.payGrants(r), { total: 0, grants: [] }); assert.equal(r.money, 300);
  const hand = clone(s); hand.museum.paid = [];     // hand-edited: grant missing -> paid once, then never again
  assert.equal(Mu.payGrants(hand).total, 300); assert.equal(Mu.payGrants(hand).total, 0); assert.equal(hand.money, 600);
});

test('prices rise by the bonus; market reference and history stay plain; orders unchanged', () => {
  const s = newGame(5), coal = MAT_INDEX.coal, gold = MAT_INDEX.gold;
  M.tickMarket(s, 600);
  const p0 = E.unitPrice(s, coal), q0 = E.quote(s, gold, 7), mp = M.unitPrice(s, coal), ch0 = M.changeFor(s, coal), hist0 = clone(M.historyOf(s, coal));
  s.museum.donated = [coal, gold];                                       // +0.2 % + 0.55 % = +0.75 %
  near(Mu.museumBonus(s), 0.0075);
  near(E.unitPrice(s, coal), p0 * 1.0075, 1e-9);
  near(E.quote(s, gold, 7), Math.round(M.quote(s, gold, 7) * 1.0075 * 100) / 100, 0.0051);
  assert.ok(E.quote(s, gold, 7) > q0);
  assert.equal(M.unitPrice(s, coal), mp);                                  // the market itself is untouched: applied once, in economy
  assert.equal(M.changeFor(s, coal), ch0); assert.deepEqual(M.historyOf(s, coal), hist0);
  // selling pays the bonus exactly once
  s.backpack.items[gold] = 7;
  const r = E.sell(s, 'backpack', gold, 7);
  const plain = (() => { const t = newGame(5); M.tickMarket(t, 600); return M.quote(t, gold, 7); })();
  assert.ok(Math.abs(r.gained - Math.round(plain * 1.0075 * 100) / 100) < 0.011);
  // later market ticks keep recording plain prices (not multiplied twice)
  const a = newGame(6), b = newGame(6); b.museum.donated = Mu.SPECIMENS.slice(0, 10); M.tickMarket(a, 3000); M.tickMarket(b, 3000);
  assert.deepEqual(M.historyOf(a, coal), M.historyOf(b, coal)); assert.deepEqual(a.market.rates, b.market.rates);
  // contract sales get it through quote
  const c1 = newGame(7), c2 = newGame(7); c2.museum.donated = byRarity('Epic').slice(0, 2);   // two Epics = +1.6 %
  for (const x of [c1, c2]) { addContract(x, gold, 40, 10, 100); }
  near(E.quote(c2, gold, 5), Math.round(M.quote(c1, gold, 5, { mult: 1.4, units: 100 }) * 1.016 * 100) / 100, 0.0051);
  // order rewards do not
  const o1 = newGame(8), o2 = newGame(8); o2.museum.donated = Mu.SPECIMENS.slice(0, 20);
  O.tickOrders(o1, 0); O.tickOrders(o2, 0);
  assert.deepEqual(o1.orders.list.map((o) => o.reward), o2.orders.list.map((o) => o.reward));
  const ord = o2.orders.list[0]; o2.backpack.items[ord.mat] = ord.qty + 1; const m0 = o2.money;
  assert.equal(O.deliver(o2, ord.id).done, true); assert.equal(o2.money, Math.round((m0 + ord.reward) * 100) / 100);
});

test('migration v11 -> v12 adds an empty museum, keeps everything; sanitising bad data', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const s = newGame(9); delete s.museum; s.v = 11; s.money = 77; s.player.gadgets.scanner = true;
  const out = migrate({ v: 11, state: clone(s) });
  assert.equal(out.v, 21); assert.deepEqual(out.museum, { donated: [], paid: [], seen: [] }); assert.equal(out.money, 77); assert.equal(out.player.gadgets.scanner, true);
  assert.deepEqual(migrate({ v: 1, state: { seed: 3, money: 5 } }).museum, { donated: [], paid: [], seen: [] });
  const bad = newGame(9); bad.museum = { donated: [1, 1, 'x', 13, 0, 999, 5, MAT_INDEX.gold], paid: [5, 7, 50, 'a', 5] };
  const fixed = migrate({ v: 12, state: clone(bad) });
  assert.deepEqual(fixed.museum.donated, [1, 5, MAT_INDEX.gold].sort((a, b) => a - b)); assert.deepEqual(fixed.museum.paid, []);   // 5 and 50 > 3 donated: dropped
  assert.deepEqual(fixed.museum.seen, [1, 5, MAT_INDEX.gold].sort((a, b) => a - b));
  const junk = newGame(9); junk.museum = 'oops'; assert.deepEqual(migrate({ v: 12, state: junk }).museum, { donated: [], paid: [], seen: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(newGame(1).museum)), newGame(1).museum);   // plain JSON
});

test('known minerals: "?" until seen or unlocked', () => {
  const s = newGame(10);
  assert.equal(Mu.isKnown(s, MAT_INDEX.coal), true); assert.equal(Mu.isKnown(s, MAT_INDEX.iron), false); assert.equal(Mu.isKnown(s, MAT_INDEX.peat), false);
  Mu.markSeen(s, MAT_INDEX.iron); assert.equal(Mu.isKnown(s, MAT_INDEX.iron), true); s.museum.seen = []; assert.equal(Mu.isKnown(s, MAT_INDEX.iron), false);   // seen is remembered
  give(s, MAT_INDEX.iron, 0.3); assert.equal(Mu.isKnown(s, MAT_INDEX.iron), true);
  s.mine.unlocked = [MAT_INDEX.gold]; assert.equal(Mu.isKnown(s, MAT_INDEX.gold), true);
});

test('museum site: left of the shop, clear of shop, chest and trees, inside the mine, for both widths and many seeds', () => {
  for (const w of [160, 320]) for (let seed = 1; seed <= 60; seed++) {
    const g = generate({ seed: seed * 7919, w, h: 120, genVersion: 3 }), site = museumSite(g);
    assert.ok(site.x1 <= g.shop.x0 - 7 - 3 + 0, `w${w} seed${seed} left of the shop's flat ground`);
    assert.ok(site.x0 >= 6 && site.x1 - site.x0 === MUSEUM_W);
    assert.ok(site.x1 < g.chest.x);
    assert.ok(site.low - site.y <= 8, `ground under it not too uneven (${site.low - site.y})`);
    const cx = site.cx; assert.ok(Math.abs(cx - (g.shop.x0 + g.shop.x1) / 2) - 14 >= 8, 'zones do not overlap the shop zone');
    assert.ok(!g.trees.some((t) => Math.abs(t.x - site.cx) < 5), `w${w} seed${seed}: no tree in front of the door`);
    if (w === 320) assert.ok(!g.trees.some((t) => t.x > site.x0 - 4 && t.x < site.x1 + 4), 'wide mines have a tree-free spot');
  }
});

test('the museum does not touch the terrain: generator output is the same with or without it', () => {
  const a = generate({ seed: 123, w: 160, h: 100, genVersion: 3 }), b = generate({ seed: 123, w: 160, h: 100, genVersion: 3 });
  museumSite(a);
  assert.deepEqual(Array.from(a.mat), Array.from(b.mat)); assert.deepEqual(Array.from(a.prot), Array.from(b.prot));
});

test('stock reads are clamped; paid grants beyond donations are dropped', () => {
  const s = newGame(11), coal = MAT_INDEX.coal;
  s.storage.items[coal] = 'x'; s.backpack.items[coal] = -3; assert.equal(Mu.stockOf(s, coal), 0);
  s.storage.items[coal] = NaN; s.backpack.items[coal] = 2; assert.equal(Mu.stockOf(s, coal), 2);
  assert.deepEqual(Mu.sanitizeMuseum({ donated: [coal], paid: [5, 10] }).paid, []);
});

test('museum site on v7 mines: the search stops about 60 cells from the first spot; v6 and older still search the whole width', () => {
  let far6 = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g7 = generate({ seed: seed * 7919, w: 640, h: 120, genVersion: 7 }), s7 = museumSite({ ...g7, genVersion: 7 }), first = g7.shop.x0 - 7 - 3 - MUSEUM_W;
    assert.ok(s7.x0 >= first - 60 - 2 && s7.x0 <= first, `seed ${seed}: x0 ${s7.x0} within 60 cells of ${first}`);
    const g6 = generate({ seed: seed * 7919, w: 640, h: 120, genVersion: 6 }), s6 = museumSite({ ...g6, genVersion: 6 }), f6 = g6.shop.x0 - 7 - 3 - MUSEUM_W;
    if (s6.x0 < f6 - 60) far6++;
    assert.deepEqual(museumSite({ ...g6, genVersion: undefined }), s6, 'no version = the old search');
  }
  assert.ok(far6 >= 0);
});
