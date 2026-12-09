// Chunk T1: hold tools (drill, jackhammer), tool shop, upgrade lines, save v9, hotbar wheel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, BOUNCE_LIMIT } from '../js/mine/data/tools.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { REST_DELAY, heatRise, toolRate, digUpdate, hitStrength, powerLevel, toolShape, energyTick, flushPickups, aimPreview, PICKUP_BATCH } from '../js/mine/model/dig.js';
import { blocked } from '../js/mine/model/physics.js';
import { updateMine } from '../js/mine/model/mine.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { TOOL_LINES, toolEffectOf } from '../js/shop/data/upgrades.js';
import { dropOnHotbar } from '../js/mine/ui/inventory.js';
import { nextSlot, wheelSteps, wheelFeed, WHEEL_STEP } from '../js/shared/input/wheel.js';
import { createInputCore } from '../js/shared/input/actions.js';
import { bus } from '../js/shared/bus.js';
import { createParticles } from '../js/mine/fx/particles.js';
import { tuning, TUNING_RANGES } from '../js/shared/dev/tuning.js';
import { MAX_LEVEL, effLevel } from '../js/shop/data/upgrades.js';

const STEP = 1 / 60;
/** A solid granite mine at 40 m with a room to the left (x < 60); the player stands at its right wall, chest height aimed at the wall. */
function slab(matName = 'granite') {
  const w = 400, h = 240, surf = 20, base = surf + 4 * 40 + 6;
  const mat = new Uint8Array(w * h).fill(MAT_INDEX[matName]), den = new Uint8Array(w * h).fill(255);
  for (let y = base - 14; y < base; y++) for (let x = 0; x < 60; x++) mat[y * w + x] = 0;
  const mine = { w, h, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(surf), trees: [], boosts: {},
    player: { x: 56, y: base, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine);
  return mine;
}
const solidCount = (m) => { let c = 0; for (let i = 0; i < m.mat.length; i++) if (m.mat[i]) c++; return c; };
const stateWith = (up = {}, owned = []) => { const s = newGame(1); Object.assign(s.player.upgrades, up); s.player.owned = owned; return s; };
/** Hold `id` against the wall for `sec` s, walking forward so the wall stays in reach (a miner would). Returns cleared cells. */
function bore(id, state, sec, mine = slab()) {
  const c0 = solidCount(mine);
  for (let n = 0; n < Math.round(sec / STEP); n++) {
    const p = mine.player, row = Math.floor(p.y - 5);
    if (!mine.mat[row * mine.w + Math.floor(p.x + 3)]) { for (let k = 1; k < 4 && !mine.mat[row * mine.w + Math.floor(p.x + 3)]; k++) p.x += 0.5; }
    digUpdate(mine, state, id, { x: p.x + 8, y: p.y - 5 }, true, STEP);
  }
  return solidCount(mine) === c0 ? 0 : c0 - solidCount(mine);
}

/** Like bore, but the button is pressed `hz` times a second for one frame each (tapping). */
function tapBore(id, state, sec, hz, mine = slab()) {
  const c0 = solidCount(mine);
  for (let n = 0; n < Math.round(sec / STEP); n++) {
    const p = mine.player, row = Math.floor(p.y - 5);
    for (let k = 1; k < 4 && !mine.mat[row * mine.w + Math.floor(p.x + 3)]; k++) p.x += 0.5;
    const use = Math.floor((n + 1) * hz * STEP) > Math.floor(n * hz * STEP);
    digUpdate(mine, state, id, { x: p.x + 8, y: p.y - 5 }, use, STEP);
  }
  return c0 - solidCount(mine);
}

test('pickPower boosts the pickaxe but never the drill or the jackhammer; the drill has its own line', () => {
  const g = MAT_INDEX.granite, D = TOOLS.drill, P = TOOLS.pickaxe, J = TOOLS.jackhammer;
  const s0 = stateWith(), sp = stateWith({ pickPower: 10 }), sb = stateWith({ drillBlade: 5 });
  assert.equal(powerLevel(sp, D), 0); assert.equal(powerLevel(sp, J), 0); assert.equal(powerLevel(sp, P), 10);
  assert.equal(hitStrength(D, g, 40, powerLevel(sp, D)), hitStrength(D, g, 40, powerLevel(s0, D)));
  assert.equal(hitStrength(J, g, 40, powerLevel(sp, J)), hitStrength(J, g, 40, 0));
  assert.ok(Math.abs(hitStrength(D, g, 40, powerLevel(sb, D)) / hitStrength(D, g, 40, 0) - 1.4) < 1e-9, 'Terä: +8 % per level');
  assert.ok(hitStrength(P, g, 40, powerLevel(sp, P)) > hitStrength(P, g, 40, 0));
  // the drill digs 40 m granite at s = 3.6 / hardness: well above the bounce limit
  assert.ok(hitStrength(D, g, 40, 0) >= 0.22);
});

test('6 s of continuous drilling jams the drill; it unjams after cooling (4 s), with a steam puff and the toast', () => {
  const s = stateWith({}, ['drill']), m = slab(), toasts = [], steam = [];
  const o1 = bus.on('toast', (e) => toasts.push(e.key)), o2 = bus.on('steam', () => steam.push(1));
  bore('drill', s, 5.5, m);
  assert.ok(!m.player.jam && m.player.heat > 0.85 && m.player.heat < 1, 'hot but running at 5.5 s: ' + m.player.heat);
  bore('drill', s, 1, m);
  assert.ok(m.player.jam, 'jammed');
  assert.ok(toasts.includes('mine.drillJam') && steam.length > 0);
  const c = solidCount(m); bore('drill', s, 0.2, m);
  assert.equal(solidCount(m), c, 'a jammed drill digs nothing');
  assert.ok(m.player.jam, 'and stays jammed');
  const secLeft = m.player.heat / 0.25;               // cooling is 1/4 of the heat per second: from 1.0 that is 4 s
  assert.ok(secLeft > 0 && secLeft <= 4, 'heat left ' + m.player.heat);
  for (let n = 0; n < Math.floor((secLeft - 0.1) * 60); n++) energyTick(m, s, 'drill', false, STEP);
  assert.ok(m.player.jam, 'still jammed before the heat is 0');
  for (let n = 0; n < 12; n++) energyTick(m, s, 'drill', false, STEP);
  assert.ok(!m.player.jam && m.player.heat === 0, 'unjammed at heat 0');
  o1(); o2();
});

test('Jäähdytys slows the heat; bounces add 0.15 heat; heat also cools with another tool selected', () => {
  const lo = stateWith({}, ['drill']), hi = stateWith({ drillCool: 5 }, ['drill']);
  const a = slab(), b = slab();
  bore('drill', lo, 3, a); bore('drill', hi, 3, b);
  assert.ok(b.player.heat < a.player.heat * 0.5 + 0.2 && b.player.heat < a.player.heat, 'cooler with the line: ' + a.player.heat + ' vs ' + b.player.heat);
  // a rock too hard for the drill: the hit bounces, charges the hit's heat and adds the 0.15 bounce heat, and emits a 'bounce'
  const s = stateWith({}, ['drill']), hard = slab('granite'); hard.surface.fill(-1500);      // ~430 m deep: hardness grows below 40 m, so even the softest rocks bounce
  let hardest = 0, hv = 0; MATERIALS.forEach((mt, i) => { if (mt.cls && mt.cls !== 'base' && mt.cls !== 'soil' && isFinite(mt.hardness) && mt.hardness > hv) { hv = mt.hardness; hardest = i; } });
  for (let i = 0; i < hard.mat.length; i++) if (hard.mat[i]) hard.mat[i] = hardest;
  assert.ok(hitStrength(TOOLS.drill, hardest, (hard.player.y - 5 + 1500) / 4, 0) < BOUNCE_LIMIT, 'the test rock is too hard: ' + MATERIALS[hardest].id);
  const bounces = []; const off = bus.on('bounce', (e) => bounces.push(e));
  digUpdate(hard, s, 'drill', { x: hard.player.x + 8, y: hard.player.y - 5 }, true, STEP);
  off();
  assert.equal(bounces.length, 1);
  const expect = heatRise(TOOLS.drill, s) * toolRate(TOOLS.drill, s) + TOOLS.drill.heat.bounce;
  assert.ok(Math.abs(hard.player.heat - expect) < 1e-9, `bounce heat ${hard.player.heat} vs ${expect}`);
  for (let n = 0; n < 60; n++) energyTick(a, lo, 'pickaxe', false, STEP);
  assert.ok(a.player.heat < 0.3, 'cooled by about 1/4 in a second');
});

test('air drains in 5 s of use (6 s with +20 %), refills in 3 s at rest, and an empty tank only sputters at 1 hit per 0.4 s', () => {
  const s = stateWith({}, ['jackhammer']), m = slab();
  bore('jackhammer', s, 2.5, m);
  assert.ok(Math.abs(m.player.air - 0.5) < 0.03, 'half the tank after 2.5 s: ' + m.player.air);
  const tank = stateWith({ hammerTank: 5 }, ['jackhammer']), m2 = slab();
  bore('jackhammer', tank, 2.5, m2);
  assert.ok(m2.player.air > 0.6, 'bigger tank drains slower: ' + m2.player.air);
  bore('jackhammer', s, 3, m);
  assert.ok(m.player.air < 0.05, 'empty (it refills at 40 % while sputtering): ' + m.player.air);
  // sputter rate: count hits in 4 s with an empty tank (digCd set to 0.4 each hit)
  let hits = 0; const off = bus.on('dig', () => hits++);
  m.player.air = 0; m.digCd = 0;
  for (let n = 0; n < 240; n++) { const p = m.player, row = Math.floor(p.y - 5); while (!m.mat[row * m.w + Math.floor(p.x + 3)]) p.x += 0.5; digUpdate(m, s, 'jackhammer', { x: p.x + 8, y: p.y - 5 }, true, STEP); m.player.air = 0; }
  off();
  assert.ok(hits >= 9 && hits <= 11, 'about 10 sputter hits in 4 s: ' + hits);
  for (let n = 0; n < 200; n++) energyTick(m, s, 'jackhammer', false, STEP);
  assert.ok(m.player.air > 0.99, 'refilled in 3 s (after the 0.3 s rest delay)');
  const wide = stateWith({ hammerWidth: 5 }, ['jackhammer']);
  assert.ok(Math.abs(toolShape(TOOLS.jackhammer, wide).ry - 6 * 1.4) < 1e-9 && toolShape(TOOLS.jackhammer, s).ry === 6 && toolShape(TOOLS.drill, s).ry === 4.5);
});

test('drill throughput on granite at 40 m: sustained (with its jam cycles) 1.9x to 2.1x a pickaxe at level 10; the jackhammer sustains ~1.5x the drill', () => {
  const pick = stateWith({ pickPower: 10, pickSpeed: 10 }), drill = stateWith({}, ['drill']), jack = stateWith({}, ['jackhammer']);
  const rp = bore('pickaxe', pick, 60) / 60, rd = bore('drill', drill, 60) / 60, rj = bore('jackhammer', stateWith({}, ['jackhammer']), 60) / 60;
  assert.ok(rd / rp >= 1.9 && rd / rp <= 2.1, `drill ${rd.toFixed(1)} c/s vs pickaxe ${rp.toFixed(1)} c/s = ${(rd / rp).toFixed(2)}x`);
  assert.ok(rj / rd >= 1.3 && rj / rd <= 1.7, `jackhammer sustained ${rj.toFixed(1)} c/s = ${(rj / rd).toFixed(2)}x the drill`);
  const pd = bore('drill', stateWith({}, ['drill']), 4) / 4, pj = bore('jackhammer', jack, 4) / 4;      // peak: before the drill heats up / the tank runs dry
  assert.ok(pj > pd * 1.2 && pd > rd, `peaks: drill ${pd.toFixed(1)} c/s, jackhammer ${pj.toFixed(1)} c/s`);
  console.log(`# throughput cells/s on granite 40 m: pickaxe(10) ${rp.toFixed(1)}; drill sustained ${rd.toFixed(1)} (${(rd / rp).toFixed(2)}x), peak ${pd.toFixed(1)}; jackhammer peak ${pj.toFixed(1)}`);
});

test('a drilled horizontal tunnel is walkable (9 cells tall bore fits the 8-cell player)', () => {
  const s = stateWith({}, ['drill']), m = slab(), p = m.player;
  bore('drill', s, 4, m);
  // somewhere inside the bore the player body box fits
  let fits = false;
  for (let x = 60; x < 75 && !fits; x++) if (!blocked(m, x + 0.5, p.y)) fits = true;
  assert.ok(fits, 'a standing player fits in the bored tunnel');
  const prev = aimPreview(m, s, 'drill', { x: p.x + 8, y: p.y - 5 });
  assert.ok(prev && prev.cells.length > 0);
});

test('hold tools batch their pickups: ~5 pickup events a second at most, with the same totals', () => {
  const s = stateWith({}, ['drill']), m = slab();
  s.backpack.items = {};
  const got = []; const off = bus.on('pickup', (e) => got.push(e));
  bore('drill', s, 2, m);
  digUpdate(m, s, 'drill', null, false, STEP);       // release: flushed
  off();
  assert.ok(got.length > 0 && got.length <= 2 / PICKUP_BATCH + 2, 'events: ' + got.length);
  const total = got.reduce((a, e) => a + e.amount, 0);
  const inPack = Object.values(s.backpack.items).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - inPack) < 0.02, `reported ${total} vs in backpack ${inPack}`);
  // a pickaxe swing is still reported at once
  const ps = stateWith(), pm = slab(); const ev = []; const o2 = bus.on('pickup', (e) => ev.push(e));
  let first = -1;
  for (let n = 0; n < 60 && first < 0; n++) { const p = pm.player; digUpdate(pm, ps, 'pickaxe', { x: p.x + 5, y: p.y - 5 }, true, STEP); if (ev.length) first = n; }
  o2(); assert.equal(first, 0);
});

test('same input script, same mine (determinism)', () => {
  const run = () => { const s = stateWith({ drillBlade: 2 }, ['drill']), m = slab(); bore('drill', s, 3, m); return [Array.from(m.mat).join(''), Array.from(m.den).join(''), m.player.heat.toFixed(6), JSON.stringify(s.backpack.items)].join('|'); };
  assert.equal(run(), run());
});

test('buyTool: takes the money, fills the first free hotbar slot, refuses a second purchase; the jackhammer waits for tier 3', () => {
  const s = newGame(1); s.money = 100000;
  assert.equal(E.canBuyTool(s, 'drill').ok, true);
  const r = E.buyTool(s, 'drill');
  assert.ok(r.ok && r.slot === 7 && s.player.hotbar[7] === 'drill' && s.money === 95000 && E.ownsTool(s, 'drill'));
  const again = E.buyTool(s, 'drill'); assert.deepEqual([again.ok, again.reason, s.money], [false, 'owned', 95000]);
  const j = E.buyTool(s, 'jackhammer'); assert.deepEqual([j.ok, j.reason, s.money], [false, 'locked', 95000]);
  s.map.claims = [{ mat: MAT_INDEX.gold, w: 1, q: 1, r: 1 }];
  assert.ok(E.tier3Unlocked(s), 'a claimed phase-1 mineral opens tier 3');
  const j2 = E.buyTool(s, 'jackhammer');
  assert.ok(j2.ok && s.player.owned.includes('jackhammer') && s.money === 95000 - E.TOOL_PRICES.jackhammer, 'the jackhammer can be bought after tier 3');
  const poor = newGame(2); poor.money = 100; assert.equal(E.buyTool(poor, 'drill').reason, 'money');
  assert.equal(E.buyTool(newGame(3), 'pickaxe').reason, 'unknown');
  // a full bar: the tool is owned and stays in the inventory list only
  const full = newGame(4); full.money = 10000; full.player.hotbar = full.player.hotbar.map(() => 'ladder');
  const f = E.buyTool(full, 'drill'); assert.ok(f.ok && f.slot === -1 && full.player.owned.includes('drill') && !full.player.hotbar.includes('drill'));
});

test('tool lines: shown only with the tool, tier-3 costs (5 levels = 12 x base), pickaxe untouched, the first 5 levels (the key-slot ladder goes on from 6)', () => {
  const s = newGame(1); s.money = 1e6;
  assert.deepEqual(E.visibleLines(s), ['pickPower', 'pickSpeed', 'shovelSpeed', 'capacity']);
  assert.equal(E.canBuyUpgrade(s, 'drillBlade').reason, 'notOwned');
  s.player.owned = ['drill'];
  assert.deepEqual(E.visibleLines(s).slice(4), ['drillBlade', 'drillCool']);   // (the scanner and elevator lines need the gadget / the kit)
  for (const [line, def] of Object.entries(TOOL_LINES).filter(([, d]) => !d.fresh)) {
    let sum = 0; for (let l = 0; l < 5; l++) sum += E.upgradeCost(line, l).money;
    assert.ok(Math.abs(sum - 12 * def.base) <= 12 * 5 / 2 + 1e-9 + def.base * 0.02, `${line}: ${sum} vs ${12 * def.base}`);
    assert.equal(E.upgradeCost(line, 5).slots.length, 1);   // level 6 onward: a key slot
    assert.equal(Object.keys(E.upgradeCost(line, 0).mats).length, 1);
    assert.equal(E.upgradeCost(line, 0).money, def.base);
  }
  s.storage.items[MAT_INDEX.slate] = 500;
  const before = JSON.stringify(s.player.upgrades.pickPower);
  const r = E.buyUpgrade(s, 'drillBlade'); assert.ok(r.ok && s.player.upgrades.drillBlade === 1 && JSON.stringify(s.player.upgrades.pickPower) === before);
  assert.ok(toolEffectOf('drillCool', 5).value === 40 && toolEffectOf('hammerTank', 5).value === 200 && Math.round(toolEffectOf('hammerWidth', 5).value) === 140 && Math.round(toolEffectOf('drillBlade', 5).value) === 140);
  for (let i = 0; i < 4; i++) { s.storage.items[MAT_INDEX.slate] = 500; E.buyUpgrade(s, 'drillBlade'); }
  assert.equal(s.player.upgrades.drillBlade, 5); assert.notEqual(E.upgradeCost('drillBlade', 5), null, 'level 6 exists now');
});

test('save v9: v8 saves migrate (owned = [], four tool lines at 0); junk is sanitised', () => {
  assert.equal(SAVE_VERSION, 21);
  const g = newGame(7); g.v = 8; delete g.player.owned; for (const k of Object.keys(TOOL_LINES)) delete g.player.upgrades[k];
  g.money = 123; g.player.upgrades.pickPower = 4;
  const out = migrate({ v: 8, state: JSON.parse(JSON.stringify(g)) });
  assert.equal(out.v, 21); assert.equal(out.money, 123); assert.deepEqual(out.player.owned, []);
  for (const k of Object.keys(TOOL_LINES)) assert.equal(out.player.upgrades[k], 0);
  assert.equal(out.player.upgrades.pickPower, 4);
  const bad = newGame(8); bad.player.owned = ['drill', 'drill', 'chainsaw', 7]; bad.player.upgrades.drillBlade = 99; bad.player.upgrades.hammerTank = -3; bad.player.hotbar[8] = 'jackhammer';
  const o2 = migrate({ v: 9, state: JSON.parse(JSON.stringify(bad)) });
  assert.deepEqual(o2.player.owned, ['drill']); assert.equal(o2.player.upgrades.drillBlade, 50); assert.equal(o2.player.upgrades.hammerTank, 0);
  assert.equal(o2.player.hotbar[8], null, 'an unowned tool leaves the hotbar');
  assert.deepEqual(newGame(1).player.owned, []);
});

test('the inventory tool list: dropOnHotbar still works with the new tools', () => {
  const hb = newGame(1).player.hotbar;
  const out = dropOnHotbar(hb, 'drill', -1, 8);
  assert.equal(out[8], 'drill'); assert.equal(out.filter((x) => x === 'drill').length, 1);
});

test('updateMine: an unowned tool on the hotbar does nothing; heat cools while a build item is selected', () => {
  const s = newGame(1), m = slab(); s.player.hotbar[0] = 'drill'; s.player.sel = 0;
  const idle = { moveX: 0, moveY: 0, jump: false, crouch: false, use: true, aim: { x: m.player.x + 8, y: m.player.y - 5 }, hotbar: null };
  const c = solidCount(m);
  m.cam = { x: 0, y: 0 }; m.beacons = []; s.player.beacons = { owned: 0, placed: [] };
  for (let n = 0; n < 60; n++) updateMine(m, s, idle, STEP, null);
  assert.equal(solidCount(m), c, 'not owned: no digging');
  s.player.owned = ['drill']; m.player.heat = 0.6;
  s.player.sel = 3;                                       // ladder
  for (let n = 0; n < 60; n++) updateMine(m, s, { ...idle, use: false }, STEP, null);
  assert.ok(m.player.heat < 0.4, 'cooled: ' + m.player.heat);
});

// ---- mouse wheel on the hotbar
test('nextSlot: next / previous, wrapping, skipping empty slots', () => {
  const hb = ['pickaxe', 'shovel', 'axe', null, null, 'rope', null, null, null, null];
  assert.equal(nextSlot(hb, 0, 1), 1); assert.equal(nextSlot(hb, 2, 1), 5); assert.equal(nextSlot(hb, 5, 1), 0);   // wraps over the empty tail
  assert.equal(nextSlot(hb, 0, -1), 5); assert.equal(nextSlot(hb, 5, -1), 2); assert.equal(nextSlot(hb, 1, -1), 0);
  assert.equal(nextSlot(hb, 3, 1), 5, 'from an empty selected slot'); assert.equal(nextSlot(hb, 3, -1), 2);
  assert.equal(nextSlot(['pickaxe', null, null], 0, 1), 0, 'one tool: stays'); assert.equal(nextSlot([null, null], 1, -1), 1, 'empty bar: stays');
  let sel = 0; for (let k = 0; k < 4; k++) sel = nextSlot(hb, sel, 1); assert.equal(sel, 0, 'a full lap of 4 filled slots');
});

test('wheelSteps: a notch is one step, a trackpad adds small deltas, a reversal starts afresh, lines and pages are scaled', () => {
  assert.equal(wheelSteps(0, 100).steps, 1); assert.equal(wheelSteps(0, -100).steps, -1); assert.equal(wheelSteps(0, -100).acc + 0, 0);
  let acc = 0, steps = 0; for (let k = 0; k < 10; k++) { const r = wheelSteps(acc, 25); acc = r.acc; steps += r.steps; }
  assert.equal(steps, 2); assert.equal(acc, 50);
  assert.equal(wheelSteps(60, -30).steps + 0, 0); assert.equal(wheelSteps(60, -30).acc, -30);
  assert.equal(wheelSteps(0, 3, 1).steps, 0); assert.equal(wheelSteps(0, 4, 1).steps, 1);
  assert.equal(wheelSteps(0, 1, 2).steps, 1, 'a page is one step'); assert.equal(wheelSteps(0, -3, 2).steps, -1); assert.ok(WHEEL_STEP === 100);
});

test('input core: wheel steps come out of frame() only in play mode, once', () => {
  const c = createInputCore({});
  c.wheel(1); c.wheel(1);
  assert.equal(c.frame().wheel, 2); assert.equal(c.frame().wheel, 0);
  c.wheel(-1); assert.equal(c.frame().wheel, -1);
  c.wheel(5); assert.equal(c.frame().wheel, 3, 'clamped');
  c.setMode('ui'); c.wheel(1); assert.equal(c.frame().wheel, 0, 'ignored while a menu is open');
  c.setMode('play'); assert.equal(c.frame().wheel, 0);
});

// ---- review fixes: tapping, sputter refill, wheel feed, sparks, tuning
test('tapping cannot beat holding: 6 Hz taps dig no more than holding; 8 Hz taps still jam the drill', () => {
  const hold = bore('drill', stateWith({}, ['drill']), 60);
  const t6 = tapBore('drill', stateWith({}, ['drill']), 60, 6);
  assert.ok(t6 > 0 && t6 <= hold * 1.02, `6 Hz taps ${t6} cells vs hold ${hold} in 60 s`);
  const m = slab(), s = stateWith({}, ['drill']); let jamAt = -1;
  for (let n = 0; n < 14 * 60 && jamAt < 0; n++) {
    const p = m.player, row = Math.floor(p.y - 5);
    for (let k = 1; k < 4 && !m.mat[row * m.w + Math.floor(p.x + 3)]; k++) p.x += 0.5;
    digUpdate(m, s, 'drill', { x: p.x + 8, y: p.y - 5 }, Math.floor((n + 1) * 8 * STEP) > Math.floor(n * 8 * STEP), STEP);
    if (m.player.jam) jamAt = n * STEP;
  }
  assert.ok(jamAt > 4 && jamAt < 12, '8 Hz taps jam the drill at ' + jamAt + ' s');
});

test('heat / air are charged per hit and only recover REST_DELAY s after the last hit', () => {
  const s = stateWith({}, ['drill', 'jackhammer']), m = slab();
  digUpdate(m, s, 'drill', { x: m.player.x + 8, y: m.player.y - 5 }, true, STEP);
  const h1 = m.player.heat; assert.ok(h1 > 0 && Math.abs(h1 - heatRise(TOOLS.drill, s) * toolRate(TOOLS.drill, s)) < 1e-9, 'one hit = heatRise x interval: ' + h1);
  for (let n = 0; n < Math.floor((REST_DELAY - 0.05) * 60); n++) energyTick(m, s, 'drill', false, STEP);
  assert.equal(m.player.heat, h1, 'no cooling inside the rest delay');
  for (let n = 0; n < 12; n++) energyTick(m, s, 'drill', false, STEP);
  assert.ok(m.player.heat < h1, 'cooling after it');
  const m2 = slab(); digUpdate(m2, s, 'jackhammer', { x: m2.player.x + 8, y: m2.player.y - 5 }, true, STEP);
  assert.ok(Math.abs(m2.player.air - (1 - toolRate(TOOLS.jackhammer, s) / 5)) < 1e-9, 'one hit = interval / tank: ' + m2.player.air);
});

test('a jackhammer held on an empty tank refills at 40 % while it sputters, and fires fully again after 15 %', () => {
  const s = stateWith({}, ['jackhammer']), m = slab(); m.player.air = 0; m.player.sputter = true;
  let hits = 0; const off = bus.on('dig', () => hits++);
  bore('jackhammer', s, 1.0, m);
  assert.ok(m.player.air > 0.1 && m.player.air < 0.2, '40 % of 1/3 per s for 1 s: ' + m.player.air);
  assert.ok(hits >= 2 && hits <= 4, 'sputter hits: ' + hits);
  bore('jackhammer', s, 0.6, m); off();
  assert.ok(!m.player.sputter, 'full power again after the 15 % refill');
  const rel = slab(); rel.player.air = 0; for (let n = 0; n < 90; n++) energyTick(rel, s, 'jackhammer', false, STEP);
  assert.ok(rel.player.air > 0.4, 'released: the normal refill (1/3 per s after the rest delay)');
});

test('menus: updateMine is not running, but energyTick keeps cooling and refilling (what main.js calls behind overlays / the map)', () => {
  const s = stateWith({}, ['drill', 'jackhammer']), m = slab(); m.player.heat = 0.8; m.player.air = 0.2; m.player.jam = false;
  for (let n = 0; n < 4 * 60; n++) energyTick(m, s, null, false, STEP);
  assert.ok(m.player.heat < 0.1 && m.player.air >= 0.99, `${m.player.heat} ${m.player.air}`);
});

test('wheelFeed: idle reset after 200 ms, pixel mode max one step per 100 ms, a page is one step', () => {
  const st = { acc: 0, t: -1e9, stepT: -1e9 };
  assert.equal(wheelFeed(st, 60, 0, 0), 0); assert.equal(wheelFeed(st, 60, 0, 50), 1, '60 + 60 px');
  assert.equal(wheelFeed(st, 100, 0, 80), 0, 'too soon after the last step: held back');
  assert.equal(wheelFeed(st, 10, 0, 160), 1, 'released after 100 ms');
  const s2 = { acc: 0, t: -1e9, stepT: -1e9 };
  wheelFeed(s2, 90, 0, 0); assert.equal(wheelFeed(s2, 90, 0, 300), 0, 'a 300 ms pause forgets the 90 px');
  const s3 = { acc: 0, t: -1e9, stepT: -1e9 }; let n = 0; for (let k = 0; k < 20; k++) n += Math.abs(wheelFeed(s3, 100, 0, k * 10));
  assert.ok(n <= 2, 'a flick of 20 events in 200 ms is at most 2 steps: ' + n);
  assert.equal(wheelFeed({ acc: 0, t: 0, stepT: 0 }, -1, 2, 5), -1);
});

test('attachWheel: listens on the canvas and #hud only; preventDefault only after the first interaction', async () => {
  const { attachWheel } = await import('../js/shared/input/wheel.js');
  const prevWin = globalThis.window; globalThis.window = new EventTarget();
  const canvas = new EventTarget(), hud = new EventTarget(), steps = []; let mode = 'play';
  const off = attachWheel(canvas, { getMode: () => mode, wheel: (n) => steps.push(n) }, hud);
  const fire = (el, t, dy = 100) => { const e = new Event('wheel', { cancelable: true }); Object.defineProperties(e, { deltaY: { value: dy }, deltaMode: { value: 0 }, timeStamp: { value: t } }); el.dispatchEvent(e); return e.defaultPrevented; };
  assert.equal(fire(canvas, 0), false, 'before any interaction the page keeps its wheel'); assert.deepEqual(steps, []);
  window.dispatchEvent(new Event('pointerdown'));
  assert.equal(fire(canvas, 1000), true); assert.equal(fire(hud, 2000), true); assert.deepEqual(steps, [1, 1]);
  assert.equal(fire(window, 3000), false, 'not on other targets (the window itself)');
  mode = 'ui'; assert.equal(fire(canvas, 4000), false); assert.deepEqual(steps, [1, 1]);
  off(); mode = 'play'; assert.equal(fire(canvas, 5000), false);
  globalThis.window = prevWin;
});

test('a bounce emits real sparks (particle kind 3), not material-6 dust', () => {
  const p = createParticles(); p.emitSpark(10, 10, 4, false);
  assert.deepEqual(p.kinds(), [3, 3, 3, 3]);
  const q = createParticles(); q.emitDig(10, 10, 6, 4, false); assert.ok(q.kinds().every((k) => k === 0));
});

test('F4 tuning has sliders for hold-tool power, rate, heat and air; they scale the tools', () => {
  for (const k of ['holdPowerMul', 'holdRateMul', 'heatMul', 'airMul']) assert.ok(k in tuning && TUNING_RANGES[k], k);
  const s = stateWith({}, ['drill', 'jackhammer']), g = MAT_INDEX.granite;
  const p0 = hitStrength(TOOLS.drill, g, 40, 0), r0 = toolRate(TOOLS.drill, s), h0 = heatRise(TOOLS.drill, s);
  tuning.holdPowerMul = 1.5; tuning.holdRateMul = 2; tuning.heatMul = 2; tuning.airMul = 2;
  try {
    assert.ok(Math.abs(hitStrength(TOOLS.drill, g, 40, 0) / p0 - 1.5) < 1e-9 && Math.abs(r0 / toolRate(TOOLS.drill, s) - 2) < 1e-9 && Math.abs(heatRise(TOOLS.drill, s) / h0 - 2) < 1e-9);
    assert.equal(hitStrength(TOOLS.pickaxe, g, 40, 0), TOOLS.pickaxe.power / MATERIALS[g].hardness * TOOLS.pickaxe.mult.stone, 'the pickaxe is untouched');
  } finally { Object.assign(tuning, { holdPowerMul: 1, holdRateMul: 1, heatMul: 1, airMul: 1 }); }
});

test('sprites: hold tools have outlined parts, a bright tip and a glove position per pose', async () => {
  const { TOOL_POSE, HOLD_PAL, DRILL, JACKHAMMER } = await import('../js/mine/art/sprites.js');
  for (const rows of [DRILL, JACKHAMMER]) for (const r of rows) for (const ch of r) assert.ok(ch === '.' || HOLD_PAL[ch], 'palette has ' + ch);
  assert.equal(JACKHAMMER.length, 16); assert.equal(JACKHAMMER[0].length, 8);
  assert.ok(DRILL.join('').includes('Q') && DRILL.join('').includes('X') && DRILL.join('').includes('B') && JACKHAMMER.join('').includes('N') && JACKHAMMER.join('').includes('B'));
  assert.equal(TOOL_POSE.drill.aim.x, 14);
  for (const id of ['drill', 'jackhammer']) for (const k of ['aim', 'down', 'up']) assert.ok(TOOL_POSE[id][k].glove, `${id} ${k} glove`);
});
