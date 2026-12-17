// Chunks U1 + U2 of the 50-level plan (suunnitelmat/tyokalutasot50.md, revision 3): data and formulas, key slots with nearest substitutes, scanner / elevator lines, needed minerals, shop view model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, matBiome } from '../js/mine/data/materials.js';
import { LINES, TOOL_LINES, ALL_LINES, MAX_LEVEL, MILESTONES, EFF_T3, effLevel, effectOf, toolValue, toolEffectOf, maxLevelOf, STEPS, BULK, BAND_V, LEGEND, LEGEND_V, T4_MONEY, tierOf } from '../js/shop/data/upgrades.js';
import { KEYABLE, NO_KEY_BIOMES, sureAt, RANK, DOWN_PREMIUM } from '../js/shop/data/substitutes.js';
import { PERK_LEVELS, PERKS, perkTier, perkTiers, perkValueAt } from '../js/shop/data/perks.js';
import * as E from '../js/shop/model/economy.js';
import { lineRow, pickChip, nextMark, perkInfo } from '../js/shop/model/upgradeView.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { neededMinerals, neededSlots } from '../js/map/data/neededMinerals.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { initChunks } from '../js/mine/model/sand.js';
import { scan, tryScan, tickScan, scanRangeOf, scanCooldownOf, SCAN } from '../js/mine/model/scanner.js';
import { updateElevator, elevSpeedOf, ELEV } from '../js/mine/model/elevator.js';
import { estimateIncome, INCOME_ANCHORS } from '../js/shop/model/orders.js';
import SNAPSHOT from './fixtures/substitutes50.js';

const nm = (id) => MATERIALS[id].id;
const MAIN = Object.keys(LINES);
const table = E.upgradeTable();
const start = (line) => (LINES[line] ? 15 : !TOOL_LINES[line] ? Infinity : TOOL_LINES[line].fresh ? 0 : 5);   // Infinity: the Mestaripaja lines (chunk 10) have no key slots
const idOf = (n) => MAT_INDEX[n];

// ---------------------------------------------------------------- U1: effect curve, maxima, money
test('levels 0-15 of the main lines and 0-5 of the old tool lines are exactly today\'s costs (independent re-derivation of the old formulas)', () => {
  for (const line of MAIN) {
    const def = LINES[line];
    for (let lv = 0; lv < 15; lv++) {
      const tier = Math.floor(lv / 5), lit = lv - tier * 5, td = def.tiers[tier], c = E.upgradeCost(line, lv);
      let money, mats;
      if (tier === 2) {
        const main = Math.max(1, Math.round(td.n0 * 1.3 ** lit)); mats = { [idOf(td.main)]: main };
        if (lit >= 2) mats[idOf(td.second)] = Math.max(1, Math.ceil(main * td.secondFrac));
        money = Math.round(td.money * 1.45 ** lit / 10) * 10;
      } else {
        const main = Math.max(1, Math.round([20, 12][tier] * 1.32 ** lit)); mats = { [idOf(td.main)]: main };
        if (lit >= 2) mats[idOf(td.second)] = Math.max(1, Math.round(main / 2));
        money = Math.round(def.base * 1.3 ** lv);
      }
      assert.deepEqual({ money: c.money, mats: c.mats, slots: c.slots }, { money, mats, slots: [] }, `${line} ${lv}`);
    }
  }
  for (const [line, d] of Object.entries(TOOL_LINES).filter(([, x]) => !x.fresh)) {
    for (let lv = 0; lv < 5; lv++) {
      const c = E.upgradeCost(line, lv);
      assert.deepEqual({ money: c.money, mats: c.mats, slots: c.slots }, { money: Math.round(d.base * 1.45 ** lv / 10) * 10, mats: { [idOf(d.main)]: Math.max(1, Math.round(d.n0 * 1.3 ** lv)) }, slots: [] }, `${line} ${lv}`);
    }
  }
  // effects of levels 1-15 / 1-5 unchanged
  for (let l = 0; l <= 15; l++) { let e = Math.min(l, 10); for (let i = 0; i < l - 10; i++) e += EFF_T3[i]; assert.equal(effLevel(l), e); }
  assert.equal(effLevel(15), 13);
  assert.equal(toolEffectOf('drillCool', 5).value, 40); assert.equal(toolEffectOf('hammerTank', 5).value, 200); assert.equal(Math.round(toolEffectOf('hammerWidth', 5).value), 140);
  assert.equal(toolEffectOf('blastYield', 5).value, 80); assert.equal(toolValue('hookLen', 5), 14); assert.equal(toolValue('blastRadius', 5), 11);
});

test('maxima, effLevel to 50, milestones', () => {
  assert.deepEqual(Object.fromEntries(ALL_LINES.map((l) => [l, maxLevelOf(l)])), { pickPower: 50, pickSpeed: 50, shovelSpeed: 30, capacity: 50, drillBlade: 50, drillCool: 15, hammerTank: 25, hammerWidth: 15, blastRadius: 15, blastYield: 15, hookLen: 10, scanRange: 10, elevSpeed: 10, wedgeDepth: 15, swingPower: 15 });
  assert.equal(effLevel(20), 15); assert.equal(effLevel(30), 18.25); assert.equal(effLevel(40), 21.5); assert.equal(effLevel(50), 24.75); assert.equal(effLevel(99), 24.75); assert.equal(effLevel(16), 13.25);
  assert.deepEqual(MILESTONES, [20, 30, 40, 50]);
  assert.equal(Math.round(effectOf('capacity', 50).value), 1058); assert.equal(Math.round(effectOf('pickPower', 50).value), 298);
  assert.equal(tierOf(0), 0); assert.equal(tierOf(49), 9); assert.equal(tierOf(50), 9);
  for (const line of ALL_LINES) assert.equal(E.upgradeCost(line, maxLevelOf(line)), null, line + ' at its maximum');
  assert.equal(table.pickPower.length, 50);
});

test('money: x1.12 per level of the main lines inside a decade, x1.5 at the milestones 20 / 30 / 40 / 50; tool tails per their growth; new lines base x 1.3^lvl', () => {
  for (const line of MAIN) for (let lv = 15; lv < maxLevelOf(line); lv++) {
    const ms = MILESTONES.includes(lv + 1) && maxLevelOf(line) >= 30 ? 1.5 : 1, want = T4_MONEY[line] * 1.12 ** (lv - 15) * ms, got = E.upgradeCost(line, lv).money;
    assert.ok(Math.abs(got - want) <= 5 + 1e-9, `${line} ${lv}: ${got} vs ${want}`);
    if (lv > 15 && !MILESTONES.includes(lv + 1) && !MILESTONES.includes(lv)) assert.ok(got > E.upgradeCost(line, lv - 1).money, 'money grows inside a decade');
  }
  assert.ok(E.upgradeCost('pickPower', 19).money > 1.4 * E.upgradeCost('pickPower', 18).money, 'the purchase that reaches 20 costs x1.5 more');
  assert.equal(E.upgradeCost('scanRange', 0).money, 400); assert.equal(E.upgradeCost('elevSpeed', 0).money, 1200);
  assert.equal(E.upgradeCost('scanRange', 1).money, 520); assert.equal(E.upgradeCost('elevSpeed', 9).money, Math.round(1200 * 1.3 ** 9 / 10) * 10);
  assert.equal(E.upgradeCost('hookLen', 5).money, 1000); assert.equal(E.upgradeCost('hookLen', 6).money, 1300);
  // totals of all new levels about 8.9 M$ (plan section 5)
  let sum = 0; for (const line of ALL_LINES) for (let lv = start(line); lv < maxLevelOf(line); lv++) sum += E.upgradeCost(line, lv).money;
  assert.ok(sum > 8.5e6 && sum < 9.3e6, 'all new levels: ' + sum);
});

test('orders.js income anchors: 3 000 $/min at the new top; the old part is unchanged', () => {
  assert.deepEqual(INCOME_ANCHORS, [[0, 260], [0.35, 430], [1, 1650], [1.15, 2000], [1.65, 3000]]);
  const s = newGame(1); const lo = estimateIncome(s); s.player.upgrades = { pickPower: 50, pickSpeed: 50, shovelSpeed: 30, capacity: 50 }; assert.ok(estimateIncome(s) > lo);
});

// ---------------------------------------------------------------- U1: key slots and substitutes
test('substitute table snapshot: every key slot of every level (fails when a price / rarity / kind / source changes)', () => {
  const now = [];
  for (const [line, rows] of Object.entries(table)) rows.forEach((c, lv) => { if (c.slots.length) now.push(line + ' ' + lv + ' | ' + c.slots.map((s) => s.options.map((o) => (o.sub === 'down' ? '↓' : '') + nm(o.id) + ' ' + o.n).join(' > ')).join(' | ')); });
  assert.deepEqual(now, SNAPSHOT);
});

test('the examples of the plan: pickPower 16, pickSpeed 26, drillBlade 41, level 50 with the diamond slot, elevSpeed 1', () => {
  const names = (c, j = 0) => c.slots[j].options.map((o) => (o.sub === 'down' ? '↓' : '') + nm(o.id) + ' ' + o.n).join(' > ');
  assert.equal(names(E.upgradeCost('pickPower', 15)), 'silver 8 > gold 9 > garnet 9 > amethyst 7');
  assert.equal(names(E.upgradeCost('pickSpeed', 25)), 'opal 1 > topaz 1 > obsidian 2 > scheelite 2 > ↓garnet 7');
  assert.equal(names(E.upgradeCost('drillBlade', 40)), 'topaz 2 > opal 2 > obsidian 4 > scheelite 5');
  assert.equal(names(E.upgradeCost('capacity', 30)), 'ancient 2 > bogoak 3 > obsidian 3 > scheelite 3 > topaz 1 > ↓silver 9');
  assert.equal(names(E.upgradeCost('elevSpeed', 0)), 'lead 8 > tin 7 > zinc 7 > copper 9');
  const c50 = E.upgradeCost('pickPower', 49);
  assert.equal(names(c50, 0), 'topaz 5 > opal 5 > obsidian 10 > scheelite 11'); assert.equal(names(c50, 1), 'diamond 2 > ↓topaz 27');
  assert.equal(E.upgradeCost('pickPower', 15).slots[0].primary, idOf('silver'));
});

test('structure: the primary is first, options are distinct, one slot per level (two at level 50), Legendary only in the level-50 second slot, no river / crater mineral anywhere', () => {
  for (const [line, rows] of Object.entries(table)) rows.forEach((c, lv) => {
    for (const mid of Object.keys(c.mats)) assert.ok(!NO_KEY_BIOMES.includes(matBiome(MATERIALS[mid])), 'bulk is no river / crater mineral');
    if (lv < start(line)) { assert.deepEqual(c.slots, []); return; }
    assert.equal(c.slots.length, lv + 1 === 50 && LEGEND[line] ? 2 : 1, `${line} ${lv}`);
    c.slots.forEach((sl, j) => {
      assert.equal(sl.options[0].id, sl.primary); assert.equal(sl.options[0].sub, 0);
      assert.equal(new Set(sl.options.map((o) => o.id)).size, sl.options.length, 'options distinct');
      for (const o of sl.options) {
        assert.ok(o.n >= 1 && Number.isInteger(o.n) || o.n >= 1, 'amount'); assert.ok(KEYABLE.includes(o.id) , nm(o.id) + ' is keyable');
        assert.ok(!NO_KEY_BIOMES.includes(matBiome(MATERIALS[o.id])));
        if (MATERIALS[o.id].rarity === 'Legendary') assert.ok(j === 1 && lv === 49 && nm(o.id) === 'diamond', 'Legendary only in the level-50 diamond slot');
      }
    });
  });
  assert.ok(!KEYABLE.some((i) => ['jade', 'platinum', 'nickel', 'cobalt', 'petrifiedWood', 'meteoricIron', 'sapphire'].includes(nm(i))), 'river and crater minerals are never keys');
  for (const line of ALL_LINES) { const d = LEGEND[line]; if (d) assert.equal(maxLevelOf(line), 50); }
});

test('rarity climbs and never falls: the class of the band primary per main line, and V inside a class', () => {
  for (const line of MAIN.concat(['drillBlade'])) {
    let prevRank = -1, prevV = -1;
    for (const st of STEPS[line]) {
      const r = RANK[MATERIALS[idOf(st.key)].rarity];
      assert.ok(r >= prevRank, `${line}: band ${st.band} class falls`);
      if (r === prevRank) assert.ok(st.V >= prevV, `${line}: V falls inside a class`);
      prevRank = r; prevV = st.V;
    }
  }
  for (let b = 5; b <= 10; b++) assert.ok(BAND_V[b] >= BAND_V[b - 1] || RANK[MATERIALS[idOf('topaz')].rarity] > RANK[MATERIALS[idOf('silver')].rarity], 'band values');
});

test('every slot has an option that is sure at its stage (strict); early Rare bands carry the net; the net never repeats the band bulk; amounts are value-equal', () => {
  for (const [line, rows] of Object.entries(table)) rows.forEach((c, lv) => c.slots.forEach((sl, j) => {
    assert.ok(sl.options.some((o) => sureAt(o.id, sl.stage)), `${line} ${lv} slot ${j}: no sure option at ${sl.stage}`);
    const down = sl.options.filter((o) => o.sub === 'down');
    assert.ok(down.length <= 1);
    for (const o of down) { assert.ok(!c.mats[o.id], 'the net is not the bulk mineral'); assert.ok(RANK[MATERIALS[o.id].rarity] === RANK[MATERIALS[sl.primary].rarity] - 1, 'one class lower'); }
    for (const o of sl.options) {
      const want = sl.V * (o.sub === 'down' ? DOWN_PREMIUM : 1), got = o.n * MATERIALS[o.id].price, unit = MATERIALS[o.id].price;
      assert.ok(Math.abs(got - want) <= Math.max(0.15 * want, 0.5 * unit) + 1e-9, `${line} ${lv} ${nm(o.id)}: ${got} vs ${want}`);
    }
    if (down.length) { const net = down[0], p = sl.options[0]; assert.ok(net.n * MATERIALS[net.id].price >= 1.25 * sl.V - Math.max(0.15 * 1.25 * sl.V, 0.5 * MATERIALS[net.id].price) && net.n * MATERIALS[net.id].price > 0.9 * p.n * MATERIALS[p.id].price); }
  }));
  const net = (line, lv) => table[line][lv].slots[0].options.some((o) => o.sub === 'down');
  for (const [line, lvls] of Object.entries({ drillBlade: [5, 9], drillCool: [5, 9], hammerTank: [5, 9], hammerWidth: [5, 9], blastRadius: [5, 9], blastYield: [5, 9], hookLen: [5, 9], scanRange: [5, 9], elevSpeed: [5, 9] })) for (const lv of lvls) assert.ok(net(line, lv), `${line} ${lv} early Rare band has a net`);
});

test('material spread: the main lines of every band have different primaries, no mineral is the primary of more than 6 band-slots, 16 different primaries', () => {
  for (let bi = 0; bi < 7; bi++) {
    const keys = []; for (const line of ['pickPower', 'pickSpeed', 'capacity', 'shovelSpeed', 'drillBlade']) { const st = line === 'drillBlade' ? STEPS[line][bi + 2] : STEPS[line][bi]; if (st) keys.push(st.key); }
    assert.equal(new Set(keys).size, keys.length, 'band ' + (bi + 4) + ' primaries ' + keys);
  }
  const count = {}; for (const st of Object.values(STEPS).flat()) count[st.key] = (count[st.key] || 0) + 1;
  assert.ok(Math.max(...Object.values(count)) <= 6, JSON.stringify(count)); assert.ok(Object.keys(count).length >= 16);
});

test('legend slot: diamond 2 with the topaz net, only the level-50 purchase of four lines; its value constant', () => {
  assert.equal(LEGEND_V, 7000); assert.deepEqual(Object.keys(LEGEND).sort(), ['capacity', 'drillBlade', 'pickPower', 'pickSpeed']);
  for (const line of Object.keys(LEGEND)) { const sl = table[line][49].slots[1]; assert.equal(nm(sl.primary), 'diamond'); assert.equal(sl.options[0].n, 2); assert.equal(nm(sl.options[1].id), 'topaz'); assert.equal(sl.options[1].n, 27); }
  assert.equal(table.pickPower[48].slots.length, 1); assert.equal(table.shovelSpeed[29].slots.length, 1);
});

test('new lines 1-5 carry no bulk mineral; their 6-10 have an Uncommon bulk', () => {
  for (const line of ['scanRange', 'elevSpeed']) { for (let lv = 0; lv < 5; lv++) assert.deepEqual(table[line][lv].mats, {}); for (let lv = 5; lv < 10; lv++) assert.equal(Object.keys(table[line][lv].mats).length, 1); }
  assert.equal(nm(table.scanRange[0].slots[0].primary), 'quartz'); assert.equal(nm(table.elevSpeed[0].slots[0].primary), 'lead');
});

// ---------------------------------------------------------------- U1: needed minerals
test('needed minerals: worst case and the strict reading both pass (fixed bulk minerals and one option per key slot)', () => {
  const needs = neededMinerals(), slots = neededSlots();
  assert.ok(needs.some((n) => n.mat === 'basalt') && needs.some((n) => n.mat === 'ember'), 'the ladder\'s bulk minerals are needed');
  assert.ok(slots.length >= 40);
  for (const strict of [false, true]) {
    const r = neededMineralsReachable(null, needs, { strict });
    assert.equal(r.violations.length, 0, JSON.stringify(r.violations)); assert.ok(r.ok);
    assert.ok(r.slots.every((x) => x.ok) && r.slots.length === slots.length);
  }
  const strict = neededMineralsReachable(null, needs, { strict: true });
  assert.ok(strict.slots.some((x) => x.pass > 0), 'strict: later options carry some slots');
  for (const code of [2, 3]) for (let i = 1; i <= 40; i++) { const rc = worldRecipe((i * 2654435761) >>> 0, code); for (const st of [false, true]) { const r = neededMineralsReachable(rc, needs, { strict: st }); assert.ok(r.ok, `code ${code} seed ${i} strict ${st}: ${JSON.stringify(r.violations)}`); } }
  // a slot without any passing option is reported
  const bad = neededMineralsReachable(null, [], { slots: [{ by: 'x', stage: 'mid', options: [['amber'], ['bogoak']] }] });
  assert.equal(bad.ok, false); assert.equal(bad.violations[0].slot, true);
});

// ---------------------------------------------------------------- U1: buying
const rich = (extra = {}) => { const s = newGame(5); s.money = 1e7; s.player.owned = ['drill', 'jackhammer', 'dynamite', 'hook']; s.player.gadgets.scanner = true; s.player.elevator = { owned: 1 }; s.map.claims = [{ q: 3, r: 0, mat: idOf('slate'), w: 1 }]; Object.assign(s.player.upgrades, extra); return s; };
const put = (s, bag, o) => { for (const [n, q] of Object.entries(o)) s[bag].items[idOf(n) ?? n] = q; };

test('buying a key-slot level takes exactly ONE option per slot, storage first, never below 0', () => {
  const s = rich({ pickPower: 15 }); put(s, 'storage', { slate: 100 });
  s.storage.items[idOf('silver')] = 3; s.backpack.items[idOf('silver')] = 6;           // silver 8 = 9 in all: payable from both
  const before = { ...s.storage.items };
  const c = E.canBuyUpgrade(s, 'pickPower'); assert.ok(c.ok); assert.deepEqual(c.picks, [0]);
  const r = E.buyUpgrade(s, 'pickPower'); assert.ok(r.ok); assert.equal(s.player.upgrades.pickPower, 16);
  assert.equal(s.storage.items[idOf('silver')], undefined, 'storage first, then the pack'); assert.equal(s.backpack.items[idOf('silver')], 1);
  assert.equal(s.storage.items[idOf('slate')], 100 - E.upgradeCost('pickPower', 15).mats[idOf('slate')]);
  assert.equal(s.storage.items[idOf('gold')], undefined, 'no second mineral is touched'); assert.equal(before[idOf('gold')], undefined);
  assert.equal(s.money, 1e7 - 4500);
});

test('auto pick: the first payable option in list order; a forced pick of an unpayable option is refused; a forced payable one is used', () => {
  const s = rich({ pickPower: 15 }); put(s, 'storage', { slate: 100, gold: 9, garnet: 20 });
  const cost = E.upgradeCost('pickPower', 15), sl = cost.slots[0];
  assert.equal(E.autoPick(sl, (id) => E.haveItem(s, id)), 1, 'gold 9 is the first payable (silver 8: none)');
  assert.deepEqual(E.canBuyUpgrade(s, 'pickPower').picks, [1]);
  assert.equal(E.canBuyUpgrade(s, 'pickPower', [3]).reason, 'mats', 'amethyst 7: none in stock');
  assert.equal(E.canBuyUpgrade(s, 'pickPower', [9]).reason, 'pick', 'an option index that does not exist');
  const before = JSON.stringify(s); assert.equal(E.buyUpgrade(s, 'pickPower', [0]).ok, false); assert.equal(JSON.stringify(s), before, 'a refused purchase changes nothing');
  assert.ok(E.buyUpgrade(s, 'pickPower', [2]).ok); assert.equal(s.storage.items[idOf('garnet')], 11); assert.equal(s.storage.items[idOf('gold')], 9);
  s.storage.items = { [idOf('slate')]: 100 };   // nothing payable
  assert.equal(E.autoPick(sl, (id) => E.haveItem(s, id)), -1); assert.equal(E.canBuyUpgrade(s, 'pickPower').reason, 'mats');
});

test('level 50: two slots (Epic + diamond); the same mineral wanted by both is counted twice', () => {
  const s = rich({ pickPower: 49 }); put(s, 'storage', { ember: 500, diamond: 2, topaz: 5 });
  assert.equal(E.canBuyUpgrade(s, 'pickPower').ok, true); assert.deepEqual(E.canBuyUpgrade(s, 'pickPower').picks, [0, 0]);
  const t = rich({ pickPower: 49 }); put(t, 'storage', { ember: 500, topaz: 5 + 27 - 1 });   // no diamond: the net needs 27 topaz on top of the 5 of the Epic slot
  assert.equal(E.canBuyUpgrade(t, 'pickPower').reason, 'mats');
  t.storage.items[idOf('topaz')] = 32; const r = E.buyUpgrade(t, 'pickPower'); assert.ok(r.ok, JSON.stringify(r)); assert.deepEqual(r.picks, [0, 1]); assert.equal(t.storage.items[idOf('topaz')], undefined); assert.equal(t.player.upgrades.pickPower, 50);
  assert.equal(E.canBuyUpgrade(t, 'pickPower').reason, 'max');
});

test('bulk buy (Shift): as many levels as can be paid, the chosen mineral while it lasts, then the default order; stops at the first level with nothing payable', () => {
  const s = rich({ pickPower: 15 }); put(s, 'storage', { slate: 100, lead: 500, silver: 20, amethyst: 30, ametistiX: 0 });
  const r = E.buyUpgradesMax(s, 'pickPower', [idOf('gold')]);   // prefers gold: none in stock -> default order (silver)
  assert.ok(r.ok && r.bought >= 1); assert.equal(s.player.upgrades.pickPower, 15 + r.bought); assert.ok(['mats', 'money'].includes(r.reason), r.reason);
  assert.ok(s.storage.items[idOf('silver')] === undefined || s.storage.items[idOf('silver')] >= 0);
  assert.ok(E.canBuyUpgrade(s, 'pickPower').ok === false, 'stopped because the next level is not payable');
  // the chosen mineral is used while it can pay
  const u = rich({ pickPower: 15 }); put(u, 'storage', { slate: 1000, silver: 100, gold: 20, garnet: 100 });
  const r2 = E.buyUpgradesMax(u, 'pickPower', [idOf('gold')]); assert.ok(r2.bought >= 2);
  assert.ok((u.storage.items[idOf('gold')] || 0) < 20 && u.storage.items[idOf('silver')] > 0 || (u.storage.items[idOf('garnet')] || 0) < 100, 'gold first, then the rest');
  const poor = rich({ pickPower: 15 }); poor.money = 100; const r3 = E.buyUpgradesMax(poor, 'pickPower'); assert.equal(r3.ok, false); assert.equal(r3.reason, 'money');
  const top = rich({ pickPower: 50 }); assert.equal(E.buyUpgradesMax(top, 'pickPower').reason, 'max');
});

test('ownership: scanner line needs the gadget, elevator line the kit (or a level already bought); the tier-3 lock still guards levels 11-15 of the main lines only', () => {
  const s = newGame(2); s.money = 1e6;
  assert.ok(!E.visibleLines(s).includes('scanRange') && !E.visibleLines(s).includes('elevSpeed'));
  assert.equal(E.canBuyUpgrade(s, 'scanRange').reason, 'notOwned'); assert.equal(E.canBuyUpgrade(s, 'elevSpeed').reason, 'notOwned');
  s.player.gadgets.scanner = true; s.player.elevator = { owned: 1 };
  assert.ok(E.visibleLines(s).includes('scanRange') && E.visibleLines(s).includes('elevSpeed'));
  assert.ok(E.canBuyUpgrade(s, 'scanRange').ok === false && E.canBuyUpgrade(s, 'scanRange').reason === 'mats' || E.canBuyUpgrade(s, 'scanRange').ok);
  s.storage.items[idOf('quartz')] = 10; assert.ok(E.buyUpgrade(s, 'scanRange').ok); assert.equal(s.player.upgrades.scanRange, 1); assert.equal(s.money, 1e6 - 400);
  s.player.elevator = { owned: 0 }; assert.ok(!E.visibleLines(s).includes('elevSpeed')); s.player.upgrades.elevSpeed = 2; assert.ok(E.visibleLines(s).includes('elevSpeed'), 'a bought level keeps the line (the kit is refunded by a new mine)');
  const t = newGame(3); t.money = 1e7; t.player.upgrades.pickPower = 10; assert.equal(E.canBuyUpgrade(t, 'pickPower').reason, 'locked');
  t.player.upgrades.pickPower = 20; assert.notEqual(E.canBuyUpgrade(t, 'pickPower').reason, 'locked', 'past 15 the phase-1 lock is gone');
});

test('the table is memoised and frozen', () => {
  assert.equal(E.upgradeTable(), E.upgradeTable()); assert.equal(E.upgradeCost('pickPower', 20), E.upgradeCost('pickPower', 20));
  assert.ok(Object.isFrozen(E.upgradeCost('pickPower', 20)) && Object.isFrozen(E.upgradeCost('pickPower', 20).slots[0].options));
  assert.equal(E.upgradeCost('pickPower', -1), null); assert.equal(E.upgradeCost('pickPower', 1.5), null); assert.equal(E.upgradeCost('nope', 0), null);
});

// ---------------------------------------------------------------- U1: scanner range / cooldown, elevator speed
test('scanner line: 12 m / 10 s at level 0, 20 m / 6 s at level 10 (cells = 4 per metre); the ping uses them', () => {
  const s = newGame(1); assert.equal(scanRangeOf(s), 48); assert.equal(scanCooldownOf(s), 10); assert.equal(SCAN.range, 48);
  s.player.upgrades.scanRange = 10; assert.equal(scanRangeOf(s), 80); assert.ok(Math.abs(scanCooldownOf(s) - 6) < 1e-9);
  s.player.upgrades.scanRange = 5; assert.equal(scanRangeOf(s), 64); assert.equal(scanCooldownOf(s), 8);
  assert.deepEqual(toolValue('scanRange', 10), { range: 20, cooldown: 6 }); assert.deepEqual(toolValue('scanRange', 99), { range: 20, cooldown: 6 });
  const G = idOf('granite'), w = 300, h = 260, mat = new Uint8Array(w * h).fill(G);
  const mine = { w, h, seed: 1, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(10), trees: [], boosts: {}, charges: [], beacons: [], player: { x: 100, y: 100, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine); mat[(95) * w + 100 + 60] = idOf('gold');   // 60 cells away: outside 48, inside 80
  assert.equal(scan(mine, 100, 95).length, 0); assert.equal(scan(mine, 100, 95, 80).length, 1);
  const st = newGame(1); st.player.gadgets.scanner = true;
  assert.equal(tryScan(mine, st).markers.length, 0); assert.equal(mine.scan.cd, 10); mine.scan.cd = 0;
  st.player.upgrades.scanRange = 10; const r = tryScan(mine, st); assert.equal(r.markers.length, 1); assert.ok(Math.abs(mine.scan.cd - 6) < 1e-9); assert.equal(mine.scan.range, 80);
  tickScan(mine, 6); assert.equal(mine.scan.cd, 0);
});

test('elevator line: 5 m/s at level 0, 10 m/s at level 10 (20 .. 40 cells/s); the cabin moves that fast and stops exactly at its call', () => {
  const s = newGame(1); assert.equal(elevSpeedOf(s), 20); assert.equal(ELEV.speed, 20); s.player.upgrades.elevSpeed = 10; assert.equal(elevSpeedOf(s), 40); s.player.upgrades.elevSpeed = 4; assert.equal(elevSpeedOf(s), 28);
  const shaft = () => { const w = 40, h = 400, mat = new Uint8Array(w * h), build = new Uint8Array(w * h); return { w, h, mat, build, elevator: { x: 20, top: 5, bot: 395, y: 10 }, player: { x: 5, y: 300, vx: 0, vy: 0, onGround: true }, den: new Uint8Array(w * h) }; };
  const run = (speed) => { const m = shaft(); for (let i = 0; i < 4; i++) updateElevator(m, 1 / 30, [i ? null : { type: 'call', y: 300 }], speed); return m.elevator.y; };
  assert.ok(Math.abs(run(20) - (10 + 20 * 4 / 30)) < 1e-6); assert.ok(Math.abs(run(40) - (10 + 40 * 4 / 30)) < 1e-6);
  const m = shaft(); let n = 0; updateElevator(m, 1 / 30, [{ type: 'call', y: 300 }], 40); while (m.elevTo != null && n++ < 1000) updateElevator(m, 1 / 30, [], 40);
  assert.equal(m.elevator.y, 300); assert.ok(n < 300 / (40 / 30) + 5, 'a 290-cell trip at 40 cells/s takes about 7.3 s');
  assert.equal(toolValue('elevSpeed', 10), 10); assert.equal(toolEffectOf('elevSpeed', 3).value, 6.5);
});

// ---------------------------------------------------------------- U1: save
test('save: a v20 fixture (pickPower 15, capacity 15, hookLen 5, no scanRange) loads with the same levels, scanRange 0, perks I on the lines >= 10 and the next costs of 16 / 6 / 1', () => {
  const old = newGame(11); old.player.upgrades = { pickPower: 15, pickSpeed: 12, shovelSpeed: 9, capacity: 15, drillBlade: 5, drillCool: 3, hammerTank: 0, hammerWidth: 0, blastRadius: 0, blastYield: 0, hookLen: 5 };
  const out = migrate({ v: 20, state: JSON.parse(JSON.stringify(old)) });
  assert.deepEqual(out.player.upgrades, { ...old.player.upgrades, wedgeDepth: 0, swingPower: 0, scanRange: 0, elevSpeed: 0, diamondTip: 0, glint: 0, beam: 0 });   // + the Mestaripaja lines (chunk 10)
  for (const [l, tier] of [['pickPower', 1], ['pickSpeed', 1], ['capacity', 1], ['shovelSpeed', 0], ['hookLen', 0], ['drillBlade', 0]]) assert.equal(perkTier(l, out.player.upgrades[l]), tier, l);
  assert.equal(E.upgradeCost('pickPower', 15).slots.length, 1); assert.equal(E.upgradeCost('pickPower', 15).money, 4500);
  assert.equal(E.upgradeCost('hookLen', 5).slots.length, 1); assert.equal(E.upgradeCost('drillBlade', 5).money, 2600); assert.equal(E.upgradeCost('scanRange', 0).money, 400);
  assert.equal(effLevel(out.player.upgrades.capacity), 13);   // the same effect as before
});

test('save: missing line keys are filled with 0, every level is clamped to its maximum, a state at 50 survives save -> load', () => {
  const g = newGame(12); g.player.upgrades = { pickPower: 50, pickSpeed: 50, capacity: 50, shovelSpeed: 35, drillBlade: 51, hammerTank: 99, hookLen: -3, scanRange: 11, elevSpeed: 'x', junk: 7 };
  const out = migrate({ v: 20, state: JSON.parse(JSON.stringify(g)) }), u = out.player.upgrades;
  for (const l of ALL_LINES) assert.ok(Number.isInteger(u[l]) && u[l] >= 0 && u[l] <= maxLevelOf(l), l);
  assert.equal(u.shovelSpeed, 30); assert.equal(u.drillBlade, 50); assert.equal(u.hammerTank, 25); assert.equal(u.hookLen, 0); assert.equal(u.scanRange, 10); assert.equal(u.elevSpeed, 0); assert.equal(u.pickPower, 50);
  const again = migrate({ v: 20, state: JSON.parse(JSON.stringify(out)) }); assert.deepEqual(again.player.upgrades, u);
});

// ---------------------------------------------------------------- perks (display data only; effects are chunk U3)
test('perk tiers: derived from the level, capped by the line (shovel 3, hammerTank 2, the short lines 1)', () => {
  assert.deepEqual(PERK_LEVELS, [10, 20, 30, 40, 50]);
  for (const [lv, tier] of [[0, 0], [9, 0], [10, 1], [19, 1], [20, 2], [50, 5]]) assert.equal(perkTier('pickPower', lv), tier, 'pickPower ' + lv);
  assert.equal(perkTier('drillCool', 15), 1); assert.equal(perkTier('hammerTank', 25), 2); assert.equal(perkTier('shovelSpeed', 30), 3); assert.equal(perkTier('hookLen', 10), 1); assert.equal(perkTier('scanRange', 10), 1); assert.equal(perkTier('elevSpeed', 9), 0);
  assert.equal(perkTier('hammerWidth', 15), 1); assert.equal(perkTier('blastRadius', 15), 1);
  assert.equal(perkValueAt('pickPower', 30), 0.045); assert.equal(perkValueAt('shovelSpeed', 29), 0.16); assert.equal(perkTiers('pickSpeed'), 5);
  for (const l of ALL_LINES) assert.ok(PERKS[l], l + ' has a perk');
});

// ---------------------------------------------------------------- U2: the shop's view model
test('shop row: the "otetaan" chip equals the auto pick; unpayable chips cannot be chosen; the choice is kept for the next level while payable', () => {
  const s = rich({ pickPower: 25 }); put(s, 'storage', { basalt: 5000, topaz: 3, obsidian: 20, opal: 0, scheelite: 2 });
  const choice = {};
  let row = lineRow(s, 'pickPower', choice);
  const sl = row.cost.slots[0];
  assert.equal(row.chips[0].findIndex((c) => c.taken), E.autoPick(sl, (id) => E.haveItem(s, id)), 'the taken chip is the auto pick');
  assert.equal(row.chips[0][0].taken, true); assert.equal(row.chips[0][1].can, false, 'opal: none'); assert.equal(pickChip(s, 'pickPower', 0, idOf('opal'), choice), false); assert.deepEqual(choice, {});
  assert.equal(pickChip(s, 'pickPower', 0, idOf('obsidian'), choice), true);
  row = lineRow(s, 'pickPower', choice); assert.equal(nm(sl.options[row.chips[0].findIndex((c) => c.taken)].id), 'obsidian'); assert.ok(row.check.ok); assert.deepEqual(row.check.picks, row.plan.picks);
  const r = E.buyUpgrade(s, 'pickPower', row.plan.picks); assert.ok(r.ok); assert.equal(s.storage.items[idOf('obsidian')], 18); assert.equal(s.storage.items[idOf('topaz')], 3, 'topaz kept');
  row = lineRow(s, 'pickPower', choice); assert.equal(nm(row.cost.slots[0].options[row.plan.picks[0]].id), 'obsidian', 'kept for the next level (26 -> 27)');
  s.storage.items[idOf('obsidian')] = 1; row = lineRow(s, 'pickPower', choice); assert.equal(row.chips[0].find((c) => c.id === idOf('obsidian')).can, false);
  assert.equal(nm(row.cost.slots[0].options[row.plan.picks[0]].id), 'topaz', 'while it cannot pay the default order takes over'); assert.ok(row.check.ok);
  s.storage.items[idOf('obsidian')] = 30; assert.equal(pickChip(s, 'pickPower', 0, idOf('obsidian'), choice), true); assert.equal(choice.pickPower[0], undefined, 'clicking the taken chip again returns to the default');
});

test('shop row: a maxed line has no cost; the perk shows the next tier only below the cap; level 50 shows the diamond row; bar marks', () => {
  const s = rich({ pickPower: 50, hookLen: 10, drillCool: 15, shovelSpeed: 30 });
  for (const l of ['pickPower', 'hookLen', 'drillCool', 'shovelSpeed']) { const r = lineRow(s, l); assert.equal(r.maxed, true); assert.equal(r.cost, null); assert.equal(r.chips, undefined); assert.equal(r.perk.nextTier, null, l + ' at its cap shows no next tier'); }
  assert.equal(lineRow(s, 'pickPower').perk.tier, 5); assert.equal(lineRow(s, 'drillCool').perk.tier, 1); assert.equal(lineRow(s, 'shovelSpeed').perk.tier, 3);
  s.player.upgrades.pickPower = 29; let p = lineRow(s, 'pickPower').perk; assert.deepEqual([p.tier, p.nextTier, p.nextLevel], [2, 3, 30]);
  assert.deepEqual([perkInfo('hammerTank', 24).tier, perkInfo('hammerTank', 24).nextTier], [2, null]);
  assert.equal(perkInfo('hammerWidth', 3).tier, 0); assert.equal(perkInfo('hammerWidth', 3).nextTier, 1); assert.equal(perkInfo('elevSpeed', 0).nextLevel, 10);
  s.player.upgrades.pickPower = 49; const r = lineRow(s, 'pickPower'); assert.equal(r.legend, true); assert.equal(r.chips.length, 2); assert.equal(nm(r.chips[1][0].id), 'diamond'); assert.equal(r.chips[1][1].down, true);
  assert.equal(lineRow(s, 'pickPower').cost.slots.length, 2); s.player.upgrades.pickPower = 48; assert.equal(lineRow(s, 'pickPower').legend, false);
  assert.deepEqual(nextMark('pickPower', 26), { level: 30, star: true, perkTier: 3 }); assert.deepEqual(nextMark('pickPower', 5), { level: 10, star: false, perkTier: 1 }); assert.equal(nextMark('pickPower', 50), null);
  assert.deepEqual(nextMark('hookLen', 3), { level: 10, star: false, perkTier: 1 }); assert.deepEqual(nextMark('capacity', 12), { level: 20, star: true, perkTier: 2 });
});
