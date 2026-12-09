// Elevator chest (Hissin arkku, C1): price, buy / deny reasons, storeMinerals, refund, save v21 and the sanitiser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { ELEV } from '../js/mine/model/elevator.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import FI from '../js/shared/text/fi.js';
const t = (k) => FI[k] || k;

const rich = () => {
  const s = newGame(1);
  s.money = 50000;
  for (const k of ['iron', 'tin', 'silver', 'copper']) s.storage.items[MAT_INDEX[k]] = 50;
  return s;
};
const withKit = () => { const s = rich(); assert.ok(E.buyElevator(s).ok); return s; };

test('price: 10 000 $ + 20 iron + 10 tin + 4 silver', () => {
  assert.deepEqual(E.ELEV_CHEST_PRICE, { money: 10000, iron: 20, tin: 10, silver: 4 });
  assert.equal(ELEV.chest, E.ELEV_CHEST_PRICE);
});

test('buy: needs the kit, money and minerals; one only; storage first', () => {
  let s = rich();
  assert.equal(E.canBuyElevChest(s).reason, 'needKit');
  s = withKit();
  s.money = 100; assert.equal(E.canBuyElevChest(s).reason, 'money');
  s.money = 50000; s.storage.items[MAT_INDEX.silver] = 3; assert.equal(E.canBuyElevChest(s).reason, 'mats');
  s.storage.items[MAT_INDEX.silver] = 2; s.backpack.items[MAT_INDEX.silver] = 2;   // 2 + 2 in the backpack is enough
  const m0 = s.money;
  const r = E.buyElevChest(s);
  assert.ok(r.ok);
  assert.equal(s.money, m0 - 10000);
  assert.equal(s.player.elevator.chest, 1);
  assert.equal((s.storage.items[MAT_INDEX.silver] || 0) + (s.backpack.items[MAT_INDEX.silver] || 0), 0);   // storage first, the rest from the backpack
  assert.equal(s.storage.items[MAT_INDEX.iron], 15); assert.equal(s.storage.items[MAT_INDEX.tin], 40);
  assert.equal(E.canBuyElevChest(s).reason, 'max');
  assert.equal(E.buyElevChest(s).ok, false);
});

test('storeMinerals moves only minerals; wood, rope, dynamite stay; needs the chest', () => {
  const s = withKit();
  s.backpack.items[MAT_INDEX.iron] = 5; s.backpack.items[MAT_INDEX.coal] = 3; s.backpack.items.wood = 7; s.backpack.items.rope = 2; s.backpack.items.dynamite = 4;
  assert.equal(E.storeMinerals(s).reason, 'noChest');
  assert.ok(E.buyElevChest(s).ok);
  const ironBefore = s.storage.items[MAT_INDEX.iron];
  const r = E.storeMinerals(s);
  assert.ok(r.ok); assert.equal(r.n, 8); assert.ok(r.value > 0);
  assert.equal(s.storage.items[MAT_INDEX.iron], ironBefore + 5);
  assert.equal(s.storage.items[MAT_INDEX.coal], 3);
  assert.equal(s.backpack.items[MAT_INDEX.iron], undefined); assert.equal(s.backpack.items[MAT_INDEX.coal], undefined);
  assert.equal(s.backpack.items.wood, 7); assert.equal(s.backpack.items.rope, 2); assert.equal(s.backpack.items.dynamite, 4);
  assert.equal(E.storeMinerals(s).reason, 'empty');
  assert.equal(s.backpack.items.wood, 7);
});

test('refund: the chest money comes back on a new mine, the flag resets, idempotent, minerals are not refunded', () => {
  const s = withKit();
  assert.ok(E.buyElevChest(s).ok);
  assert.equal(E.refundMoney(s), 1500 + 10000);
  const iron = s.storage.items[MAT_INDEX.iron], m0 = s.money;
  const r = E.newMineRefund(s);
  assert.equal(r.money, 11500); assert.equal(s.money, m0 + 11500);
  assert.deepEqual(s.player.elevator, { owned: 0, chest: 0 });
  assert.equal(s.storage.items[MAT_INDEX.iron], iron);
  const again = E.newMineRefund(s);
  assert.equal(again.money, 0); assert.equal(s.money, m0 + 11500);
});

test('save v21: v20 saves migrate with chest 0, the flag survives load, a chest without a kit is dropped', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const old = newGame(3); old.v = 20; old.money = 321; old.player.elevator = { owned: 1 };
  const out = migrate({ v: 20, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.deepEqual(out.player.elevator, { owned: 1, chest: 0 }); assert.equal(out.money, 321);
  const noEl = newGame(3); delete noEl.player.elevator;
  assert.deepEqual(migrate({ v: 20, state: noEl }).player.elevator, { owned: 0, chest: 0 });
  const s = withKit(); E.buyElevChest(s);
  assert.deepEqual(migrate({ v: SAVE_VERSION, state: JSON.parse(JSON.stringify(s)) }).player.elevator, { owned: 1, chest: 1 });
  const bad = JSON.parse(JSON.stringify(newGame(4))); bad.player.elevator = { owned: 0, chest: 1 };
  assert.deepEqual(migrate({ v: SAVE_VERSION, state: bad }).player.elevator, { owned: 0, chest: 0 });
  assert.deepEqual(newGame(5).player.elevator, { owned: 0, chest: 0 });
});

test('texts exist', () => {
  for (const k of ['ui.ctx.elevChest', 'mine.elevChestStored', 'mine.elevChestEmpty', 'shop.goods.elevChest', 'shop.goods.elevChestDesc', 'shop.goods.elevChestNeedKit', 'shop.goods.elevChestOwned']) assert.notEqual(t(k), k, k);
});
