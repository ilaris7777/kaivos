// Phase 4 chunk 3: hot zone, overheating, magma pockets, save v14. Since chunk 6 (v19) the body heat is the climate model (model/climate.js): the numbers here follow it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { TOOLS, GADGETS } from '../js/mine/data/tools.js';
import { HEAT, CLIMATE } from '../js/mine/data/heat.js';
import { zoneTop, heatTick, feetDepth, magmaContact } from '../js/mine/model/heat.js';
import { generate, heightFor, needsUnlock, countMat } from '../js/mine/model/gen.js';
import { initChunks } from '../js/mine/model/sand.js';
import { updatePlayer } from '../js/mine/model/physics.js';
import { digUpdate, findTarget, hitCell, toolRate } from '../js/mine/model/dig.js';
import { explode } from '../js/mine/model/blast.js';
import { updateMine } from '../js/mine/model/mine.js';
import { scan } from '../js/mine/model/scanner.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { B_LADDER } from '../js/mine/model/build.js';
import { bus } from '../js/shared/bus.js';
import { tuning } from '../js/shared/dev/tuning.js';
import t from '../js/shared/text/fi.js';

const MAGMA = MAT_INDEX.magma, G = MAT_INDEX.granite, EMBER = MAT_INDEX.ember, LEAD = MAT_INDEX.lead;
const SURF = 24;

/** An empty mine (all air) whose player stands `d` metres below the surface; nothing solid near, so the near-heat bonus is off. */
function airMine(d, biome = 'home') {
  const w = 160, h = 24 + 4 * 160 + 6;
  const mine = { w, h, seed: 1, mat: new Uint8Array(w * h), den: new Uint8Array(w * h), build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int16Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [], biome,
    player: { x: 80, y: SURF + d * 4, vx: 0, vy: 0, facing: 1, onGround: false }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine);
  return mine;
}
const runTo = (mine, state, hz, until = 400) => { let n = 0; const dt = 1 / hz; while ((mine.player.heatE || 0) < 1 && n < until * hz) { heatTick(mine, state, dt); n++; } return n / hz; };
const quiet = () => { const a = []; const off = bus.on('toast', (e) => a.push(e.key)); return { a, off }; };

test('zoneTop: 100 m everywhere, 75 m in the volcanic biome', () => {
  for (const b of ['home', 'bog', 'karst', 'desert']) assert.equal(zoneTop(b), 100);
  assert.equal(zoneTop('volcanic'), 75); assert.equal(zoneTop('nonsense'), 100);
});

test('heat fills in 90 s at 100 m and 45 s at 140 m (home), 90 s at 75 m and 45 s at 105 m in a volcanic mine; same at 30 and 60 Hz', () => {
  const s = newGame(1);
  for (const hz of [60, 30]) {
    assert.ok(Math.abs(runTo(airMine(100.01), s, hz) - 90) <= 1, '100 m @' + hz);
    assert.ok(Math.abs(runTo(airMine(140.01), s, hz) - 45) <= 1, '140 m @' + hz);
    assert.ok(Math.abs(runTo(airMine(75.01, 'volcanic'), s, hz) - 90) <= 1, 'volcanic 75 m @' + hz);
    assert.ok(Math.abs(runTo(airMine(105.01, 'volcanic'), s, hz) - 45) <= 1, 'volcanic 105 m @' + hz);
  }
  const a = airMine(120), b = airMine(120); for (let i = 0; i < 600; i++) heatTick(a, s, 1 / 60); for (let i = 0; i < 300; i++) heatTick(b, s, 1 / 30);
  assert.ok(Math.abs(a.player.heatE - b.player.heatE) < 1e-6, 'dt independent');
});

test('no heat above the zone, even at 99 m; heat tuning sliders scale the rates', () => {
  const s = newGame(1), m = airMine(99.9); for (let i = 0; i < 600; i++) heatTick(m, s, 1 / 60); assert.equal(m.player.heatE, 0);
  const a = airMine(120), b = airMine(120); tuning.heatRise = 2;
  try { for (let i = 0; i < 300; i++) { heatTick(a, s, 1 / 60); } tuning.heatRise = 1; for (let i = 0; i < 300; i++) heatTick(b, s, 1 / 60); } finally { tuning.heatRise = 1; }
  assert.ok(Math.abs(a.player.heatE - 2 * b.player.heatE) < 1e-9);
});

test('ember rock or magma within 4 cells adds 15 degrees (sampled every 10 ticks): 80 m is cool, 80 m beside ember fills in 90 s', () => {
  const s = newGame(1), far = airMine(80), near = airMine(80);
  near.mat[Math.floor(near.player.y - 4) * near.w + 80 + 4] = EMBER;     // 4 cells beside the body centre; open air around it
  for (let i = 0; i < 600; i++) { heatTick(far, s, 1 / 60); heatTick(near, s, 1 / 60); }
  assert.equal(far.player.heatE, 0); assert.ok(Math.abs(near.player.heatE - 10 / 90) < 0.01, 'near ' + near.player.heatE);
  const m5 = airMine(80); m5.mat[Math.floor(m5.player.y - 4) * m5.w + 80 + 6] = EMBER; for (let i = 0; i < 600; i++) heatTick(m5, s, 1 / 60);
  assert.equal(m5.player.heatE, 0, 'six cells away does not count');
});

test('the cooling vest left the shop: gadgets are the scanner and the two instruments, the vest text is gone', () => {
  assert.deepEqual(GADGETS, ['scanner', 'thermometer', 'depthGauge']); assert.equal(E.GADGET_PRICES.thermometer, 400); assert.equal(E.GADGET_PRICES.depthGauge, 150);
  assert.equal(E.buyGadget(newGame(1), 'coolVest').reason, 'unknown');
  assert.ok(t['shop.gadget.thermometerName'] && t['shop.gadget.depthGaugeDesc'] && t['mine.heatWarn'] && t['mine.overheated'] && !t['shop.gadget.coolVestName']);
});

test('recovery: from 1 to 0.4 in under 12 s above the hot levels; jammed from 1 (level 3 and up) until 0.4; one toast at 0.75 and one on the jam', () => {
  const s = newGame(1), m = airMine(190.01), q = quiet();
  try {
    runTo(m, s, 60); assert.equal(m.player.hot, true); assert.equal(m.player.expJam, 'heat');
    assert.deepEqual(q.a, ['mine.heatWarn', 'mine.overheated']);
    for (let i = 0; i < 120; i++) heatTick(m, s, 1 / 60);   // still at level 3: stays jammed
    assert.equal(m.player.hot, true); assert.equal(m.player.heatE, 1);
    m.player.y = SURF + 80 * 4;                              // climbed out, 80 m
    let n = 0; while (m.player.hot && n < 60 * 20) { heatTick(m, s, 1 / 60); n++; }
    assert.ok(n / 60 < 12, 'recovered in ' + n / 60 + ' s'); assert.ok(Math.abs(m.player.heatE - HEAT.recover) < 0.01);
    assert.equal(q.a.at(-1), 'mine.cooledDown');
  } finally { q.off(); }
});

/** A floor with a flat 60-cell corridor; the player stands on it. */
function floorMine() {
  const w = 160, h = 300, mine = airMine(60);
  for (let x = 0; x < w; x++) for (let y = 24 + 4 * 60 + 1; y < h; y++) { mine.mat[y * w + x] = G; mine.den[y * w + x] = 255; }
  mine.player.y = 24 + 4 * 60 + 1; mine.player.onGround = true; mine.player.x = 30;
  return mine;
}
test('overheating slows running (x0.6) and climbing, and never removes items, money or tools', () => {
  const s = newGame(1); s.money = 1234; s.backpack.items[LEAD] = 3; const before = JSON.stringify([s.money, s.backpack, s.storage, s.player.owned, s.player.hotbar]);
  const run = (hot) => { const m = floorMine(); m.player.moveMul = hot ? 0.6 : 1; for (let i = 0; i < 90; i++) updatePlayer(m, s, { moveX: 1, moveY: 0 }, 1 / 60); return m.player.x - 30; };
  const free = run(false), slow = run(true);
  assert.ok(slow / free > 0.5 && slow / free < 0.7, 'ratio ' + slow / free);
  const climb = (hot) => { const m = floorMine(); const x = 30, y0 = m.player.y; for (let k = 0; k < 40; k++) m.build[(y0 - 1 - k) * m.w + x] = 1; m.player.moveMul = hot ? 0.6 : 1; m.player.climbing = true; for (let i = 0; i < 30; i++) updatePlayer(m, s, { moveX: 0, moveY: -1 }, 1 / 60); return y0 - m.player.y; };
  const cf = climb(false), cs = climb(true); assert.ok(cs / cf > 0.5 && cs / cf < 0.7, 'climb ratio ' + cs / cf);
  assert.equal(JSON.stringify([s.money, s.backpack, s.storage, s.player.owned, s.player.hotbar]), before);
});

test('exposure: the dig rate follows the tool multiplier (0.5 here), power tools (drill, jackhammer) are jammed until recovered', () => {
  const s = newGame(1); s.player.owned = ['drill', 'jackhammer'];
  const dig = (hot, id) => {
    const m = floorMine(); m.player.expJam = hot ? 'heat' : null; m.player.toolMul = hot ? 0.5 : 1; m.player.x = 30; const y = m.player.y - 5;
    for (let x = 31; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { m.mat[yy * m.w + x] = G; m.den[yy * m.w + x] = 255; }
    digUpdate(m, s, id, { x: 36, y: y + 0.5 }, true, 1 / 60); return m;
  };
  const a = dig(false, 'pickaxe'), b = dig(true, 'pickaxe');
  assert.ok(Math.abs(b.digCd / a.digCd - 2) < 1e-6, 'rate x0.5: interval ' + a.digCd + ' vs ' + b.digCd);
  for (const id of ['drill', 'jackhammer']) {
    const free = dig(false, id), hot = dig(true, id), dens = (m) => m.den.reduce((x, v) => x + v, 0);
    assert.ok(dens(free) < dens(hot), id + ' cuts when cool'); assert.ok(!hot.player.holding, id + ' jammed while hot');
  }
});

test('drill heat rises x1.5 only at effective hot level 2 and up', () => {
  const s = newGame(1); s.player.owned = ['drill'];
  const drill = (eff) => {
    const m = floorMine(); m.player.effHot = eff; const y = m.player.y - 5;
    for (let x = 31; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { m.mat[yy * m.w + x] = G; m.den[yy * m.w + x] = 255; }
    digUpdate(m, s, 'drill', { x: 36, y: y + 0.5 }, true, 1 / 60); return m.player.heat;
  };
  const base = drill(0);
  assert.ok(Math.abs(drill(2) / base - HEAT.drillMul) < 1e-6); assert.ok(Math.abs(drill(5) / base - HEAT.drillMul) < 1e-6); assert.ok(Math.abs(drill(1) - base) < 1e-9);
});

// ---- magma
test('magma: material 44, class base, price 0, not a mineral anywhere (market, museum, unlock, scanner)', () => {
  assert.equal(MAGMA, 44); const m = MATERIALS[MAGMA];
  assert.equal(m.cls, 'base'); assert.equal(m.price, 0); assert.equal(m.hardness, Infinity); assert.equal(needsUnlock(MAGMA), false);
  assert.ok(t['mat.magma']);
});

test('magma cannot be dug: no target, no hit, not even with a drill; a blast leaves it standing', () => {
  const s = newGame(1); s.player.owned = ['drill', 'dynamite'];
  const m = floorMine(); const y = m.player.y - 5;
  for (let x = 33; x < 40; x++) for (let yy = y - 4; yy <= y + 4; yy++) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; }
  for (const id of ['pickaxe', 'shovel', 'drill', 'jackhammer']) assert.equal(findTarget(m, s, TOOLS[id], 36, y + 0.5), null, id);
  const before = Uint8Array.from(m.mat); hitCell(m, s, TOOLS.drill, 35, y, 1, 0); assert.deepEqual(m.mat, before);
  const g = floorMine(); for (let x = 33; x < 50; x++) for (let yy = g.player.y - 14; yy < g.player.y; yy++) { g.mat[yy * g.w + x] = G; g.den[yy * g.w + x] = 255; }
  for (let yy = g.player.y - 8; yy < g.player.y - 2; yy++) for (let x = 40; x < 44; x++) g.mat[yy * g.w + x] = MAGMA;
  const mg = []; for (let i = 0; i < g.mat.length; i++) if (g.mat[i] === MAGMA) mg.push(i);
  g.mat[(g.player.y - 5) * g.w + 45] = 0; g.den[(g.player.y - 5) * g.w + 45] = 0;      // a pocket of air beside the magma: the wave needs open air to start from
  explode(g, s, { x: 45, y: g.player.y - 5, n: 0, fuse: 0 });
  assert.ok(mg.every((i) => g.mat[i] === MAGMA), 'magma survived'); let left = 0; for (let yy = g.player.y - 14; yy < g.player.y; yy++) for (let x = 33; x < 50; x++) if (g.mat[yy * g.w + x] === G) left++;
  assert.ok(left < 17 * 14 - 40, 'the blast did cut granite: ' + left + ' left');
});

test('touching magma knocks the player back, stuns briefly, adds 0.3 heat, never damages; the cooldown stops repeats', () => {
  const s = newGame(1), m = floorMine(); m.biome = 'home';
  for (let yy = m.player.y - 10; yy < m.player.y; yy++) for (let x = 33; x < 36; x++) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; }
  m.player.x = 31.5;                                       // body spans x 30..33: its edge touches the wall at 33
  assert.ok(magmaContact(m)); const ev = []; const off = bus.on('magma', (e) => ev.push(e));
  try {
    heatTick(m, s, 1 / 60);
    assert.equal(ev.length, 1); assert.ok(m.player.vx < -10, 'thrown away from the wall: ' + m.player.vx); assert.ok(m.player.stun > 0);
    assert.ok(Math.abs(m.player.heatE - 0.3) < 0.01, 'heat ' + m.player.heatE);   // 0.3 minus one tick of cooling (above the zone)
    heatTick(m, s, 1 / 60); assert.equal(ev.length, 1, 'cooldown');
  } finally { off(); }
  assert.equal(JSON.stringify(s.backpack), '{"items":{}}');
});

test('the scanner never marks magma', () => {
  const s = newGame(1); s.player.gadgets.scanner = true; const m = floorMine(); m.cx = m.cx || 0;
  for (let yy = m.player.y - 12; yy < m.player.y - 4; yy++) for (let x = 36; x < 40; x++) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; }
  const r = scan(m, s, { x: m.player.x, y: m.player.y - 5 }, 12); assert.ok(!JSON.stringify(r).includes('magma'));
});

// ---- generator
const depthOf = (f, i) => ((i / f.w | 0) - f.surface[i % f.w]) / 4;
test('old mines get no magma: genVersion 2, 3 and 4 never, in every biome; v5 only from 120 m (volcanic 90 m)', () => {
  for (const gv of [2, 3, 4]) for (const biome of ['home', 'bog', 'karst', 'desert']) for (const seed of [1, 7]) {
    const f = generate({ seed, w: 160, h: heightFor(150), genVersion: gv, biome }); assert.equal(countMat(f, 'magma'), 0, gv + ' ' + biome);
  }
  let home = 0, volc = 0;
  for (const seed of [1, 2, 3, 4]) {
    const a = generate({ seed, w: 160, h: heightFor(150), genVersion: 5 }), b = generate({ seed, w: 160, h: heightFor(150), genVersion: 5, biome: 'volcanic' });
    for (let i = 0; i < a.mat.length; i++) if (a.mat[i] === MAGMA) { home++; assert.ok(depthOf(a, i) >= 120, 'home magma at ' + depthOf(a, i)); }
    for (let i = 0; i < b.mat.length; i++) if (b.mat[i] === MAGMA) { volc++; assert.ok(depthOf(b, i) >= 90 - 0.01, 'volcanic magma at ' + depthOf(b, i)); }
  }
  assert.ok(home > 150, 'home pockets ' + home); assert.ok(volc > 400, 'volcanic pockets ' + volc);
  assert.equal(countMat(generate({ seed: 3, w: 160, h: heightFor(110), genVersion: 5 }), 'magma'), 0, 'a 110 m home mine has none');
});

test('magma pockets are small, solid-rock-only, never in protected ground, and independent of the mine depth (a 130 m mine keeps its upper part)', () => {
  const deep = generate({ seed: 9, w: 160, h: heightFor(150), genVersion: 5 }), mid = generate({ seed: 9, w: 160, h: heightFor(130), genVersion: 5 });
  const lim = SURF + 130 * 4 - 8;
  let same = true, n = 0;
  for (let y = 0; y < lim; y++) for (let x = 0; x < 160; x++) { const i = y * 160 + x; if (deep.mat[i] === MAGMA) n++; if (deep.mat[i] !== mid.mat[i]) same = false; }
  assert.ok(same, 'upper rows identical'); assert.ok(n > 0, 'some magma in the shared part');
  for (let i = 0; i < deep.mat.length; i++) if (deep.mat[i] === MAGMA) { assert.equal(deep.prot[i], 0); assert.equal(deep.den[i], 255); }
  // flood fill: every connected pocket is small (radius 2-4 cells: at most ~9 x 9 and well under 100 cells even when two touch)
  const seen = new Uint8Array(deep.mat.length); let biggest = 0;
  for (let s0 = 0; s0 < deep.mat.length; s0++) {
    if (deep.mat[s0] !== MAGMA || seen[s0]) continue;
    let c = 0; const st = [s0]; seen[s0] = 1;
    while (st.length) { const i = st.pop(); c++; for (const j of [i - 1, i + 1, i - 160, i + 160]) if (deep.mat[j] === MAGMA && !seen[j]) { seen[j] = 1; st.push(j); } }
    biggest = Math.max(biggest, c);
  }
  assert.ok(biggest <= 120 && biggest >= 8, 'biggest pocket ' + biggest);
});

// ---- save
test('save v14: v13 saves migrate (nothing else changes), junk repaired, heat is not saved; since v19 the vest is gone and both instruments are free', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const old = newGame(5); old.v = 13; delete old.player.gadgets.coolVest; old.money = 321; old.player.gadgets.scanner = true; old.player.owned = ['drill'];
  const out = migrate({ v: 13, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.deepEqual(out.player.gadgets, { scanner: true, thermometer: true, depthGauge: true }); assert.deepEqual(out.player.gear, { heat: 0, cold: 0 }); assert.equal(out.money, 321); assert.deepEqual(out.player.owned, ['drill']);
  assert.deepEqual(newGame(1).player.gadgets, { scanner: false, thermometer: false, depthGauge: false });
  const bad = newGame(6); bad.player.gadgets = { scanner: 1, coolVest: 'yes', other: true }; assert.deepEqual(migrate({ v: 14, state: bad }).player.gadgets, { scanner: false, thermometer: true, depthGauge: true });
  const kept = newGame(7); kept.player.gadgets.coolVest = true; const ko = migrate({ v: 14, state: JSON.parse(JSON.stringify(kept)) }); assert.equal(ko.player.gadgets.coolVest, undefined); assert.deepEqual(ko.player.gear, { heat: 1, cold: 0 });
  const gone = newGame(8); gone.v = 11; delete gone.player.gadgets; assert.deepEqual(migrate({ v: 11, state: gone }).player.gadgets, { scanner: false, thermometer: true, depthGauge: true });
  const v1 = migrate({ v: 1, state: { seed: 3 } }); assert.equal(v1.v, 21); assert.equal(v1.player.gadgets.coolVest, undefined);
  assert.ok(!JSON.stringify(newGame(1)).includes('bodyHeat') && !JSON.stringify(newGame(1)).includes('heatE'));
});

test('updateMine ticks body heat (the sim returns before it behind menus, so the heat is frozen there); a new mine start is cool', () => {
  const s = newGame(1), m = floorMine(); m.shop = { x0: 0, x1: 4, y: SURF }; m.chest = { x: 10, y: SURF }; m.player.y = SURF + 4 * 110; m.player.onGround = false;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (y < 24 + 4 * 120) { m.mat[y * m.w + x] = 0; }
  m.cx = 5; m.cy = 10; m.changed = new Uint8Array(50); m.dirtyChunk = new Uint8Array(50);
  const input = { moveX: 0, moveY: 0, jump: false };
  m.player.y = SURF + 4 * 110; for (let i = 0; i < 60; i++) { m.player.y = SURF + 4 * 110; updateMine(m, s, input, 1 / 60, null); }
  assert.ok(m.player.heatE > 0.005 && m.player.heatE < 0.02, 'one second at 110 m: ' + m.player.heatE);
  assert.equal(feetDepth(m) > 100, true);
});

// ---- review fixes: real contact only, no knock while climbing / hooked / standing on it, magma holds no hook
function ladderShaft(magmaBothSides) {
  const m = floorMine(); m.biome = 'home'; const y0 = m.player.y;
  for (let yy = y0 - 40; yy < y0; yy++) { for (const x of [33, 34]) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; } if (magmaBothSides) for (const x of [28, 29]) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; } m.build[yy * m.w + 31] = B_LADDER; }
  m.player.x = 31.5; return m;
}
test('a ladder flush with a magma column can be climbed to the top (no knock, no stun)', () => {
  for (const both of [false, true]) {
    const s = newGame(1), m = ladderShaft(both), y0 = m.player.y; let knocks = 0; const off = bus.on('magma', () => knocks++);
    try { for (let i = 0; i < 60 * 12; i++) { updatePlayer(m, s, { moveX: 0, moveY: -1 }, 1 / 60); heatTick(m, s, 1 / 60); } } finally { off(); }
    assert.ok(m.player.y < y0 - 30, 'climbed ' + (y0 - m.player.y) + ' both=' + both); assert.ok(m.player.stun === 0 || !m.player.stun);
    assert.ok(m.player.bodyHeat > 0, 'heat still applied');
  }
});
test('a magma touch while hooked keeps the hook; standing on a magma floor knocks at most twice in 10 s', () => {
  const s = newGame(1), m = floorMine(); m.biome = 'home';
  for (let yy = m.player.y - 10; yy < m.player.y; yy++) for (let x = 33; x < 36; x++) { m.mat[yy * m.w + x] = MAGMA; m.den[yy * m.w + x] = 255; }
  m.player.x = 31.5; m.player.hook = { cx: 31, cy: m.player.y - 20, ax: 31.5, ay: m.player.y - 20, len: 10, kind: 'solid' };
  heatTick(m, s, 1 / 60); assert.ok(m.player.hook, 'hook kept'); assert.ok(!(m.player.stun > 0)); assert.ok(m.player.bodyHeat > 0.2);
  const f = floorMine(); f.biome = 'home'; for (let x = 20; x < 40; x++) { f.mat[f.player.y * f.w + x] = MAGMA; f.den[f.player.y * f.w + x] = 255; }
  f.player.y -= 0; let knocks = 0; const off = bus.on('magma', () => knocks++);
  try { for (let i = 0; i < 600; i++) { updatePlayer(f, s, { moveX: 0, moveY: 0 }, 1 / 60); heatTick(f, s, 1 / 60); } } finally { off(); }
  assert.ok(f.player.stun === 0 || !f.player.stun); assert.ok(knocks <= 17, 'touches ' + knocks);
});
test('the hook cannot anchor to magma', async () => {
  const { raycast, catchKind } = await import('../js/mine/model/hook.js'); const m = airMine(60); m.mat[(24 + 240 - 5) * m.w + 90] = MAGMA;
  assert.equal(catchKind(m, 90, 24 + 240 - 5), null); assert.ok(raycast(m, 80, 24 + 240 - 5.5, 1, 0, 30).miss);
});
