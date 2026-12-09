import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import * as E from '../js/shop/model/economy.js';

const mk = () => ({
  money: 0, mine: { built: 0 },
  player: { upgrades: { pickPower: 0, pickSpeed: 0, shovelSpeed: 0, capacity: 0 }, relics: [], steps: 0, beacons: { owned: 0, placed: [] } },
  backpack: { items: {} }, storage: { items: { wood: 10, rope: 0 } },
});

test('upgrade cost examples', () => {
  assert.deepEqual(E.upgradeCost('pickPower', 0), { money: 20, mats: { [MAT_INDEX.granite]: 20 }, slots: [] });
  const c2 = E.upgradeCost('pickPower', 2);
  assert.equal(c2.mats[MAT_INDEX.granite], Math.round(20 * 1.32 ** 2));
  assert.equal(c2.mats[MAT_INDEX.gravel], Math.round(Math.round(20 * 1.32 ** 2) / 2));
  assert.equal(c2.money, Math.round(20 * 1.3 ** 2));
  const c5 = E.upgradeCost('pickPower', 5);
  assert.deepEqual(c5.mats, { [MAT_INDEX.iron]: 12 });
  assert.equal(E.upgradeCost('pickPower', 50), null); assert.equal(E.upgradeCost('pickPower', 15).slots.length, 1);
});

test('sell and sellAll use an explicit source', () => {
  const s = mk();
  s.backpack.items[MAT_INDEX.coal] = 10; s.storage.items[MAT_INDEX.coal] = 5; s.backpack.items.wood = 3;
  assert.deepEqual(E.sellAll(s, 'backpack'), { sold: 10, gained: 45 });
  assert.equal(s.storage.items[MAT_INDEX.coal], 5);        // storage untouched
  assert.equal(s.backpack.items.wood, 3);
  assert.deepEqual(E.sellAll(s, 'storage'), { sold: 5, gained: 22.5 });
  assert.equal(s.storage.items.wood, 10);                  // wood is never sold
  assert.equal(s.money, 67.5);
  s.backpack.items[MAT_INDEX.iron] = 4; s.storage.items[MAT_INDEX.iron] = 2;
  assert.deepEqual(E.sell(s, 'backpack', MAT_INDEX.iron, 3), { sold: 3, gained: 30 });
  assert.equal(s.backpack.items[MAT_INDEX.iron], 1);
  assert.equal(s.storage.items[MAT_INDEX.iron], 2);
  assert.deepEqual(E.sell(s, 'storage', MAT_INDEX.iron, Infinity), { sold: 2, gained: 20 });
  assert.equal(s.storage.items[MAT_INDEX.iron], undefined);
  assert.equal(s.backpack.items[MAT_INDEX.iron], 1);
  assert.deepEqual(E.sell(s, 'backpack', 'wood', 1), { sold: 0, gained: 0 });
  assert.throws(() => E.sell(s, 'both', MAT_INDEX.iron, 1));
});

test('mineralStock per source', () => {
  const s = mk();
  s.backpack.items[MAT_INDEX.coal] = 2; s.storage.items[MAT_INDEX.iron] = 3;
  assert.deepEqual(E.mineralStock(s, 'backpack').map((r) => r.matId), [MAT_INDEX.coal]);
  assert.deepEqual(E.mineralStock(s, 'storage').map((r) => [r.matId, r.value]), [[MAT_INDEX.iron, 30]]);
});

test('takeFromStorage respects capacity and leaves wood/rope', () => {
  const s = mk();
  s.storage.items[MAT_INDEX.iron] = 500;     // weight 1.3 each, capacity 100 -> 76.92 fit (cut to 0.01)
  s.storage.items[MAT_INDEX.coal] = 5;
  const moved = E.takeFromStorage(s);
  assert.equal(moved, 76.92);
  assert.equal(s.backpack.items[MAT_INDEX.iron], 76.92);
  assert.equal(s.storage.items[MAT_INDEX.iron], 423.08);
  assert.equal(s.backpack.items[MAT_INDEX.coal], undefined);
  assert.equal(s.storage.items[MAT_INDEX.coal], 5);
  assert.equal(s.storage.items.wood, 10);
  assert.equal(E.takeFromStorage(s), 0);     // full
  const t2 = mk(); t2.storage.items[MAT_INDEX.coal] = 5; t2.storage.items.wood = 4;
  assert.equal(E.takeFromStorage(t2), 5);
  assert.equal(t2.storage.items[MAT_INDEX.coal], undefined);
  assert.equal(t2.backpack.items.wood, undefined);
});

test('buy checks', () => {
  const s = mk();
  assert.equal(E.buyWood(s, 1).ok, false);
  s.money = 100;
  assert.ok(E.buyWood(s, 5).ok); assert.equal(s.money, 90); assert.equal(s.storage.items.wood, 15);
  assert.ok(E.buyRope(s, 2).ok); assert.equal(s.money, 60);
  assert.ok(E.buySteps(s).ok); assert.equal(s.player.steps, 5); assert.equal(s.money, 10);
  assert.equal(E.buySteps(s).reason, 'money');
});

test('buyUpgrade consumes money and minerals', () => {
  const s = mk(); s.money = 100;
  assert.equal(E.buyUpgrade(s, 'pickPower').reason, 'mats');
  s.backpack.items[MAT_INDEX.granite] = 12; s.storage.items[MAT_INDEX.granite] = 10;
  assert.ok(E.buyUpgrade(s, 'pickPower').ok);
  assert.equal(s.player.upgrades.pickPower, 1);
  assert.equal(s.money, 80);
  assert.equal((s.backpack.items[MAT_INDEX.granite] || 0) + (s.storage.items[MAT_INDEX.granite] || 0), 2);
});

test('beacon max and refund', () => {
  const s = mk(); s.money = 10000;
  assert.ok(E.buyBeacon(s).ok);
  assert.equal(E.buyBeacon(s).reason, 'max');
  s.player.relics.push('twinBeacon');
  assert.ok(E.buyBeacon(s).ok);
  assert.equal(s.money, 5000);
  s.mine.built = 9; s.player.beacons.placed = [{ x: 1, y: 2 }];
  const r = E.newMineRefund(s);
  assert.deepEqual(r, { money: 5000, wood: 4 });
  assert.equal(s.money, 10000); assert.equal(s.player.beacons.owned, 0);
  assert.equal(s.storage.items.wood, 14);
  assert.deepEqual(E.newMineRefund(s), { money: 0, wood: 0 });
});

test('storeAll', () => {
  const s = mk(); s.backpack.items[MAT_INDEX.soil] = 3; s.backpack.items.wood = 2;
  E.storeAll(s);
  assert.deepEqual(s.backpack.items, {});
  assert.equal(s.storage.items.wood, 12); assert.equal(s.storage.items[MAT_INDEX.soil], 3);
});

test('storeOne moves one mineral from backpack to storage only', () => {
  const s = mk(); s.backpack.items[MAT_INDEX.iron] = 3; s.backpack.items[MAT_INDEX.soil] = 2; s.storage.items[MAT_INDEX.iron] = 1.5;
  assert.equal(E.storeOne(s, MAT_INDEX.iron), 3);
  assert.equal(s.backpack.items[MAT_INDEX.iron], undefined); assert.equal(s.backpack.items[MAT_INDEX.soil], 2);
  assert.equal(s.storage.items[MAT_INDEX.iron], 4.5);
  assert.equal(E.storeOne(s, MAT_INDEX.iron), 0);
});

test('sellAll(backpack) leaves storage untouched', () => {
  const s = mk(); s.backpack.items[MAT_INDEX.iron] = 3; s.storage.items[MAT_INDEX.copper] = 7;
  E.sellAll(s, 'backpack');
  assert.equal(s.storage.items[MAT_INDEX.copper], 7); assert.deepEqual(s.backpack.items, {});
});

test('sell ignores bad amounts', () => {
  const s = mk(); s.backpack.items[MAT_INDEX.iron] = 3; const m = s.money;
  assert.deepEqual(E.sell(s, 'backpack', MAT_INDEX.iron, NaN), { sold: 0, gained: 0 });
  assert.deepEqual(E.sell(s, 'backpack', MAT_INDEX.iron, -2), { sold: 0, gained: 0 });
  assert.equal(s.money, m); assert.equal(s.backpack.items[MAT_INDEX.iron], 3);
});

test('shift-buy tells why it stopped: the next level lacks money (how much) or a mineral (which, how many)', () => {
  const s = mk(); s.money = 5;
  const a = E.buyUpgradesMax(s, 'pickPower', []); assert.equal(a.ok, false); assert.equal(a.reason, 'money'); assert.ok(a.short && a.short.money > 0);
  const t = mk(); t.money = 1e9;
  const b = E.buyUpgradesMax(t, 'pickPower', []); assert.equal(b.reason, 'mats'); assert.ok(b.short && b.short.id != null && b.short.n > 0, JSON.stringify(b));
  t.storage.items[b.short.id] = b.short.n; assert.ok(E.upgradeShortage(t, 'pickPower') === null || E.upgradeShortage(t, 'pickPower').id !== b.short.id);
});
