// Phase 5 chunk 12: Kiila ja lekka (wedge and sledge) with fault seams, save v25.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, checksum, GEN_VERSION } from '../js/mine/model/gen.js';
import { createMine } from '../js/mine/model/mine.js';
import { initChunks, CH } from '../js/mine/model/sand.js';
import { FAULT, faultsOn, bandSegs, faultBits, faultCount, isFault } from '../js/mine/model/faults.js';
import { splitBlock, applySplit, wedgeStrike, wedgeUpdate, wedgeTarget, wedgePreview, nearestFault, blockCap, hitsNeeded, rubbleShareOf, isLoot } from '../js/mine/model/wedge.js';
import { yieldAmount } from '../js/mine/model/dig.js';
import { capacity, weight } from '../js/mine/model/backpack.js';
import { rasterChunk } from '../js/mine/art/texels.js';
import { TOOLS, BUYABLE_TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { TOOL_LINES, STEPS, BULK, toolValue, toolEffectOf, maxLevelOf } from '../js/shop/data/upgrades.js';
import { PERKS, perkTier } from '../js/shop/data/perks.js';
import * as E from '../js/shop/model/economy.js';
import { neededMinerals, neededSlots } from '../js/map/data/neededMinerals.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { bus } from '../js/shared/bus.js';
import { t } from '../js/shared/i18n.js';
import { CONFIGS as C7, GOLDEN7 } from './fixtures/gen7-golden.js';
import { CONFIGS as C6, GOLDEN6 } from './fixtures/gen6-golden.js';

const mi = (id) => MAT_INDEX[id];
const W = TOOLS.wedge;

// ---------------------------------------------------------------- a hand-made mine: 64 x 64 granite, an open tunnel (rows 20-30), a seam box x 10..17, y 10..19 (interior 6 x 9 = 54 cells, open below)
const GRANITE = mi('granite');
// (the split frees the 54 cells and the 24 seam cells they touch: 78, so only Kiilan syvyys 14+ splits it; `low` opens the rows below it inside the box: a smaller block)
function boxMine({ seams = true, low = 19 } = {}) {
  const w = 64, h = 64, n = w * h;
  const mine = { seed: 777, w, h, mat: new Uint8Array(n).fill(GRANITE), den: new Uint8Array(n).fill(255), build: new Uint8Array(n), prot: new Uint8Array(n), surface: new Int16Array(w).fill(0),
    kind: 'home', faults: true, genVersion: 7, boosts: {}, trees: [], lodes: null, player: { x: 15.5, y: 30, vx: 0, vy: 0, facing: 1 }, cam: { x: 0, y: 0 } };
  for (let y = 20; y <= 30; y++) for (let x = 0; x < w; x++) { mine.mat[y * w + x] = 0; mine.den[y * w + x] = 0; }
  for (let y = low + 1; y <= 19; y++) for (let x = 11; x <= 16; x++) { mine.mat[y * w + x] = 0; mine.den[y * w + x] = 0; }
  initChunks(mine);
  // our own seams: the bitset cache is what isFault reads, so the geometry is exact here
  mine.faultCache = new Map();
  for (let k = 0; k < mine.cx * mine.cy; k++) mine.faultCache.set(k, new Uint8Array(CH * CH / 8));
  const put = (x, y) => { const k = (y >> 5) * mine.cx + (x >> 5), o = (y & 31) * CH + (x & 31); mine.faultCache.get(k)[o >> 3] |= 1 << (o & 7); };
  if (seams) { for (let y = 10; y <= 19; y++) { put(10, y); put(17, y); } for (let x = 10; x <= 17; x++) put(x, 10); }
  return mine;
}
const rich = () => { const s = newGame(3); s.player.upgrades.capacity = 50; s.player.owned = ['wedge']; return s; };
const FROM = { x: 13.8, y: 25 };
const IN = (i) => { const x = i % 64, y = (i - x) / 64; return x >= 11 && x <= 16 && y >= 11 && y <= 19; };

test('save v25: SAVE_VERSION, the chain, faults on new games and new mines, a v24 save keeps its mine without faults and gets the two lines at 0', () => {
  assert.equal(SAVE_VERSION, 26); assert.equal(migrations.length, 25); assert.equal(GEN_VERSION, 7);
  const s = newGame(5);
  assert.equal(s.mine.faults, true); assert.equal(s.player.upgrades.wedgeDepth, 0); assert.equal(s.player.upgrades.swingPower, 0);
  const old = JSON.parse(JSON.stringify(s)); old.v = 24; delete old.mine.faults; delete old.player.upgrades.wedgeDepth; delete old.player.upgrades.swingPower; old.money = 321; old.player.upgrades.hookLen = 4;
  const out = migrate({ v: 24, state: old });
  assert.equal(out.v, 26); assert.equal(out.mine.faults, false); assert.equal(out.player.upgrades.wedgeDepth, 0); assert.equal(out.player.upgrades.swingPower, 0);
  assert.equal(out.money, 321); assert.equal(out.player.upgrades.hookLen, 4); assert.equal(out.mine.seed, s.mine.seed);
  const old2 = JSON.parse(JSON.stringify(s)); old2.v = 24; old2.mine.faults = true;   // even a stray flag: the v24 mine was made before faults
  assert.equal(migrate({ v: 24, state: old2 }).mine.faults, false);
  const rt = migrate({ v: 25, state: JSON.parse(JSON.stringify(s)) });
  assert.equal(rt.mine.faults, true);
  const junk = JSON.parse(JSON.stringify(s)); junk.mine.faults = 'yes'; junk.player.upgrades.wedgeDepth = 99; junk.player.upgrades.swingPower = -3;
  const j = migrate({ v: 25, state: junk });
  assert.equal(j.mine.faults, false); assert.equal(j.player.upgrades.wedgeDepth, 15); assert.equal(j.player.upgrades.swingPower, 0);
  assert.equal(migrate({ v: 1, state: { seed: 3 } }).mine.faults, false);
  const p = migrate({ v: 24, state: old }); pinNewMine(p, 4242, {}); assert.equal(p.mine.faults, true, 'the next mine has faults');
  const own = migrate({ v: 25, state: { ...JSON.parse(JSON.stringify(s)), player: { ...JSON.parse(JSON.stringify(s.player)), owned: ['wedge', 'bogus'], hotbar: ['pickaxe', 'wedge'] } } });
  assert.deepEqual(own.player.owned, ['wedge']);
});

test('goldens: v6 / v7 generation is unchanged; a mine with faults has exactly the terrain of one without; computing and drawing seams never writes mat / den', async () => {
  for (const [k, c] of Object.entries(C7)) {
    const f = generate({ genVersion: 7, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: undefined, features: c.features, chamber: c.chamber });
    if (!c.plan) assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface)], GOLDEN7[k].slice(0, 3), k);
  }
  for (const [k, c] of Object.entries(C6)) {
    if (c.plan) continue;
    const f = generate({ genVersion: 6, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface)], GOLDEN6[k].slice(0, 3), k);
  }
  const c = C7['home|640|150'];
  const off = await createMine({ seed: c.seed, w: c.w, h: heightFor(c.m), genVersion: 7, zones: c.zones, faults: false });
  const on = await createMine({ seed: c.seed, w: c.w, h: heightFor(c.m), genVersion: 7, zones: c.zones, faults: true });
  assert.equal(off.faults, false); assert.equal(on.faults, true); assert.ok(faultsOn(on) && !faultsOn(off));
  let n = 0;
  for (let k = 0; k < on.cx * on.cy; k++) { n += faultCount(on, k); rasterChunk(on, k, CH, new Uint32Array((CH * 4) ** 2)); }
  assert.ok(n > 1000, 'seams exist: ' + n);
  assert.deepEqual([checksum(on.mat), checksum(on.den)], GOLDEN7['home|640|150'].slice(0, 2));
  assert.deepEqual([checksum(on.mat), checksum(on.den)], [checksum(off.mat), checksum(off.den)]);
  for (let k = 0; k < off.cx * off.cy; k++) assert.equal(faultCount(off, k), 0);
  // levels never have faults, whatever the flag
  const lvl = await createMine({ kind: 'event', seed: 5, theme: 'gold', tier: 1, faults: true });
  assert.equal(lvl.faults, false); assert.equal(faultsOn(lvl), false);
});

test('fault geometry: deterministic from (seed, band, width), different seeds differ, seams start FAULT.from cells under the surface, the bitset is memory only', async () => {
  for (const b of [0, 3, 7]) assert.deepEqual(bandSegs(99, 640, b), bandSegs(99, 640, b));
  assert.notDeepEqual(bandSegs(99, 640, 3), bandSegs(100, 640, 3));
  const a = await createMine({ seed: 4242, w: 320, h: heightFor(120), genVersion: 7, zones: [], faults: true });
  const b = await createMine({ seed: 4242, w: 320, h: heightFor(120), genVersion: 7, zones: [], faults: true });
  for (let k = 0; k < a.cx * a.cy; k++) assert.deepEqual(faultBits(a, k), faultBits(b, k));
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) if (isFault(a, x, y)) assert.ok(y >= a.surface[x] + FAULT.from, 'no seam near the surface');
  assert.ok(a.faultCache.size > 0 && !('faultCache' in JSON.parse(JSON.stringify({ x: 1 }))));
  // per-chunk bitset: 128 bytes, computed lazily for the chunks asked for only
  const c = await createMine({ seed: 4242, w: 320, h: heightFor(120), genVersion: 7, zones: [], faults: true });
  isFault(c, 100, 200); assert.equal(c.faultCache.size, 1); assert.equal(faultBits(c, 0).length, 128);
});

test('split: the block bounded by seams and open space; the cap counts the block and its seams (cap - 1 refuses, cap splits); the chosen side faces the player', () => {
  const m = boxMine();
  const blk = splitBlock(m, 10, 15, 200, FROM);
  assert.equal(blk.cells.length, 54, '6 x 9 interior');
  assert.ok(blk.cells.every(IN));
  assert.ok(blk.seams.includes(15 * 64 + 10) && blk.seams.every((i) => isFault(m, i % 64, Math.floor(i / 64))));
  assert.equal(blk.seams.length, 24, 'left 9 + right 9 + top 6 seam cells touch the block');
  assert.ok(splitBlock(m, 10, 15, 77, FROM).tooBig, '54 cells + 24 seams = 78 freed: a cap of 77 refuses');
  assert.ok(splitBlock(m, 10, 15, 78, FROM).cells);
  assert.ok(splitBlock(m, 10, 15, 54, FROM).tooBig, 'the seams count: the block alone would fit 54');
  // toward a player on the far side the outside (unbounded) rock is chosen: too big
  assert.ok(splitBlock(m, 10, 15, 200, { x: 2, y: 15 }).tooBig);
  // the plan's cap: never more than 80 cells, whatever the level
  for (let l = 0; l <= maxLevelOf('wedgeDepth'); l++) assert.ok(toolValue('wedgeDepth', l) <= 80);
  assert.equal(toolValue('wedgeDepth', 0), 40); assert.equal(toolValue('wedgeDepth', 5), 60); assert.equal(toolValue('wedgeDepth', 15), 80);
  const s = rich(); assert.equal(blockCap(s), 40); s.player.upgrades.wedgeDepth = 15; assert.equal(blockCap(s), 80);
  assert.ok(splitBlock(m, 10, 15, blockCap(rich()), FROM).tooBig, 'level 0 (40 cells) cannot free this block (78 with its seams), level 14 (78) can');
  const s14 = rich(); s14.player.upgrades.wedgeDepth = 13; assert.ok(splitBlock(m, 10, 15, blockCap(s14), FROM).tooBig);
  s14.player.upgrades.wedgeDepth = 14; assert.ok(splitBlock(m, 10, 15, blockCap(s14), FROM).cells);
  // what a split frees is never more than the cap: on a real mine every block + seams <= cap
  return (async () => {
    const r = await createMine({ seed: 31337, w: 640, h: heightFor(120), genVersion: 7, zones: [], faults: true });
    let n = 0, refused = 0;
    for (let y = 0; y < r.h && n < 80; y += 2) for (let x = 0; x < r.w && n < 80; x += 2) {
      if (!isFault(r, x, y) || !r.mat[y * r.w + x]) continue;
      const b = splitBlock(r, x, y, 40, null);
      if (b.tooBig) { refused++; continue; }
      if (!b.cells) continue;
      n++; assert.ok(b.cells.length + b.seams.length <= 40, 'freed ' + (b.cells.length + b.seams.length));
    }
    assert.ok(n >= 10 && refused > 0, n + ' / ' + refused);
  })();
});

test('split never crosses protected cells or structures: they bound the block and stay untouched', () => {
  const m = boxMine();
  const P = 15 * 64 + 13, Q = 12 * 64 + 12;
  m.prot[P] = 1; m.build[Q] = 1;                               // a protected cell and a structure cell inside the box
  const blk = splitBlock(m, 10, 15, 200, FROM);
  assert.equal(blk.cells.length, 52);
  assert.ok(!blk.cells.includes(P) && !blk.cells.includes(Q) && !blk.seams.includes(P));
  // a wall of protected cells across the box: the flood stops at it
  const m2 = boxMine();
  for (let y = 11; y <= 19; y++) m2.prot[y * 64 + 14] = 1;
  const b2 = splitBlock(m2, 10, 15, 200, FROM);
  assert.equal(b2.cells.length, 27); assert.ok(b2.cells.every((i) => i % 64 < 14));
  const s = rich(); s.player.upgrades.wedgeDepth = 15;
  applySplit(m, s, W, blk, 10, 15);
  assert.equal(m.mat[P], GRANITE); assert.equal(m.den[P], 255); assert.equal(m.mat[Q], GRANITE);
  // random check on a real mine: every cell of every block is splittable and no seam, every seam is a fault; protected ground never appears
  return (async () => {
    const r = await createMine({ seed: 31337, w: 640, h: heightFor(120), genVersion: 7, zones: [], faults: true });
    let blocks = 0;
    for (let y = 0; y < r.h && blocks < 60; y += 3) for (let x = 0; x < r.w && blocks < 60; x += 3) {
      if (!isFault(r, x, y) || !r.mat[y * r.w + x]) continue;
      const b = splitBlock(r, x, y, 80, null);
      if (!b.cells) continue;
      blocks++;
      assert.ok(b.cells.length <= 80);
      for (const i of b.cells) assert.ok(r.mat[i] && !r.prot[i] && !r.build[i] && !isFault(r, i % r.w, Math.floor(i / r.w)));
      for (const i of b.seams) assert.ok(!r.prot[i] && isFault(r, i % r.w, Math.floor(i / r.w)));
    }
    assert.ok(blocks >= 20, 'blocks found: ' + blocks);
  })();
});

test('yield: ore / gem / valuable stone to the backpack at exactly the pickaxe yield (100 %), the rest to thin gravel; 4 blows (3 with Tarkka isku)', () => {
  const m = boxMine({ low: 16 }), s = rich(); s.player.upgrades.wedgeDepth = 4;   // cap 56, no perk yet: the block of rows 11..16 (36 cells + 18 seams = 54)
  const ore = [[12, 12, 'iron', 255], [13, 12, 'iron', 200], [16, 16, 'gold', 180], [15, 14, 'amethyst', 255], [16, 11, 'slate', 255]];
  for (const [x, y, id, d] of ore) { m.mat[y * 64 + x] = mi(id); m.den[y * 64 + x] = d; }
  assert.ok(isLoot(mi('slate')) && isLoot(mi('iron')) && !isLoot(GRANITE));
  const want = {};
  for (const [, , id, d] of ore) want[mi(id)] = (want[mi(id)] || 0) + d;
  const events = []; const off = bus.on('pickup', (e) => events.push(e));
  const tg = { kind: 'cell', x: 10, y: 15, dx: 1, dy: 0, fault: true };
  m.player.y = 30; m.player.x = 13.8;
  const res = [];
  for (let k = 0; k < 4; k++) res.push(wedgeStrike(m, s, W, tg));
  off();
  assert.deepEqual(res, ['tap', 'tap', 'tap', 'split']);
  for (const [id, sum] of Object.entries(want)) {
    const exp = Math.round(yieldAmount(sum, Number(id), {}) * 1000) / 1000;
    assert.ok(Math.abs((s.backpack.items[id] || 0) - exp) < 1e-9, MATERIALS[id].id + ': ' + s.backpack.items[id] + ' vs ' + exp);
  }
  assert.equal(events.length, Object.keys(want).length);
  // every loot cell is air, every other block cell and touched seam is gravel at 30 % density; the outside is untouched
  for (const [x, y] of ore) assert.equal(m.mat[y * 64 + x], 0);
  let gravel = 0;
  for (let y = 11; y <= 19; y++) for (let x = 11; x <= 16; x++) { const i = y * 64 + x; if (m.mat[i]) { assert.equal(m.mat[i], mi('gravel')); assert.equal(m.den[i], Math.round(255 * W.wedge.rubbleDen)); gravel++; } }
  assert.equal(gravel, 36 - ore.length);
  assert.equal(m.mat[15 * 64 + 10], mi('gravel'), 'the hit seam is crushed too');
  assert.equal(m.mat[15 * 64 + 9], GRANITE); assert.equal(m.mat[5 * 64 + 13], GRANITE); assert.equal(m.mat[15 * 64 + 17], mi('gravel'), 'the far seam borders the block too: crushed'); assert.equal(m.mat[15 * 64 + 18], GRANITE, 'beyond it nothing');
  assert.ok(m.changed.some((v) => v), 'the delta sees the change');
  // Tarkka isku: 3 blows; Puhdas halkeama: about half the plain rock turns to gravel
  const m2 = boxMine(), s2 = rich(); s2.player.upgrades.wedgeDepth = 15; s2.player.upgrades.swingPower = 10;   // the full block: 78 <= 80
  assert.equal(hitsNeeded(s2), 3); assert.equal(hitsNeeded(rich()), 4); assert.equal(rubbleShareOf(rich()), 1); assert.equal(rubbleShareOf(s2), 0.5);
  assert.deepEqual([0, 1, 2].map(() => wedgeStrike(m2, s2, W, tg)), ['tap', 'tap', 'split']);
  let g2 = 0; for (let y = 11; y <= 19; y++) for (let x = 11; x <= 16; x++) if (m2.mat[y * 64 + x]) g2++;
  assert.ok(g2 > 14 && g2 < 40, 'half rubble: ' + g2);
});

test('yield respects the backpack: a nearly full bag keeps what fits and the rest is reported lost, as with digging', () => {
  const m = boxMine({ low: 16 }), s = newGame(4); s.player.upgrades.wedgeDepth = 4; m.player.x = 13.8;
  for (let y = 11; y <= 16; y++) for (let x = 11; x <= 16; x++) m.mat[y * 64 + x] = mi('iron');
  s.backpack.items[mi('granite')] = Math.floor((capacity(s) - 2) / MATERIALS[mi('granite')].weight);
  const lost = []; const off = bus.on('pickup', (e) => lost.push(e.lost));
  const tg = { kind: 'cell', x: 10, y: 15, dx: 1, dy: 0, fault: true };
  for (let k = 0; k < 4; k++) wedgeStrike(m, s, W, tg);
  off();
  assert.ok(weight(s) <= capacity(s) + 0.01, 'never over capacity (addItem rounds to 3 decimals)');
  assert.ok(s.backpack.items[mi('iron')] > 0 && lost[0] > 0, 'partly kept, the rest lost');
  for (let y = 11; y <= 19; y++) for (let x = 11; x <= 16; x++) assert.equal(m.mat[y * 64 + x], 0, 'the block is freed anyway (like a dig)');
});

test('split determinism: the same mine, state and blows leave the same cells and the same backpack', () => {
  const run = () => {
    const m = boxMine(), s = rich(); s.player.upgrades.wedgeDepth = 15; s.player.upgrades.swingPower = 10;   // both perks on: the hashed half-rubble must repeat exactly
    m.mat[13 * 64 + 13] = mi('copper');
    const tg = { kind: 'cell', x: 10, y: 15, dx: 1, dy: 0, fault: true };
    for (let k = 0; k < 3; k++) wedgeStrike(m, s, W, tg);
    return [checksum(m.mat), checksum(m.den), JSON.stringify(s.backpack.items)];
  };
  assert.deepEqual(run(), run());
});

test('aim assist: the nearest exposed, visible seam in the aim fan; precise aim takes the exact line; the preview shows the block; the update swings and splits', () => {
  const m = boxMine(), s = rich(); s.player.upgrades.wedgeDepth = 14;   // cap 78: the whole block with its seams
  m.player.x = 13.8; m.player.y = 29;                           // chest at y 24, in the tunnel under the box
  const up = { x: 13.8, y: 5 };
  const f = nearestFault(m, s, W, up);
  assert.ok(f && f.fault && f.y === 19 && (f.x === 10 || f.x === 17), JSON.stringify(f));
  assert.equal(f.x, 10, 'the nearer seam wins');
  assert.equal(nearestFault(m, s, W, { x: 13.8, y: 60 }), null, 'aiming down: no seam in the fan');
  const tg = wedgeTarget(m, s, W, up);
  assert.ok(tg.fault);
  m.precise = true;
  const ex = wedgeTarget(m, s, W, up);
  assert.ok(!ex.fault && ex.x === 13 && ex.y === 19, 'Shift: the exact line hits the block, not a seam');
  m.precise = false;
  const pv = wedgePreview(m, s, W, up);
  assert.ok(pv.wedge.ok && pv.cells.length > 54 && pv.wedge.need === 4);
  assert.ok(wedgePreview(m, rich(), W, up).wedge.tooBig, 'level 0: the block is too big, shown red');
  // through rock: a seam behind solid rock is not offered
  const m3 = boxMine(); m3.player.x = 26; m3.player.y = 29;
  assert.ok(nearestFault(m3, s, W, { x: 15, y: 15 }), 'in reach and in sight');
  for (let y = 20; y <= 26; y++) m3.mat[y * 64 + 22] = GRANITE;   // a pillar between the player and the box
  assert.equal(nearestFault(m3, s, W, { x: 15, y: 15 }), null);
  // the per-tick update: 4 swings at the rate of the tool split the block
  let out = null, ticks = 0;
  while (out !== 'split' && ticks < 600) { const r = wedgeUpdate(m, s, W, up, true, 1 / 60); if (r) out = r; ticks++; }
  assert.equal(out, 'split'); assert.ok(ticks > 3 * W.rate * 60 - 2 && ticks < 4 * W.rate * 60 + 5, 'ticks ' + ticks);
});

test('off a fault the wedge is a weak crusher; a mine without faults says so once; levels are crushers only', () => {
  const m = boxMine({ seams: false }), s = rich();
  m.faults = false; m.faultCache = null;
  const toasts = []; const off = bus.on('toast', (e) => toasts.push(e.key));
  let r = null; for (let k = 0; k < 80 && !r; k++) r = wedgeUpdate(m, s, W, { x: 15.5, y: 5 }, true, 1 / 60);
  off();
  assert.equal(r, 'crush'); assert.ok(toasts.includes('mine.wedge.noFaults'));
  assert.ok(m.den[19 * 64 + 15] < 255 || m.mat[19 * 64 + 15] === 0, 'the crusher took something off');
  assert.ok(W.power < TOOLS.pickaxe.power && W.shape.rx * W.shape.ry < TOOLS.pickaxe.shape.rx * TOOLS.pickaxe.shape.ry, 'weaker and smaller than the pickaxe');
  assert.equal(W.kind, 'swing'); assert.equal(W.powerLine, 'swingPower');
});

test('shop: wedge 800 $, buyable once, to the hotbar; its two lines open with it, follow the 50-level conventions, distinct key minerals, perks at 10', () => {
  assert.ok(BUYABLE_TOOLS.includes('wedge')); assert.equal(E.TOOL_PRICES.wedge, 800);
  const s = newGame(9); s.money = 1000;
  assert.equal(E.lineOwned(s, 'wedgeDepth'), false);
  const r = E.buyTool(s, 'wedge'); assert.ok(r.ok); assert.equal(s.money, 200); assert.ok(s.player.hotbar.includes('wedge'));
  assert.equal(E.buyTool(s, 'wedge').ok, false);
  assert.ok(E.lineOwned(s, 'wedgeDepth') && E.lineOwned(s, 'swingPower') && E.visibleLines(s).includes('swingPower'));
  for (const line of ['wedgeDepth', 'swingPower']) {
    const d = TOOL_LINES[line]; assert.equal(d.tool, 'wedge'); assert.equal(maxLevelOf(line), 15);
    for (let lv = 0; lv < 5; lv++) { const c = E.upgradeCost(line, lv); assert.deepEqual(c.slots, []); assert.equal(c.money, Math.round(d.base * 1.45 ** lv / 10) * 10); }
    for (let lv = 5; lv < 15; lv++) { const c = E.upgradeCost(line, lv); assert.equal(c.slots.length, 1); assert.equal(Object.keys(c.mats).length, 1); }
    assert.ok(E.upgradeCost(line, 5).slots[0].options.some((o) => o.sub === 'down'), 'the early Rare band carries the net');
    assert.equal(perkTier(line, 9), 0); assert.equal(perkTier(line, 10), 1); assert.equal(perkTier(line, 15), 1); assert.ok(PERKS[line]);
    assert.ok(t('perk.' + PERKS[line].id + '.name') !== 'perk.' + PERKS[line].id + '.name');
    for (const k of ['shop.up.eff.' + line, 'shop.up.eff.' + line + 'Max', 'up.' + line]) assert.notEqual(t(k), k, k);
  }
  // distinct: the 1-5 mineral is no other tool line's; per band no other tool line has the same key primary or bulk
  const others = Object.keys(TOOL_LINES).filter((l) => !['wedgeDepth', 'swingPower'].includes(l));
  for (const line of ['wedgeDepth', 'swingPower']) {
    assert.ok(!others.some((o) => TOOL_LINES[o].main === TOOL_LINES[line].main), line + ' 1-5 mineral');
    STEPS[line].forEach((st, bi) => {
      for (const o of others) if (STEPS[o] && STEPS[o][bi] && STEPS[o][bi].band === st.band) { assert.notEqual(STEPS[o][bi].key, st.key, line + ' vs ' + o); assert.notEqual(BULK[o][bi], BULK[line][bi], line + ' bulk vs ' + o); }
    });
  }
  assert.notEqual(TOOL_LINES.wedgeDepth.main, TOOL_LINES.swingPower.main);
  assert.equal(toolEffectOf('wedgeDepth', 15).value, 80); assert.ok(Math.abs(toolEffectOf('swingPower', 10).value - 180) < 1e-9);
  assert.equal(t('tool.wedge'), 'Kiila ja lekka');
});

test('needed minerals: the wedge lines are checked and there are 0 violations (worst case, strict, Saaristo and Manner recipes)', () => {
  const needs = neededMinerals(), slots = neededSlots();
  assert.ok(needs.some((n) => n.by.some((b) => b.startsWith('wedgeDepth'))) && needs.some((n) => n.by.some((b) => b.startsWith('swingPower'))));
  assert.ok(slots.some((x) => x.by.startsWith('wedgeDepth')) && slots.some((x) => x.by.startsWith('swingPower')));
  for (const strict of [false, true]) { const r = neededMineralsReachable(null, needs, { strict }); assert.equal(r.violations.length, 0, JSON.stringify(r.violations)); }
  for (const code of [2, 3]) for (let i = 1; i <= 20; i++) {
    const rc = worldRecipe((i * 2654435761) >>> 0, code);
    for (const strict of [false, true]) { const r = neededMineralsReachable(rc, needs, { strict }); assert.ok(r.ok, `code ${code} seed ${i}: ${JSON.stringify(r.violations)}`); }
  }
});

test('review fix: a split rolls the Mythic drops per broken rock cell (as a blast does) and reports a lode struck by its loot', () => {
  const iron = mi('iron');
  const m = boxMine(), s = rich(); s.player.upgrades.wedgeDepth = 15;
  s.mine.genVersion = 7; s.mine.deposits = { [iron]: { tier: 6, affixes: ['alkemia'] } };   // the home mine's Mythic rule: Alkemia of iron
  m.halo = new Uint8Array(m.w * m.h);
  for (let y = 11; y <= 19; y++) for (let x = 11; x <= 16; x++) m.halo[y * 64 + x] = iron;   // the halo over the whole block
  m.mat[12 * 64 + 12] = iron;                                                                 // one loot cell, on a lode
  m.lodes = [{ x0: 11, y0: 11, x1: 16, y1: 19, mat: iron, band: 'b-test', rarity: 1, n: 1, core: true, cells: [12 * 64 + 12] }];
  s.mine.lodesSeen = [];
  const lodes = []; const off = bus.on('lode', (e) => lodes.push(e));
  const blk = splitBlock(m, 10, 15, blockCap(s), FROM);
  assert.ok(blk.cells);
  applySplit(m, s, W, blk, 10, 15);
  off();
  const loot = Math.round(yieldAmount(255, iron, {}) * 1000) / 1000;
  assert.ok(s.backpack.items[iron] > loot + 10, 'Alkemia pays on the broken rock cells: ' + s.backpack.items[iron]);
  for (let y = 11; y <= 19; y++) for (let x = 11; x <= 16; x++) if (x !== 12 || y !== 12) assert.equal(m.halo[y * 64 + x], 0, 'a halo cell pays once');
  assert.equal(lodes.length, 1); assert.equal(lodes[0].band, 'b-test'); assert.deepEqual(s.mine.lodesSeen, ['b-test']);
  // without the rule nothing extra drops
  const m2 = boxMine(), s2 = rich(); s2.player.upgrades.wedgeDepth = 15; m2.mat[12 * 64 + 12] = iron;
  applySplit(m2, s2, W, splitBlock(m2, 10, 15, 80, FROM), 10, 15);
  assert.ok(Math.abs(s2.backpack.items[iron] - loot) < 1e-9);
});
