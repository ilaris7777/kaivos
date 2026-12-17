// Tasapainotus 0.42 (balance and playability pass): the event ramp, the smaller vault money and the backpack drop. Numbers: docs/tasapaino-0.42.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/map/model/islandgen.js';
import '../js/map/model/mapgen2.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { EVENT } from '../js/map/data/events.js';
import { slotEvents, activeEvents } from '../js/map/model/events.js';
import { eventLevelArgs, beginEvent, openEventPrize, slotOfKey } from '../js/mine/model/eventLevel.js';
import { generateEvent, themeCells, eventScale, EVENT_GEN_VERSION } from '../js/mine/model/genEvent.js';
import { createMine } from '../js/mine/model/mine.js';
import { lootFor } from '../js/mine/model/treasure.js';
import { TREASURE } from '../js/mine/data/features.js';
import { dropItem, DROP_CONFIRM_VALUE, dropNeedsConfirm } from '../js/mine/model/backpack.js';
import { checksum } from '../js/mine/model/gen.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { t } from '../js/shared/i18n.js';

test('0.42: no save version change, event generator version unchanged (scale 1 = the old level)', () => {
  assert.equal(SAVE_VERSION, 25); assert.equal(EVENT_GEN_VERSION, 1);
});

test('event ramp: slots 0-2 (the first hour of play) are smaller, slot 3 on is full size; the ramp only grows', () => {
  assert.deepEqual(EVENT.RAMP, [0.25, 0.4, 0.6]);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(eventScale), [0.25, 0.4, 0.6, 1, 1, 1]);
  assert.equal(eventScale(-3), 0.25); assert.equal(eventScale('x'), 1); assert.equal(eventScale(undefined), 1);
  for (let s = 1; s < 6; s++) assert.ok(eventScale(s) >= eventScale(s - 1));
});

test('themeCells and generateEvent: scale 1 (and the default) is byte-identical to the old level; a scaled level holds fewer theme cells', () => {
  for (const theme of ['goldRush', 'crystalCave', 'meteorShower']) {
    const a = generateEvent({ seed: 77, theme }), b = generateEvent({ seed: 77, theme, scale: 1 });
    assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den));
    const small = generateEvent({ seed: 77, theme, scale: 0.25 });
    assert.equal(small.event.scale, 0.25);
    for (const [m, n] of Object.entries(themeCells(theme, a.event.tier))) {
      const want = themeCells(theme, a.event.tier, 0.25)[m];
      assert.ok(want <= Math.ceil(n * 0.25) + 1 && want >= 1, theme + ' ' + m);
      assert.ok((small.event.cells[m] || 0) < (a.event.cells[m] || 0), theme + ' fewer cells of ' + m);
    }
  }
  assert.deepEqual(themeCells('goldRush', 2, 5), themeCells('goldRush', 2), 'a scale over 1 is capped at 1');
  assert.deepEqual(themeCells('goldRush', 2, NaN), themeCells('goldRush', 2), 'a bad scale is 1');
});

test('event level arguments carry the slot scale; the prize money follows it (gems and gear do not)', async () => {
  const w = newGame(42, { mapVersion: 1 });
  const e0 = slotEvents(w, 0)[0], e5 = slotEvents(w, 5)[0];
  assert.equal(eventLevelArgs(e0).scale, 0.25); assert.equal(eventLevelArgs(e5).scale, 1);
  assert.equal(slotOfKey('7.1'), 7); assert.equal(slotOfKey('0.0'), 0); assert.equal(slotOfKey(undefined), 0);
  const st = newGame(3);
  for (const seed of [11, 12, 13]) {
    const full = lootFor(st, { kind: 'event', seed, tier: 3 }), small = lootFor(st, { kind: 'event', seed, tier: 3, scale: 0.25 });
    assert.ok(Math.abs(small.money - full.money * 0.25) <= 10, 'money x0.25 (rounded to 10 $)');
    assert.deepEqual(small.gems, full.gems); assert.deepEqual(small.gear, full.gear);
    assert.equal(lootFor(st, { kind: 'abandoned', seed, dist: 12, scale: 0.25 }).money, lootFor(st, { kind: 'abandoned', seed, dist: 12 }).money, 'scale is for events only');
  }
  // a real slot-0 event: the level is the scaled one and the prize pays the scaled money
  const g = newGame(42, { mapVersion: 1 }); g.stats.playMs = 5000;
  const ev = activeEvents(g)[0]; g.map.pos = { q: ev.q, r: ev.r };
  const lvl = await createMine(eventLevelArgs(ev));
  assert.equal(lvl.event ? lvl.event.scale : generateEvent(eventLevelArgs(ev)).event.scale, 0.25);
  beginEvent(g, ev);
  const c = lvl.vault.chest; lvl.player.x = (c.x0 + c.x1) / 2; lvl.player.y = c.y1;
  const m0 = g.money, r = openEventPrize(g, lvl);
  assert.equal(r.ok, true);
  const full = lootFor(newGame(42, { mapVersion: 1 }), { kind: 'event', seed: ev.seed, tier: r.loot.tier });
  assert.ok(Math.abs((g.money - m0) - full.money * 0.25) <= 10);
});

test('vault money: 1200-3600 x distance scale (was 2000-6000)', () => {
  assert.deepEqual(TREASURE.abandoned.money, [1200, 3600]);
  const st = newGame(5);
  for (let seed = 1; seed < 60; seed++) { const m = lootFor(st, { kind: 'abandoned', seed, dist: 10 }).money; assert.ok(m >= 1200 && m <= 3600, String(m)); }
  const far = lootFor(st, { kind: 'abandoned', seed: 9, dist: 36 }).money, near = lootFor(st, { kind: 'abandoned', seed: 9, dist: 10 }).money;
  assert.ok(Math.abs(far - 2 * near) <= 10, 'distance 36 pays x2');
});

test('Pudota: drops a whole stack or a part; never below zero; unknown keys drop nothing', () => {
  const st = newGame(1);
  st.backpack.items[MAT_INDEX.granite] = 12.5; st.backpack.items.wood = 3;
  assert.equal(dropItem(st, MAT_INDEX.granite, 2.5), 2.5); assert.equal(st.backpack.items[MAT_INDEX.granite], 10);
  assert.equal(dropItem(st, String(MAT_INDEX.granite)), 10); assert.equal(st.backpack.items[MAT_INDEX.granite], undefined);
  assert.equal(dropItem(st, 'wood', 99), 3); assert.equal(st.backpack.items.wood, undefined);
  assert.equal(dropItem(st, 'nothing'), 0); assert.equal(dropItem(st, 'wood', -1), 0);
  assert.ok(DROP_CONFIRM_VALUE > 0);
  assert.equal(dropNeedsConfirm(MAT_INDEX.granite, 500), false, 'filler drops at once');
  assert.equal(dropNeedsConfirm(MAT_INDEX.gold, 3), true, '3 gold = 165 $: asks twice');
  assert.equal(dropNeedsConfirm(MAT_INDEX.coal, 2), false, '9 $ of coal: at once');
  assert.equal(dropNeedsConfirm('rope', 1), false);
  for (const k of ['ui.inv.drop', 'ui.inv.dropSure', 'ui.inv.dropTip', 'map.event.card.small']) assert.notEqual(t(k, { name: 'x' }), k);
});

test('0.42 review: dynamite always asks before dropping', async () => {
  const { dropNeedsConfirm } = await import('../js/mine/model/backpack.js');
  assert.equal(dropNeedsConfirm('dynamite', 1), true);
  assert.equal(dropNeedsConfirm('dynamite', 0), false);
});
