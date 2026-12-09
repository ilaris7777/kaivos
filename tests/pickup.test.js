import test from 'node:test';
import assert from 'node:assert/strict';
import { createPickupLog, pickupText, fmtPickupAmount, PICKUP_TTL_MS } from '../js/mine/ui/pickupLog.js';
import { describeCell } from '../js/mine/ui/hover.js';
import { hitCell } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { createMine } from '../js/mine/model/mine.js';
import { setClock } from '../js/mine/model/backpack.js';
import { newGame } from '../js/shared/state.js';
import { bus } from '../js/shared/bus.js';

test('pickup amounts never show as "+0"', () => {
  assert.equal(fmtPickupAmount(0.4), '0,4');
  assert.equal(fmtPickupAmount(0.04), '0,04');
  assert.equal(fmtPickupAmount(0.001), '<0,01');
  assert.equal(fmtPickupAmount(1.568), '1,6');
  assert.equal(fmtPickupAmount(42.2), '42');
});

test('pickup log aggregates per material and extends the lifetime on every add', () => {
  const log = createPickupLog();
  log.add('gold', 0.4, 0, 0); const e = log.add('gold', 0.4, 0, 1000);
  assert.ok(Math.abs(e.n - 0.8) < 1e-9);
  assert.equal(e.until, 1000 + PICKUP_TTL_MS);          // a continuous dig keeps the entry alive (and visible: the HUD restarts the fade)
  log.add('coal', 1, 0, 1000);
  assert.equal(log.size, 2);
  log.prune(1000 + PICKUP_TTL_MS + 1); assert.equal(log.size, 0);
  assert.equal(log.add('gold', 0.2, 0, 9000).n, 0.2);   // an expired entry starts over
  assert.equal(pickupText({ n: 0.4, lost: 0 }, 'Luonnonkulta'), '+0,4 Luonnonkulta');
  assert.equal(pickupText({ n: 0.4, lost: 1 }, 'Luonnonkulta'), '+0,4 Luonnonkulta (reppu täynnä)');
  assert.equal(pickupText({ n: 0, lost: 1 }, 'Luonnonkulta'), 'Reppu täynnä: Luonnonkulta ei mahdu');
});

test('every mineral gained is reported, also with a full backpack', async (t) => {
  setClock(() => 0);
  for (const name of ['gold', 'silver', 'coal', 'garnet', 'malachite', 'schist']) {
    const s = newGame(1), mine = await createMine({ seed: 2 });
    const id = MAT_INDEX[name], x = 40, y = mine.surface[x] + 6;
    const fill = () => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const i = (y + dy) * mine.w + x + dx; mine.mat[i] = id; mine.den[i] = 255; } };
    const got = [], lost = [];
    const o1 = bus.on('pickup', (e) => got.push(e)), o2 = bus.on('pickupLost', (e) => lost.push(e));
    try {
    fill(); hitCell(mine, s, TOOLS.pickaxe, x, y, 0, 1);
    assert.ok(got.some((e) => e.mat === id && e.amount > 0), name + ' reported');
    s.backpack.items = { wood: 1000 }; got.length = 0; lost.length = 0;
    fill(); hitCell(mine, s, TOOLS.pickaxe, x, y, 0, 1);
    assert.equal(got.length, 0);
    assert.ok(lost.some((e) => e.mat === id && e.amount > 0), name + ' full backpack reported');
    } finally { o1(); o2(); }
  }
});

test('hover describes materials, structures and hardness', async () => {
  const s = newGame(1), mine = await createMine({ seed: 2 });
  const x = 40, y = mine.surface[x] + 6, i = y * mine.w + x;
  mine.mat[i] = MAT_INDEX.gold; mine.den[i] = 255; mine.build[i] = 0;
  const d = describeCell(s, mine, x + 0.5, y + 0.5);
  assert.equal(d.name, 'mat.gold'); assert.equal(d.rarity, 'Rare'); assert.ok(d.price > 0); assert.equal(d.hard, false);
  mine.mat[i] = MAT_INDEX.garnet; assert.equal(describeCell(s, mine, x + 0.5, y + 0.5).hard, false);
  s.player.sel = s.player.hotbar.indexOf('shovel');
  assert.equal(describeCell(s, mine, x + 0.5, y + 0.5).hard, true);            // shovel cannot dig a gem
  mine.build[i] = 1; assert.equal(describeCell(s, mine, x + 0.5, y + 0.5).name, 'build.ladder');
  mine.build[i] = 0; mine.mat[i] = 0; assert.equal(describeCell(s, mine, x + 0.5, y + 0.5), null);
  assert.equal(describeCell(s, mine, -3, 5), null);
  mine.mat[i] = MAT_INDEX.gold; assert.equal(describeCell(s, mine, x + 0.5, y + 0.5).unbreakable, false);
  mine.prot[i] = 1; assert.equal(describeCell(s, mine, x + 0.5, y + 0.5).unbreakable, true);   // protected ground reads as unbreakable
  const log = createPickupLog(); log.add('gold', 1, 0, 0); assert.ok(log.delete('gold')); assert.equal(log.size, 0);
});
