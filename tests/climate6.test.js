// Phase 4.5 chunk 6: temperature, exposure and instruments (model/climate.js), save v19.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { CLIMATE, HEAT } from '../js/mine/data/heat.js';
import { exposureTick, tempAt, levelAt, homeTemp, toolSpeedMul, climateHere, gearTier } from '../js/mine/model/climate.js';
import { heatTick, bodyHeat } from '../js/mine/model/heat.js';
import { initChunks } from '../js/mine/model/sand.js';
import { digUpdate, toolRate } from '../js/mine/model/dig.js';
import { updatePlayer } from '../js/mine/model/physics.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { depthText } from '../js/mine/ui/hud.js';
import { tuning } from '../js/shared/dev/tuning.js';
import * as E from '../js/shop/model/economy.js';
import { bus } from '../js/shared/bus.js';
import t from '../js/shared/text/fi.js';

const G = MAT_INDEX.granite, SURF = 24;
/** An empty mine (all air) whose player stands d metres below the surface. `cold` = a fake fells zone (temperature from the depth below its top at 30 m). */
function airMine(d, { biome = 'home', cold = false } = {}) {
  const w = 160, h = 24 + 4 * 400 + 6;
  const mine = { w, h, seed: 1, mat: new Uint8Array(w * h), den: new Uint8Array(w * h), build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int16Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [], biome,
    player: { x: 80, y: SURF + d * 4, vx: 0, vy: 0, facing: 1, onGround: false }, digCd: 0, buildCd: 0, lastUse: false };
  if (cold) mine.zoneInfoAt = (x, y) => (y < SURF + 120 ? null : { kind: 'fells', rel: y - (SURF + 120) });
  initChunks(mine);
  return mine;
}
const key = (kind) => (kind === 'cold' ? 'coldE' : 'heatE');
const runTo = (mine, state, hz, kind = 'heat', until = 400) => { let n = 0; const dt = 1 / hz; while ((mine.player[key(kind)] || 0) < 1 && n < until * hz) { exposureTick(mine, state, dt); n++; } return n / hz; };
const quiet = () => { const a = []; const off = bus.on('toast', (e) => a.push(e.key)); return { a, off }; };
function floorMine() {
  const w = 160, h = 300, mine = airMine(60);
  for (let x = 0; x < w; x++) for (let y = 24 + 4 * 60 + 1; y < h; y++) { mine.mat[y * w + x] = G; mine.den[y * w + x] = 255; }
  mine.player.y = 24 + 4 * 60 + 1; mine.player.onGround = true; mine.player.x = 30;
  return mine;
}
// depth (m, home) where the temperature crosses each hot level: 100, 140, 190, 260, 340, 440, 560
const HOME_D = [100.01, 140.01, 190.01, 260.01, 340.01, 440.01, 560.01];

test('temperature: home 10 + 0.2 d to 100 m, then +0.5 per m; volcanic = home at d x 4/3; fells -8 - 0.6 per m below the top, floor -45', () => {
  assert.equal(homeTemp(0), 10); assert.equal(homeTemp(100), 30); assert.equal(homeTemp(140), 50); assert.equal(homeTemp(190), 75); assert.equal(homeTemp(260), 110); assert.equal(homeTemp(340), 150); assert.equal(homeTemp(440), 200); assert.equal(homeTemp(560), 260);
  const m = airMine(0);
  assert.equal(tempAt(m, 75, null), 25); assert.equal(tempAt(m, 75, { kind: 'volcanic', rel: 0 }), 30); assert.equal(tempAt({ biome: 'volcanic' }, 75, null), 30);
  assert.equal(tempAt(m, 50, { kind: 'fells', rel: 0 }), -8); assert.ok(Math.abs(tempAt(m, 50, { kind: 'fells', rel: 4 * 10 }) - -14) < 1e-9); assert.equal(tempAt(m, 400, { kind: 'fells', rel: 4 * 400 }), -45);
});

test('levels: hot L1 30, L2 50, L3 75, L4 110, L5 150, L6 200, L7 260, then +1 per 60 C; cold L1 -5, L2 -15, L3 -25, L4 -35', () => {
  const hot = (x) => levelAt(x).hot;
  assert.deepEqual([29.9, 30, 49.9, 50, 74.9, 75, 109.9, 110, 149.9, 150, 199.9, 200, 259.9, 260, 319.9, 320, 380, 1000].map(hot), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 7 + Math.floor(740 / 60)]);
  const cold = (x) => levelAt(x).cold;
  assert.deepEqual([-4.9, -5, -14.9, -15, -25, -34.9, -35, -45].map(cold), [0, 1, 1, 2, 3, 3, 4, 4]); assert.equal(levelAt(-30).hot, 0); assert.equal(levelAt(20).cold, 0);
});

test('the table: a meter fills in 90 / 45 / 25 / 15 / 10 / 7 / 5 s at levels 1..7 (+-1 s, at 30 and 60 Hz)', () => {
  const s = newGame(1), want = [90, 45, 25, 15, 10, 7, 5];
  for (const hz of [60, 30]) for (let i = 0; i < 7; i++) { const sec = runTo(airMine(HOME_D[i]), s, hz); assert.ok(Math.abs(sec - want[i]) <= 1, `L${i + 1} @${hz}: ${sec}`); }
});

test('cold meter only rises in a cold zone; the hot meter never rises there; levels 1..4 of cold fill with the same table', () => {
  const s = newGame(1);
  const home = airMine(200); for (let i = 0; i < 600; i++) exposureTick(home, s, 1 / 60); assert.equal(home.player.coldE, 0); assert.ok(home.player.heatE > 0);
  const at = (rowsBelowTop) => { const m = airMine(0, { cold: true }); m.player.y = SURF + 120 + rowsBelowTop; return m; };   // the fake fells start at row SURF + 120
  const wantSec = { 1: 90, 2: 45, 3: 25, 4: 15 };
  for (const [lvl, rows] of [[1, 4 * 5], [2, 4 * 15], [3, 4 * 40], [4, 4 * 60]]) {
    const m = at(rows); const tmp = tempAt(m, 0, m.zoneInfoAt(0, m.player.y)); assert.equal(levelAt(tmp).cold, lvl, 'temp ' + tmp);
    const sec = runTo(m, s, 60, 'cold'); assert.ok(Math.abs(sec - wantSec[lvl]) <= 1, `cold L${lvl}: ${sec}`); assert.equal(m.player.heatE, 0);
  }
  const surf = airMine(10); for (let i = 0; i < 600; i++) exposureTick(surf, s, 1 / 60); assert.equal(surf.player.coldE, 0); assert.equal(surf.player.heatE, 0);
});

test('a cold level uses the same penalties; the cold meter falls back at 1/10 per second out of the zone', () => {
  const s = newGame(1), m = airMine(0, { cold: true }); m.player.y = SURF + 120 + 4 * 15;      // cold L2
  runTo(m, s, 60, 'cold'); assert.ok(Math.abs(m.player.moveMul - 0.70) < 1e-9); assert.ok(Math.abs(m.player.toolMul - 0.40) < 1e-9);
  delete m.zoneInfoAt; m.player.y = SURF + 40; const c0 = m.player.coldE;
  for (let i = 0; i < 60 * 3; i++) exposureTick(m, s, 1 / 60); assert.ok(Math.abs(c0 - m.player.coldE - 3 / 10) < 0.02, 'fell ' + (c0 - m.player.coldE));
});

test('gear: tier 1 at level 1 means no exposure; effective level = level - tier; tier 3 clears levels up to 3', () => {
  const s = newGame(1); s.player.gear.heat = 1;
  const a = airMine(120); for (let i = 0; i < 60 * 200; i++) exposureTick(a, s, 1 / 60); assert.equal(a.player.heatE, 0); assert.equal(a.player.effHot, 0); assert.equal(a.player.hotLvl, 1);
  const b = airMine(HOME_D[1]); assert.ok(Math.abs(runTo(b, s, 60) - 90) <= 1, 'L2 with T1 = effective L1');
  s.player.gear.heat = 3; const c = airMine(HOME_D[2]); for (let i = 0; i < 60 * 100; i++) exposureTick(c, s, 1 / 60); assert.equal(c.player.heatE, 0);
  assert.ok(Math.abs(runTo(airMine(HOME_D[3]), s, 60) - 90) <= 1, 'L4 with T3 = L1');
  assert.equal(gearTier({ player: { gear: { heat: 9, cold: -2 } } }, 'heat'), 3); assert.equal(gearTier({ player: {} }, 'cold'), 0);
  const cs = newGame(1); cs.player.gear.cold = 2; const cm = airMine(0, { cold: true }); cm.player.y = SURF + 120 + 4 * 15; for (let i = 0; i < 60 * 100; i++) exposureTick(cm, cs, 1 / 60); assert.equal(cm.player.coldE, 0, 'cold L2 with T2');
});

test('the v5 volcanic mine and the v5 home mine use the same model: 100 m fills in 90 s and 140 m in 45 s (home); volcanic 75 m / 105 m', () => {
  const s = newGame(1);
  assert.ok(Math.abs(runTo(airMine(100.01), s, 60) - 90) <= 1); assert.ok(Math.abs(runTo(airMine(140.01), s, 60) - 45) <= 1);
  assert.ok(Math.abs(runTo(airMine(75.01, { biome: 'volcanic' }), s, 60) - 90) <= 1); assert.ok(Math.abs(runTo(airMine(105.01, { biome: 'volcanic' }), s, 60) - 45) <= 1);
  const lvl = airMine(80); lvl.kind = 'abandoned'; lvl.biome = 'home'; for (let i = 0; i < 600; i++) exposureTick(lvl, s, 1 / 60); assert.equal(lvl.player.heatE, 0);
});

test('a v6 mine volcanic zone (zone plan lookup) is hot at 75 m in the zone, cool at 75 m outside it', () => {
  const s = newGame(1), m = airMine(75.01);
  m.zoneInfoAt = (x) => (x > 70 ? { kind: 'volcanic', rel: 10 } : null);
  m.player.x = 80; exposureTick(m, s, 1 / 60); assert.equal(m.player.hotLvl, 1);
  const o = airMine(75.01); o.zoneInfoAt = () => null; exposureTick(o, s, 1 / 60); assert.equal(o.player.hotLvl, 0);
  // the real lookup: a mine with a zone list builds a plan from (seed, w, zones)
  const r = airMine(75.01); r.zones = ['volcanic']; r.seed = 5; r.w = 480; r.surface = new Int16Array(480).fill(SURF); exposureTick(r, s, 1 / 60); assert.ok(r.climPlan, 'plan built'); assert.ok(r.player.temp >= 10);
});

test('penalties scale with the meter: movement x0.85..0.35 and tool speed x0.62..0.05 at a full meter, half-way at half', () => {
  const s = newGame(1), mv = [0.85, 0.70, 0.60, 0.50, 0.45, 0.40, 0.35], tl = [0.62, 0.40, 0.25, 0.14, 0.09, 0.06, 0.05];
  for (let i = 0; i < 7; i++) { const m = airMine(HOME_D[i]); runTo(m, s, 60); assert.ok(Math.abs(m.player.moveMul - mv[i]) < 1e-9, 'move L' + (i + 1)); assert.ok(Math.abs(toolSpeedMul(m.player) - tl[i]) < 1e-9, 'tool L' + (i + 1)); }
  const h = airMine(HOME_D[2]); for (let i = 0; i < 60 * 12.5; i++) exposureTick(h, s, 1 / 60); assert.ok(Math.abs(h.player.heatE - 0.5) < 0.01); assert.ok(Math.abs(h.player.toolMul - (1 - 0.5 * 0.75)) < 0.01);
});

test('tool rate at a full level-3 meter is 0.25 x the base (swing and hold tools); running slows to x0.60', () => {
  const s = newGame(1); s.player.owned = ['drill'];
  const m = floorMine(), free = floorMine();
  const full = airMine(190.01); runTo(full, s, 60);
  m.player.moveMul = full.player.moveMul; m.player.toolMul = full.player.toolMul;
  const prep = (mine) => { const y = mine.player.y - 5; for (let x = 31; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { mine.mat[yy * mine.w + x] = G; mine.den[yy * mine.w + x] = 255; } return y; };
  const y1 = prep(m), y2 = prep(free);
  digUpdate(m, s, 'pickaxe', { x: 36, y: y1 + 0.5 }, true, 1 / 60); digUpdate(free, s, 'pickaxe', { x: 36, y: y2 + 0.5 }, true, 1 / 60);
  assert.ok(Math.abs(free.digCd / m.digCd - 0.25) < 1e-6, 'pickaxe ' + free.digCd + ' vs ' + m.digCd); assert.ok(Math.abs(free.digCd - toolRate(TOOLS.pickaxe, s)) < 1e-9, 'base interval');
  const run = (mul) => { const f = floorMine(); f.player.moveMul = mul; for (let i = 0; i < 60; i++) updatePlayer(f, s, { moveX: 1, moveY: 0 }, 1 / 60); return f.player.x - 30; };
  assert.ok(Math.abs(run(0.6) / run(1) - 0.6) < 0.1);
  // hold tool: the hit interval is stretched by the same factor (the drill jams at level 3 and a full meter, so test with level 2: x0.40)
  const d2 = airMine(HOME_D[1]); runTo(d2, s, 60); const a = floorMine(), b = floorMine(); b.player.toolMul = d2.player.toolMul;
  const ya = prep(a), yb = prep(b); digUpdate(a, s, 'drill', { x: 36, y: ya + 0.5 }, true, 1 / 60); digUpdate(b, s, 'drill', { x: 36, y: yb + 0.5 }, true, 1 / 60);
  assert.ok(Math.abs(a.digCd / b.digCd - 0.40) < 1e-6, 'drill ' + a.digCd + ' vs ' + b.digCd);
});

test('jam only at a full meter and effective level >= 3, until the meter is back at 0.4; levels 1-2 never jam', () => {
  const s = newGame(1), q = quiet();
  try {
    for (const i of [0, 1]) { const m = airMine(HOME_D[i]); runTo(m, s, 60); for (let k = 0; k < 60; k++) exposureTick(m, s, 1 / 60); assert.equal(m.player.heatE, 1); assert.ok(!m.player.expJam, 'L' + (i + 1) + ' no jam'); }
    const m = airMine(HOME_D[2]); runTo(m, s, 60); assert.equal(m.player.expJam, 'heat'); assert.ok(q.a.includes('mine.overheated'));
    s.player.gear.heat = 1; const g = airMine(HOME_D[3]); runTo(g, s, 60); assert.equal(g.player.expJam, 'heat', 'L4 with T1 = effective L3 jams');
    s.player.gear.heat = 2; const g2 = airMine(HOME_D[3]); runTo(g2, s, 60); for (let k = 0; k < 60; k++) exposureTick(g2, s, 1 / 60); assert.ok(!g2.player.expJam, 'L4 with T2 = effective L2: no jam');
    // out of the heat the meter falls to 0.4 and the jam lifts
    m.player.y = SURF + 40; let n = 0; while (m.player.expJam && n < 60 * 20) { exposureTick(m, s, 1 / 60); n++; } assert.ok(n / 60 < 12 && Math.abs(m.player.heatE - HEAT.recover) < 0.01, 'back in ' + n / 60 + ' s');
    // a jammed drill does not cut
    const f = floorMine(); f.player.expJam = 'heat'; s.player.owned = ['drill']; const y = f.player.y - 5; for (let x = 31; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { f.mat[yy * f.w + x] = G; f.den[yy * f.w + x] = 255; }
    digUpdate(f, s, 'drill', { x: 36, y: y + 0.5 }, true, 1 / 60); assert.ok(!f.player.holding);
  } finally { q.off(); }
});

test('exposure never removes anything: money, backpack, storage, tools, gear and the hotbar are untouched after minutes at 560 m', () => {
  const s = newGame(1); s.money = 99; s.backpack.items[3] = 4; s.player.owned = ['drill']; s.player.gear.heat = 1;
  const before = JSON.stringify(s), m = airMine(560.01); for (let i = 0; i < 60 * 300; i++) exposureTick(m, s, 1 / 60);
  assert.equal(JSON.stringify(s), before); assert.equal(m.player.heatE, 1);
});

test('rise-time sliders (riseL1..7) change the table; the old heatRise multiplier still scales; bodyHeat is the hot meter', () => {
  const s = newGame(1);
  try {
    tuning.riseL1 = 30; assert.ok(Math.abs(runTo(airMine(100.01), s, 60) - 30) <= 1);
    tuning.riseL1 = 90; tuning.heatRise = 2; assert.ok(Math.abs(runTo(airMine(100.01), s, 60) - 45) <= 1);
  } finally { tuning.riseL1 = 90; tuning.heatRise = 1; }
  for (let i = 1; i <= 7; i++) assert.equal(tuning['riseL' + i], CLIMATE.rise[i - 1]);
  const m = airMine(120); for (let i = 0; i < 60; i++) heatTick(m, s, 1 / 60); assert.equal(bodyHeat(m), m.player.heatE); assert.ok(bodyHeat(m) > 0);
});

test('instruments: shop prices 150 / 400, buy once; the thermometer warning comes 10 m before the next level (only the next level, only when it matters)', () => {
  const s = newGame(1); assert.equal(E.GADGET_PRICES.depthGauge, 150); assert.equal(E.GADGET_PRICES.thermometer, 400);
  s.money = 149; assert.equal(E.buyGadget(s, 'depthGauge').reason, 'money'); s.money = 550;
  assert.ok(E.buyGadget(s, 'depthGauge').ok); assert.ok(E.buyGadget(s, 'thermometer').ok); assert.equal(s.money, 0); assert.equal(E.buyGadget(s, 'thermometer').reason, 'owned');
  assert.equal(s.player.gadgets.depthGauge, true); assert.equal(s.player.gadgets.thermometer, true);
  const m = airMine(85); assert.equal(climateHere(m, s).warn, null, '15 m before level 1');
  m.player.y = SURF + 90.5 * 4; assert.equal(climateHere(m, s).warn, 'heat', 'level 1 within 10 m');
  m.player.y = SURF + 105 * 4; assert.equal(climateHere(m, s).warn, null, 'inside level 1, level 2 at 140 m is far');
  m.player.y = SURF + 131 * 4; assert.equal(climateHere(m, s).warn, 'heat', 'level 2 within 10 m');
  s.player.gear.heat = 2; assert.equal(climateHere(m, s).warn, null, 'gear tier 2 covers levels 1-2: no warning for level 2');
  const c = airMine(0, { cold: true }); c.player.y = SURF + 120 + 4 * 5; assert.equal(climateHere(c, newGame(1)).hot, 0); assert.equal(climateHere(c, newGame(1)).cold, 1);
  c.player.y = SURF + 120 - 24; const cw = climateHere(c, newGame(1)); assert.equal(cw.cold, 0); assert.equal(cw.warn, 'cold', 'the zone (level 1 cold) starts 6 m below');
  c.player.y = SURF + 120 - 80; assert.equal(climateHere(c, newGame(1)).warn, null, '20 m above the zone');
});

test('the HUD without the depth gauge shows the depth in 10 m steps ("~40 m"); with it the exact metres', () => {
  assert.equal(depthText(43.7, false), '~40 m'); assert.equal(depthText(46, false), '~50 m'); assert.equal(depthText(3, false), 'pinnalla'); assert.equal(depthText(7, false), '~10 m'); assert.equal(depthText(43.7, true), '43 m');
  assert.ok(t['mine.treasure.hintVagueW'] && t['mine.treasure.hintVagueW'].includes('syvällä, länteen') && t['mine.warnHeat'] === 'Kuumenee' && t['mine.warnCold'] === 'Kylmenee' && t['mine.stateHot'] === 'Kuuma' && t['mine.stateCold'] === 'Kylmä');
});

test('save v19: v18 saves migrate (vest -> heat gear 1, both instruments free, coolVest stripped), new games have none, junk gear is repaired, a round trip is stable', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const n = newGame(3); assert.deepEqual(n.player.gear, { heat: 0, cold: 0 }); assert.deepEqual(n.player.gadgets, { scanner: false, thermometer: false, depthGauge: false });
  const old = JSON.parse(JSON.stringify(newGame(4))); old.v = 18; old.player.gadgets = { scanner: true, coolVest: true }; delete old.player.gear; old.money = 77;
  const out = migrate({ v: 18, state: old });
  assert.equal(out.v, 21); assert.deepEqual(out.player.gear, { heat: 1, cold: 0 }); assert.deepEqual(out.player.gadgets, { scanner: true, thermometer: true, depthGauge: true }); assert.ok(!('coolVest' in out.player.gadgets)); assert.equal(out.money, 77);
  const old2 = JSON.parse(JSON.stringify(newGame(4))); old2.v = 18; old2.player.gadgets = { scanner: false, coolVest: false }; delete old2.player.gear;
  assert.deepEqual(migrate({ v: 18, state: old2 }).player.gear, { heat: 0, cold: 0 });
  const again = migrate({ v: 19, state: JSON.parse(JSON.stringify(out)) }); assert.deepEqual(again, out);
  const bad = JSON.parse(JSON.stringify(out)); bad.player.gear = { heat: 9, cold: 'x' }; assert.deepEqual(migrate({ v: 19, state: bad }).player.gear, { heat: 3, cold: 0 });
  bad.player.gear = null; assert.deepEqual(migrate({ v: 19, state: bad }).player.gear, { heat: 0, cold: 0 });
  assert.ok(!JSON.stringify(out).includes('heatE') && !JSON.stringify(out).includes('coldE'), 'meters are never saved');
  assert.equal(migrate({ v: 1, state: { seed: 3 } }).v, 21);
});

test('heat and air per block do not depend on the exposure slowdown (cost per base interval)', () => {
  const run = (id, mul) => {
    const s = newGame(1); s.player.owned = [id];
    const m = floorMine(); m.player.toolMul = mul; const y = m.player.y - 5;
    for (let x = 31; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { m.mat[yy * m.w + x] = G; m.den[yy * m.w + x] = 255; }
    digUpdate(m, s, id, { x: 36, y: y + 0.5 }, true, 1 / 60);
    return m.player;
  };
  for (const [id, f] of [['drill', 'heat'], ['jackhammer', 'air']]) {
    const a = run(id, 1), b = run(id, 0.4);
    assert.ok(Math.abs(a[f] - b[f]) < 1e-9, id + ' ' + f + ' ' + a[f] + ' vs ' + b[f]);
    assert.notEqual(a[f], f === 'heat' ? 0 : 1, 'a hit was charged');
  }
});

test('jam flapping: level 1-2 lifts only after 2 s there, and the toasts are rate-limited', () => {
  const q = quiet(), s = newGame(1);
  try {
    const m = airMine(HOME_D[2]); runTo(m, s, 60); assert.equal(m.player.expJam, 'heat');
    const y3 = m.player.y; m.player.y = y3 - 4 * 30;       // briefly up to a lower level (effective 1-2): jam stays under 2 s
    m.climN = 99; for (let i = 0; i < 60; i++) exposureTick(m, s, 1 / 60);
    assert.equal(m.player.expJam, 'heat', 'still jammed after 1 s at a low level');
    q.a.length = 0; m.player.y = y3;
    for (let i = 0; i < 60 * 20; i++) { m.player.y = i % 120 < 60 ? y3 - 4 * 30 : y3; exposureTick(m, s, 1 / 60); }
    assert.ok(q.a.filter((k) => k === 'mine.overheated' || k === 'mine.cooledDown' || k === 'mine.toolsBack').length <= 4, 'toasts ' + q.a.join(','));
    m.player.y = y3 - 4 * 30; m.player.heatE = 0.9;
    for (let i = 0; i < 60 * 3; i++) exposureTick(m, s, 1 / 60);
    assert.ok(!m.player.expJam, 'lifted after staying'); assert.ok(q.a.includes('mine.toolsBack'));
  } finally { q.off(); }
});

test('migration v19 flags vest owners for the one-time gear toast; gear names exist', () => {
  const old = { ...newGame(1), v: 18 }; old.player = { ...old.player, gadgets: { coolVest: true } }; delete old.player.gear;
  const r = migrate(old); assert.equal(r.player.gear.heat, 1); assert.equal(r.player.gearNote, true);
  assert.ok(!migrate({ ...newGame(1), v: 18 }).player.gearNote);
  for (const k of ['gear.heat1', 'gear.heat2', 'gear.heat3', 'gear.cold1', 'gear.cold2', 'gear.cold3', 'ui.toast.vestGear', 'mine.toolsBack']) assert.ok(typeof t[k] === 'string' && t[k], k);
});
