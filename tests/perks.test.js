// Chunk U3: milestone perks (plan tyokalutasot50 section 4). One test per perk: the hooked number at tier 0 / I / max, the deterministic crit roll,
// no effect below level 10, retroactivity for an old save, and the one-time "Uusi erikoiskyky" toast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { critRoll, toolShape, reachOf, bladeMul, forHitCells, digUpdate, energyTick, findTarget, hitCell, toolRate, rhythmMul } from '../js/mine/model/dig.js';
import { addItem, capacity, pouchSize, freeWeight, isRarePlus, weight } from '../js/mine/model/backpack.js';
import { explode, rubbleShare, gemYield, blastYield } from '../js/mine/model/blast.js';
import { fireHook } from '../js/mine/model/hook.js';
import { createFog, isSeen } from '../js/mine/model/fog.js';
import { tryScan, markerCount } from '../js/mine/model/scanner.js';
import { updateElevator, callMulOf, elevSpeedOf } from '../js/mine/model/elevator.js';
import { placeElevator } from '../js/mine/model/elevatorBuild.js';
import { newGame } from '../js/shared/state.js';
import { PERKS, perkTier, perkValue, perkValueAt } from '../js/shop/data/perks.js';
import { newPerkTiers, announcePerks } from '../js/shop/model/perkToast.js';
import { bus } from '../js/shared/bus.js';
import { assistReach } from '../js/mine/model/aimassist.js';
import { takeFromStorage } from '../js/shop/model/economy.js';

const STEP = 1 / 60, G = MAT_INDEX.granite;
const withUp = (up = {}, extra = {}) => { const s = newGame(1); Object.assign(s.player.upgrades, up); Object.assign(s.player, extra); return s; };
/** Solid granite at ~40 m with a room (x < 60) to the left; the player stands in the room, the aimed wall face is at x = 60. */
function slab(seed = 777, matId = G) {
  const w = 200, h = 240, surf = 20, base = surf + 4 * 40 + 6;
  const mat = new Uint8Array(w * h).fill(matId), den = new Uint8Array(w * h).fill(255);
  for (let y = base - 14; y < base; y++) for (let x = 0; x < 60; x++) mat[y * w + x] = 0;
  const mine = { w, h, seed, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(surf), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: 56, y: base, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, base };
  initChunks(mine);
  return mine;
}
/** Keep the wall in reach as the tunnel grows (the player is not simulated here). */
const follow = (m) => { const row = Math.floor(m.player.y - 5); let x = 56; while (x < m.w - 1 && !m.mat[row * m.w + x]) x++; m.player.x = x - 3.5; };
const aimAt = (m) => ({ x: 61.5, y: m.player.y - 5 });
const events = (type) => { const a = []; const off = bus.on(type, (e) => a.push(e)); return { a, off }; };

test('table: tiers by level 10/20/30/40/50, none below 10, capped by the line and by the tiers it has', () => {
  for (const line of Object.keys(PERKS)) {
    assert.equal(perkTier(line, 9), 0, line); assert.equal(perkValueAt(line, 9), 0, line);
    assert.equal(perkTier(line, 10), 1, line);
    assert.equal(perkValueAt(line, 10), PERKS[line].v[0], line);
  }
  assert.equal(perkTier('pickPower', 50), 5); assert.equal(perkTier('shovelSpeed', 30), 3); assert.equal(perkTier('hammerTank', 25), 2);
  assert.deepEqual(PERKS.pickPower.v, [0.02, 0.03, 0.045, 0.06, 0.075]);
});

test('Murtoisku: x2 hit chance 2 / 3 / 4.5 / 6 / 7.5 %, rolled with hash32 (deterministic), nothing below level 10', () => {
  const rate = (up) => { const m = slab(), s = withUp(up); let n = 0; for (let k = 0; k < 40000; k++) if (critRoll(m, s, TOOLS.pickaxe, 60 + (k % 7), 100 + (k % 5))) n++; return n / 40000; };
  assert.equal(rate({ pickPower: 9 }), 0);
  for (const [lv, p] of [[10, 0.02], [20, 0.03], [30, 0.045], [40, 0.06], [50, 0.075]]) assert.ok(Math.abs(rate({ pickPower: lv }) - p) < 0.006, `L${lv}: ${rate({ pickPower: lv })} vs ${p}`);
  // deterministic: the same (seed, cell, hit counter) sequence gives the same rolls; another mine seed gives another sequence; no Math.random
  const seq = (seed) => { const m = slab(seed), s = withUp({ pickPower: 50 }); return Array.from({ length: 400 }, (_, k) => critRoll(m, s, TOOLS.pickaxe, 61, 100 + (k % 3))).join(''); };
  assert.equal(seq(5), seq(5)); assert.notEqual(seq(5), seq(6));
  const real = Math.random; Math.random = () => { throw new Error('Math.random'); }; try { seq(5); } finally { Math.random = real; }
  assert.equal(critRoll(slab(), withUp({ pickPower: 50 }), TOOLS.drill, 61, 100), false, 'only the pickaxe');
  // a crit hit removes x2 the density of a normal hit (below the 1.6 strength cap)
  const hit = (crit) => {
    const m = slab(), s = withUp({ pickPower: 10 });
    let k = 0; for (;; k++) { const t = slab(); t.hitSeq = k; if (critRoll(t, s, TOOLS.pickaxe, 60, m.base - 5) === crit) break; }
    m.hitSeq = k; hitCell(m, s, TOOLS.pickaxe, 60, m.base - 5, 1, 0);
    return 255 - m.den[(m.base - 5) * m.w + 60];
  };
  const normal = hit(false), crit = hit(true);
  assert.ok(crit > normal * 1.9 && crit <= normal * 2.1, `crit ${crit} vs ${normal}`);
});

test('Rytmi: from the 4th unbroken hit the swing interval is x(1 - c); a miss, a pause or a tool change resets', () => {
  const run = (lv, script) => {
    const m = slab(), s = withUp({ pickSpeed: lv }), out = [], off = bus.on('dig', () => out.push(m.digCd));
    for (const step of script) { const tool = step.tool || 'pickaxe'; for (let i = 0; i < step.n; i++) { follow(m); digUpdate(m, s, tool, step.aim === null ? null : aimAt(m), step.use !== false, STEP); } }
    off(); return { out, iv: toolRate(TOOLS.pickaxe, s) };
  };
  const hits = [{ n: 400 }];
  for (const [lv, c] of [[9, 0], [10, 0.015], [30, 0.035], [50, 0.055]]) {
    const { out, iv } = run(lv, hits);
    assert.ok(out.length >= 6, 'hits ' + out.length);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(out[k] - iv) < 1e-9, `hit ${k + 1} is at the base interval`);
    for (let k = 3; k < out.length; k++) assert.ok(Math.abs(out[k] - iv * (1 - c)) < 1e-9, `L${lv} hit ${k + 1}: ${out[k]} vs ${iv * (1 - c)}`);
  }
  // a pause > 0.6 s, selecting another tool, and a swing at nothing each break the chain: the next hits start at the base interval again
  const m = slab(), s = withUp({ pickSpeed: 50 });
  const warm = () => { for (let i = 0; i < 60; i++) { follow(m); digUpdate(m, s, 'pickaxe', aimAt(m), true, STEP); } return m.player.rhythm && m.player.rhythm.n; };
  assert.ok(warm() >= 4); assert.ok(rhythmMul(m.player, TOOLS.pickaxe, s) < 1);
  for (let i = 0; i < 20; i++) digUpdate(m, s, 'pickaxe', aimAt(m), false, STEP);   // 0.33 s idle: still unbroken (the interval is ~0.1 s)
  for (let i = 0; i < 60; i++) digUpdate(m, s, 'pickaxe', aimAt(m), false, STEP);   // > 0.6 s idle
  assert.equal(m.player.rhythm, null, 'pause resets'); assert.equal(rhythmMul(m.player, TOOLS.pickaxe, s), 1);
  warm(); digUpdate(m, s, 'shovel', aimAt(m), false, STEP); assert.equal(m.player.rhythm, null, 'tool change resets');
  warm(); m.player.x = 30; for (let i = 0; i < 3; i++) digUpdate(m, s, 'pickaxe', { x: 0.5, y: m.player.y - 5 }, true, STEP); assert.equal(m.player.rhythm, null, 'a swing at nothing resets');
});

test('Jalokivitasku: Rare+ minerals get 3 / 4.5 / 6 / 7.5 / 9 % of the capacity extra; others and level 9 get none', () => {
  const rare = MATERIALS.findIndex((x) => x.rarity === 'Rare'), common = MAT_INDEX.granite, unc = MATERIALS.findIndex((x) => x.rarity === 'Uncommon');
  assert.ok(isRarePlus(rare) && isRarePlus(String(rare)) && !isRarePlus(common) && !isRarePlus(unc) && !isRarePlus('wood'));
  for (const [lv, p] of [[9, 0], [10, 0.03], [20, 0.045], [30, 0.06], [40, 0.075], [50, 0.09]]) {
    const s = withUp({ capacity: lv }), cap = capacity(s);
    assert.ok(Math.abs(pouchSize(s) - cap * p) < 1e-9, `L${lv} pouch`);
    addItem(s, common, 10000);                                                   // fill the bag with rock
    assert.ok(Math.abs(weight(s) - cap) < 0.01, 'bag full: ' + weight(s));
    assert.ok(addItem(s, unc, 5) < 0.01, 'Uncommon does not fit');
    const got = addItem(s, rare, 10000), w = got * MATERIALS[rare].weight;
    assert.ok(Math.abs(w - cap * p) < 0.01, `L${lv}: the pouch holds ${w} of ${cap * p}`);
    assert.ok(freeWeight(s, rare) < 0.01 && freeWeight(s) === 0);
  }
});

test('Pitkä kärki also lengthens the smart-aim reach; Jalokivitasku also applies when taking minerals back from the storage (no duplicates)', () => {
  const J = TOOLS.jackhammer;
  assert.equal(assistReach(J, withUp({ hammerWidth: 9 })), assistReach(J) ); assert.equal(assistReach(J, withUp({ hammerWidth: 10 })), assistReach(J) + 1); assert.equal(assistReach(TOOLS.drill, withUp({ hammerWidth: 15 })), assistReach(TOOLS.drill));
  const rare = MATERIALS.findIndex((x) => x.rarity === 'Rare'), common = MAT_INDEX.granite;
  const s = withUp({ capacity: 30 }), cap = capacity(s), pouch = pouchSize(s);
  s.storage.items[common] = 10000; s.storage.items[rare] = 10000;
  const before = (s.storage.items[common] + s.storage.items[rare]);
  takeFromStorage(s);
  const inBag = (s.backpack.items[common] || 0) + (s.backpack.items[rare] || 0), left = s.storage.items[common] + s.storage.items[rare];
  assert.ok(Math.abs(inBag + left - before) < 1e-6, 'nothing lost or duplicated');
  assert.ok(Math.abs(weight(s) - (cap + pouch)) < 0.02, 'the bag is full including the pouch: ' + weight(s) + ' of ' + (cap + pouch));
  assert.ok((s.backpack.items[rare] || 0) * MATERIALS[rare].weight >= pouch - 0.02, 'the rare mineral sits in the pouch');
  assert.ok(weight(s) > cap + 0.5, 'the pouch above the capacity is used');
  const u = withUp({ capacity: 9 }); u.storage.items[rare] = 10000; takeFromStorage(u); assert.ok(weight(u) <= capacity(u) + 1e-6, 'without the perk the capacity is the limit');
});

test('Kauha: the shovel scoop is x(1 + 8 / 16 / 24 %) taller from level 10 / 20 / 30; other tools unchanged', () => {
  const ry = (lv) => toolShape(TOOLS.shovel, withUp({ shovelSpeed: lv })).ry;
  assert.equal(ry(9), 5); assert.ok(Math.abs(ry(10) - 5.4) < 1e-9); assert.ok(Math.abs(ry(20) - 5.8) < 1e-9); assert.ok(Math.abs(ry(30) - 6.2) < 1e-9);
  assert.equal(toolShape(TOOLS.pickaxe, withUp({ shovelSpeed: 30 })).ry, TOOLS.pickaxe.shape.ry);
  const cells = (lv) => { const m = slab(1, MAT_INDEX.soil), s = withUp({ shovelSpeed: lv }); let n = 0; forHitCells(m, s, TOOLS.shovel, 61, m.base - 5, 1, 0, () => n++); return n; };
  assert.ok(cells(30) > cells(9), 'more cells in one scoop');
});

test('Kylmä terä: drill strength +2 / 4 / 6 / 8 / 10 % while heat < 20 %, none when hotter or below level 10', () => {
  const D = TOOLS.drill;
  const centre = (lv, heat) => { const m = slab(), s = withUp({ drillBlade: lv }); m.player.heat = heat; let v = 0; forHitCells(m, s, D, 60, m.base - 5, 1, 0, (i, x, y, mm, st) => { if (x === 60 && y === m.base - 5) v = st; }); return v; };
  const base = centre(9, 0);
  assert.ok(base > 0 && centre(9, 0.1) === base);
  for (const [lv, p] of [[10, 0.02], [20, 0.04], [30, 0.06], [40, 0.08], [50, 0.10]]) {
    assert.ok(Math.abs(centre(lv, 0.1) / centre(lv, 0.5) - (1 + p)) < 1e-9, `L${lv} cold`);
  }
  const m = slab(), s = withUp({ drillBlade: 50 }); m.player.heat = 0.19; assert.ok(bladeMul(m, s, D) > 1); m.player.heat = 0.2; assert.equal(bladeMul(m, s, D), 1);
  assert.equal(bladeMul(m, s, TOOLS.pickaxe), 1);
});

test('Hätäjäähdytys: a jammed drill cools x1.5 from level 10 (jam 4.3 -> 3.0 s)', () => {
  const jamSeconds = (lv) => { const m = slab(), s = withUp({ drillCool: lv }); m.player.heat = 1; m.player.jam = true; m.player.restT = 0; let n = 0; while (m.player.jam && n < 2000) { energyTick(m, s, 'drill', false, STEP); n++; } return n * STEP; };
  assert.ok(Math.abs(jamSeconds(0) - 4.3) < 0.05, 'base ' + jamSeconds(0));
  assert.ok(Math.abs(jamSeconds(9) - 4.3) < 0.05);
  assert.ok(Math.abs(jamSeconds(10) - 3.0) < 0.05, 'tier I ' + jamSeconds(10));
  assert.ok(Math.abs(jamSeconds(15) - 3.0) < 0.05);
});

test('Tasainen syöttö: the empty-tank sputter interval 0.40 -> 0.30 (level 10) -> 0.22 s (level 20)', () => {
  const sputterIv = (lv) => {
    const m = slab(), s = withUp({ hammerTank: lv }), J = TOOLS.jackhammer; let iv = null; const off = bus.on('dig', () => { if (iv == null) iv = m.digCd; });
    m.player.air = 0; m.player.sputter = true; m.player.restT = 0;
    for (let i = 0; i < 20 && iv == null; i++) digUpdate(m, s, 'jackhammer', aimAt(m), true, STEP);
    off(); return iv;
  };
  assert.equal(sputterIv(0), 0.4); assert.equal(sputterIv(9), 0.4); assert.equal(sputterIv(10), 0.3); assert.equal(sputterIv(19), 0.3); assert.equal(sputterIv(20), 0.22); assert.equal(sputterIv(25), 0.22);
});

test('Pitkä kärki: the jackhammer reaches 10 cells instead of 9 from hammerWidth 10; the drill is unchanged', () => {
  const J = TOOLS.jackhammer;
  assert.equal(reachOf(J, withUp({ hammerWidth: 9 })), 9); assert.equal(reachOf(J, withUp({ hammerWidth: 10 })), 10); assert.equal(reachOf(J, withUp({ hammerWidth: 15 })), 10);
  assert.equal(reachOf(TOOLS.drill, withUp({ hammerWidth: 15 })), TOOLS.drill.reach);
  const m = slab(); m.precise = true; m.player.x = 50.5;                       // wall face 9.5 cells away along the aim
  const aim = aimAt(m);
  assert.equal(findTarget(m, withUp({ hammerWidth: 9 }), J, aim.x, aim.y), null);
  const t = findTarget(m, withUp({ hammerWidth: 10 }), J, aim.x, aim.y); assert.ok(t && t.kind === 'cell' && t.x === 60);
});

test('Siisti räjähdys: the share of fractured stone that turns to gravel 55 -> 30 % from blastRadius 10; crater size is the radius line only', () => {
  assert.equal(rubbleShare(withUp({ blastRadius: 9 })), 0.55); assert.equal(rubbleShare(withUp({ blastRadius: 10 })), 0.3); assert.equal(rubbleShare(withUp()), 0.55);
  const frac = (lv) => {
    let r = 0, c = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = slab(seed), s = withUp({ blastRadius: lv }); s.player.owned = ['dynamite'];
      const res = explode(m, s, { x: 58, y: m.base - 5, fuse: 1, n: seed }); r += res.rubble; c += res.cleared;
    }
    return r / (r + c);
  };
  const a = frac(9), b = frac(10);
  assert.ok(a > 0 && b < a * 0.75, `rubble share of the crater ${a} -> ${b}`);
});

test('Ehjät kiteet: blast gems give 100 % from blastYield 10, ore keeps the line share', () => {
  const run = (lv) => {
    const m = slab(), s = withUp({ blastYield: lv });
    const GARNET = MAT_INDEX.garnet, COAL = MAT_INDEX.coal;
    for (let j = m.base - 7; j <= m.base - 6; j++) for (let i = 60; i <= 61; i++) m.mat[j * m.w + i] = COAL;
    for (let j = m.base - 4; j <= m.base - 3; j++) for (let i = 60; i <= 61; i++) m.mat[j * m.w + i] = GARNET;
    explode(m, s, { x: 58, y: m.base - 5, fuse: 1, n: 1 });
    return { gem: (s.backpack.items[GARNET] || 0) / (4 * MATERIALS[GARNET].yield), ore: (s.backpack.items[COAL] || 0) / (4 * MATERIALS[COAL].yield), frac: blastYield(s), s };
  };
  const a = run(9), b = run(10);
  assert.ok(Math.abs(a.gem - a.frac) < 0.01 && Math.abs(a.ore - a.frac) < 0.01, 'level 9: both at the line share');
  assert.ok(Math.abs(b.gem - 1) < 0.01, 'gems 100 %: ' + b.gem);
  assert.ok(Math.abs(b.ore - b.frac) < 0.01 && b.frac < 1, 'ore stays at ' + b.frac + ': ' + b.ore);
  assert.equal(gemYield(withUp({ blastYield: 9 }), 0.85), 0.85); assert.equal(gemYield(withUp({ blastYield: 10 }), 0.85), 1);
});

test('Valokoukku: a hook catch reveals fog in radius 6 instead of 2 from hookLen 10', () => {
  const run = (lv) => {
    const m = slab(); createFog(m); m.player.y = m.base; m.player.x = 40.5;
    const s = withUp({ hookLen: lv }); s.player.owned = ['hook'];
    const res = fireHook(m, s, { x: 61.5, y: m.base - 5.5 }, false);
    assert.equal(res, 'hit');
    const ax = m.player.hook.ax, ay = m.player.hook.ay;
    return { near: isSeen(m, ax + 3, ay), far: isSeen(m, ax + 5.5, ay), close: isSeen(m, ax, ay) };
  };
  const a = run(9), b = run(10);
  assert.equal(a.close, true); assert.equal(a.near, false); assert.equal(b.near, true); assert.equal(b.far, true);
});

test('Lisämerkit: 6 markers per ping instead of 4 from scanRange 10', () => {
  assert.equal(markerCount(withUp({ scanRange: 9 })), 4); assert.equal(markerCount(withUp({ scanRange: 10 })), 6);
  const ping = (lv) => {
    const m = slab(); const s = withUp({ scanRange: lv }); s.player.gadgets.scanner = true;
    for (let k = 0; k < 8; k++) { const cx = 20 + (k % 4) * 13, cy = 20 + Math.floor(k / 4) * 13; for (let y = cy; y < cy + 3; y++) for (let x = cx; x < cx + 3; x++) m.mat[y * m.w + x] = MAT_INDEX.gold; }
    m.player.x = 40; m.player.y = 42;
    const r = tryScan(m, s); return r.markers.length;
  };
  assert.equal(ping(0), 4); assert.equal(ping(9), 4); assert.equal(ping(10), 6);
});

test('Pikakutsu: an empty called cabin moves x2 from elevSpeed 10; a rider keeps the line speed', () => {
  const SURF = 10, w = 160, h = 260, mat = new Uint8Array(w * h), den = new Uint8Array(w * h);
  const build = () => {
    for (let y = SURF; y < h; y++) for (let x = 0; x < w; x++) { mat[y * w + x] = MAT_INDEX.soil; den[y * w + x] = 255; }
    const m = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [],
      shop: { x0: 72, x1: 88, y: SURF }, chest: { x: 94, y: SURF }, player: { x: 34.5, y: SURF, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, tick: 0 };
    initChunks(m);
    for (let y = SURF; y <= 150; y++) for (let x = 28; x <= 32; x++) { m.mat[y * w + x] = 0; m.den[y * w + x] = 0; }
    const s = newGame(1); s.player.elevator.owned = 1; s.storage.items.wood = 200; assert.ok(placeElevator(m, s, { x: 30.5, y: SURF }));
    return { m, s };
  };
  assert.equal(callMulOf(withUp({ elevSpeed: 9 })), 1); assert.equal(callMulOf(withUp({ elevSpeed: 10 })), 2);
  const travel = (mul, rider) => {
    const { m } = build(), el = m.elevator;
    if (rider) { m.player.x = 30.5; m.player.y = el.y; updateElevator(m, STEP, [{ type: 'drive', dir: 1 }], 20, mul); }   // standing on the cabin floor
    else { m.player.x = 60; m.player.y = SURF; for (let i = 0; i < 60; i++) updateElevator(m, STEP, i ? [] : [{ type: 'call', y: 140 }], 20, mul); return el.y - SURF; }
    const y0 = el.y; for (let i = 0; i < 59; i++) { m.player.x = 30.5; m.player.y = el.y; updateElevator(m, STEP, [{ type: 'drive', dir: 1 }], 20, mul); } return el.y - y0 + (y0 - SURF);
  };
  assert.ok(Math.abs(travel(1, false) - 20) < 0.5, 'call at 5 m/s: ' + travel(1, false));
  assert.ok(Math.abs(travel(2, false) - 40) < 0.5, 'call at x2: ' + travel(2, false));
  assert.ok(Math.abs(travel(2, true) - travel(1, true)) < 0.1, 'a rider is not faster: ' + travel(2, true));
  assert.equal(elevSpeedOf(withUp({ elevSpeed: 10 })), 40);
});

test('retroactive: an old save with lines at level >= 10 has the perks on load, nothing stored; below 10 nothing', () => {
  const old = withUp({ pickPower: 15, capacity: 15, shovelSpeed: 12, pickSpeed: 9 });
  const loaded = JSON.parse(JSON.stringify(old));
  assert.equal(JSON.stringify(loaded).includes('perk'), false, 'no perk field in the save');
  assert.equal(perkValue(loaded, 'pickPower'), 0.02); assert.equal(perkValue(loaded, 'capacity'), 0.03); assert.equal(perkValue(loaded, 'shovelSpeed'), 0.08);
  assert.equal(perkValue(loaded, 'pickSpeed'), 0); assert.equal(perkValue(newGame(1), 'pickPower'), 0);
  assert.ok(pouchSize(loaded) > 0 && pouchSize(newGame(1)) === 0);
});

test('toast: "Uusi erikoiskyky" once per tier: on first load of an old save, on purchase, never again after a reload', () => {
  const mem = {}; const m = { get: (k, d) => (mem[k] !== undefined ? mem[k] : d), set: (k, v) => { mem[k] = v; } };
  const s = withUp({ pickPower: 15, pickSpeed: 12, capacity: 10, shovelSpeed: 3 }), seen = [];
  const emit = (key, vars) => seen.push(key + ':' + vars.name + ':' + vars.tier);
  announcePerks(s, emit, m);
  assert.deepEqual(seen.sort(), ['toast.perkNew:Jalokivitasku:I', 'toast.perkNew:Murtoisku:I', 'toast.perkNew:Rytmi:I'].sort());
  seen.length = 0; announcePerks(s, emit, m); assert.deepEqual(seen, [], 'a reload shows nothing');
  s.player.upgrades.pickPower = 20; announcePerks(s, emit, m); assert.deepEqual(seen, ['toast.perkNew:Murtoisku:II']);
  seen.length = 0; announcePerks(s, emit, m); assert.deepEqual(seen, []);
  assert.deepEqual(newPerkTiers(newGame(1), m.get, m.set), []);
});
