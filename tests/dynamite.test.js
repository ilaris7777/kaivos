// Chunk T2: dynamite (blasting kit, sticks, fuse, crater, loot, structures, chain, knockback, upgrades, save v10).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { initChunks, sandStep } from '../js/mine/model/sand.js';
import { placeCharge, tickCharges, explode, blastRadius, blastYield, chargeSpot, chargesDelta, restoreCharges, refundCharges, fuseTicks } from '../js/mine/model/blast.js';
import { updateMine, getDelta, applyDelta } from '../js/mine/model/mine.js';
import { updatePlayer, blastImpulse } from '../js/mine/model/physics.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { TOOL_LINES, toolEffectOf } from '../js/shop/data/upgrades.js';
import { createInputCore } from '../js/shared/input/actions.js';
import { bus } from '../js/shared/bus.js';
import { tuning, TUNING_VERSION } from '../js/shared/dev/tuning.js';
import { createParticles } from '../js/mine/fx/particles.js';

const STEP = 1 / 60, R = 8;
const G = MAT_INDEX.granite, COAL = MAT_INDEX.coal, GOLD = MAT_INDEX.gold, GARNET = MAT_INDEX.garnet, GRAVEL = MAT_INDEX.gravel, BED = MAT_INDEX.bedrock;
/** Solid granite at ~40 m with a room (x < 60) to the left of a wall; the player stands at x = 56, the aimed wall face is at x = 60. */
function slab(seed = 777) {
  const w = 200, h = 240, surf = 20, base = surf + 4 * 40 + 6;
  const mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
  for (let y = base - 14; y < base; y++) for (let x = 0; x < 60; x++) mat[y * w + x] = 0;
  const mine = { w, h, seed, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(surf), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: 56, y: base, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, base };
  initChunks(mine);
  return mine;
}
const stateWith = (o = {}) => { const s = newGame(1); s.player.owned = ['dynamite']; s.storage.items.dynamite = 5; s.storage.items.wood = 0; Object.assign(s.player.upgrades, o.up || {}); return s; };
const chargeAt = (mine, x, y, fuse = 1) => { const c = { x, y, fuse }; mine.charges.push(c); return c; };
/** A charge in the open air of the room next to the wall, at chest height. */
const room = (mine) => ({ x: 58, y: mine.base - 5 });
const at = (m, x, y) => m.mat[y * m.w + x];
const events = (type) => { const a = []; const off = bus.on(type, (e) => a.push(e)); return { a, off }; };

test('shop: the kit costs 12 000 $, sticks 30 $ (5-pack 150 $); sticks need the kit and are never sold; placing takes them from storage first, then the backpack', () => {
  const s = newGame(1); s.money = 20000;
  assert.equal(E.TOOL_PRICES.dynamite, 12000); assert.equal(E.STICK_PRICE, 30); assert.equal(E.STICK_PRICE * E.STICKS_PER_PACK, 150);
  assert.equal(E.buySticks(s, 1).reason, 'noKit'); assert.equal(s.money, 20000);
  const b = E.buyTool(s, 'dynamite'); assert.ok(b.ok); assert.equal(s.money, 8000); assert.ok(E.ownsTool(s, 'dynamite')); assert.equal(s.player.hotbar[b.slot], 'dynamite');
  assert.equal(E.buyTool(s, 'dynamite').reason, 'owned');
  assert.ok(E.buySticks(s, 5).ok); assert.equal(s.money, 7850); assert.equal(E.stickCount(s), 5); assert.equal(s.storage.items.dynamite, 5);
  assert.equal(E.buySticks(s, 1000).reason, 'money');
  assert.equal(E.sell(s, 'storage', 'dynamite').sold, 0); assert.equal(E.sellAll(s, 'storage').sold, 0); assert.equal(E.stickCount(s), 5);   // not a mineral
  assert.equal(MATERIALS.length > 0 && Object.keys(E).includes('stickCount'), true);
  // storage first, then backpack
  s.backpack.items.dynamite = 2; s.storage.items.dynamite = 1;
  const m = slab(); m.charges = []; for (let k = 0; k < 3; k++) { placeAt(m, s, [0, 1, -1][k]); }
  assert.equal(s.storage.items.dynamite, 0); assert.equal(s.backpack.items.dynamite, 0);   // 1 from storage, then 2 from the backpack
});
/** Aim at the wall; k = 0, 1, -1 hit the face 0, 4 below, 4 above (reach is 6): charges sit more than 2 cells apart. */
function placeAt(mine, s, k = 0) { return placeCharge(mine, s, { x: 70, y: mine.base - 5 + 14 * k }); }

test('placing: a press puts a charge on the aimed rock face within 6 cells; at most 3 live; each costs one stick', () => {
  const mine = slab(), s = stateWith();
  const c = placeAt(mine, s);
  assert.ok(c); assert.equal(c.fuse, 210); assert.equal(fuseTicks(), 210); assert.equal(c.y, mine.base - 5);
  assert.equal(at(mine, c.x + 1, c.y), G, 'the charge sits in the open cell in front of the face'); assert.equal(at(mine, c.x, c.y), 0);
  assert.equal(E.stickCount(s), 4);
  assert.ok(placeAt(mine, s, 1)); assert.ok(placeAt(mine, s, -1));
  const log = events('toast'); const fourth = placeAt(mine, s, 0); log.off();
  assert.equal(fourth, null); assert.equal(mine.charges.length, 3); assert.equal(E.stickCount(s), 2); assert.deepEqual(log.a.map((e) => e.key), ['mine.chargeLimit']); assert.equal(log.a[0].vars.n, TOOLS.dynamite.blast.maxLive);
  // out of reach (player at 56, face at 60, aim far away on air) and no sticks
  const far = slab(); far.player.x = 20;
  const lg = events('toast'); assert.equal(placeCharge(far, stateWith(), { x: 30, y: far.base - 5 }), null); lg.off(); assert.deepEqual(lg.a.map((e) => e.key), ['mine.chargeNoFace']);
  const none = stateWith(); none.storage.items.dynamite = 0; const l2 = events('toast'); assert.equal(placeAt(slab(), none), null); l2.off(); assert.deepEqual(l2.a.map((e) => e.key), ['mine.noDynamite']);
  assert.ok(chargeSpot(mine, s, { x: 70, y: mine.base - 5 }));
});

test('the fuse is exactly 210 ticks: nothing at tick 209, the blast on tick 210', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  mine.charges.push({ x, y, fuse: 210 });
  const blasts = events('blast');
  for (let n = 1; n <= 209; n++) tickCharges(mine, s);
  assert.equal(blasts.a.length, 0); assert.equal(mine.charges.length, 1); assert.equal(mine.charges[0].fuse, 1);
  assert.equal(tickCharges(mine, s), 1); blasts.off();
  assert.equal(blasts.a.length, 1); assert.equal(mine.charges.length, 0);
});

test('the crater is a pressure-wave crater (B2): everything that changed lies within 1.6 r, the count matches, rock beside the charge is gone, and the wall behind is cut deeper than a circle of the same radius would', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine), before = mine.mat.slice();
  const c = chargeAt(mine, x, y); const r = explode(mine, s, c);
  const cx = x + 0.5, cy = y + 0.5;
  let changed = 0, far = 0, innerLeft = 0, circle = 0;
  for (let j = 0; j < mine.h; j++) for (let i = 0; i < mine.w; i++) {
    const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy), k = j * mine.w + i;
    if (before[k] && d <= R) circle++;
    if (mine.mat[k] !== before[k]) { changed++; if (d > 1.6 * R) far++; }
    if (before[k] && mine.mat[k] === G && d <= 3) innerLeft++;
  }
  assert.equal(far, 0, 'nothing beyond 1.6 r'); assert.equal(changed, r.cleared + r.rubble); assert.equal(innerLeft, 0, 'no granite survives within 3 cells');
  assert.ok(r.cleared + r.rubble > 40 && r.cleared + r.rubble < circle * 1.2, 'a crater of ' + (r.cleared + r.rubble) + ' cells vs a circle of ' + circle);
});

test('immune: bedrock, protected cells and beacons are untouched; s < 0.22 survives', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  for (let j = y - 2; j <= y + 2; j++) { mine.mat[j * mine.w + 62] = BED; }
  for (let j = y - 2; j <= y + 2; j++) { mine.prot[j * mine.w + 63] = 1; }
  mine.build[(y - 3) * mine.w + 57] = 4; mine.build[(y - 3) * mine.w + 58] = 4;     // beacon cells
  const hard = MATERIALS[MAT_INDEX.limestone], was = hard.hardness;
  mine.mat[(y + 3) * mine.w + 61] = MAT_INDEX.limestone;
  hard.hardness = 80;            // 7 * 1 / 80 < 0.22
  try { explode(mine, s, chargeAt(mine, x, y)); } finally { hard.hardness = was; }
  for (let j = y - 2; j <= y + 2; j++) { assert.equal(mine.mat[j * mine.w + 62], BED); assert.equal(mine.mat[j * mine.w + 63], G); }
  assert.equal(mine.build[(y - 3) * mine.w + 57], 4); assert.equal(mine.build[(y - 3) * mine.w + 58], 4);
  assert.equal(mine.mat[(y + 3) * mine.w + 61], MAT_INDEX.limestone, 'a cell a blast cannot break stays');
});

test('yield: ore and gems give 60 % into the backpack, filler gives nothing; Saanto raises it to 80 %', () => {
  const run = (up) => {
    const mine = slab(), s = stateWith({ up }), { x, y } = room(mine);
    for (let j = y - 2; j <= y; j++) for (let i = 60; i <= 61; i++) { mine.mat[j * mine.w + i] = COAL; }        // 6 coal cells
    mine.mat[(y + 1) * mine.w + 61] = GARNET; mine.den[(y + 1) * mine.w + 61] = 128;                              // half-dense gem
    const got = events('pickup'); explode(mine, s, chargeAt(mine, x, y)); got.off();
    return { s, got: got.a };
  };
  const a = run({}), per = (y, d = 255) => d / 255 * MATERIALS[y].yield;
  assert.ok(Math.abs(a.s.backpack.items[COAL] - 6 * per(COAL) * 0.6) < 0.01, 'coal ' + a.s.backpack.items[COAL]);
  assert.ok(Math.abs(a.s.backpack.items[GARNET] - per(GARNET, 128) * 0.6) < 0.01);
  assert.deepEqual(Object.keys(a.s.backpack.items).map(Number).sort((p, q) => p - q), [COAL, GARNET].sort((p, q) => p - q), 'granite (filler) gives nothing');
  assert.ok(a.got.length >= 2);
  const b = run({ blastYield: 5 });
  assert.ok(Math.abs(b.s.backpack.items[COAL] - 6 * per(COAL) * 0.8) < 0.01); assert.equal(blastYield(stateWith({ up: { blastYield: 5 } })), 0.6 + 0.04 * 5);
  assert.ok(Math.abs(blastYield(stateWith()) - 0.6) < 1e-9);
});

test('Säde: radius grows by 0.6 cells per level and the crater with it', () => {
  assert.equal(blastRadius(stateWith()), 8); assert.ok(Math.abs(blastRadius(stateWith({ up: { blastRadius: 5 } })) - 11) < 1e-9);
  const count = (up) => { const mine = slab(), s = stateWith({ up }), { x, y } = room(mine); const r = explode(mine, s, chargeAt(mine, x, y)); return r.cleared + r.rubble; };
  assert.ok(count({ blastRadius: 5 }) > count({}) * 1.3);
});

test('rubble: stone the wave only fractured (the outer part of the crater) turns to thin gravel and falls through the sand sim', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  const r = explode(mine, s, chargeAt(mine, x, y));
  assert.ok(r.rubble > 5, 'rubble cells ' + r.rubble);
  let gravel = 0, dg = 0, dc = 0, nc = 0;
  for (let i = 0; i < mine.mat.length; i++) {
    const d = Math.hypot(i % mine.w + 0.5 - (x + 0.5), ((i / mine.w) | 0) + 0.5 - (y + 0.5));
    if (mine.mat[i] === GRAVEL) { gravel++; dg += d; assert.equal(mine.den[i], Math.round(255 * TOOLS.dynamite.blast.rubbleDen), 'thin rubble'); }
    else if (mine.mat[i] === 0 && d > 0.5 && i % mine.w >= 60) { nc++; dc += d; }
  }
  assert.equal(gravel, r.rubble); assert.ok(dg / gravel > dc / nc, 'rubble lies farther out than the cleared rock: ' + (dg / gravel).toFixed(1) + ' vs ' + (dc / nc).toFixed(1));
  let moved = 0; for (let n = 0; n < 120; n++) moved += sandStep(mine);
  assert.ok(moved > 0, 'the avalanche moved ' + moved + ' cells'); assert.ok(moved < 6000 * 120);
  let still = 0; for (let n = 0; n < 400; n++) still += sandStep(mine); assert.ok(still < moved, 'it settles');
});

test('structures in the radius are destroyed and give 50 % of their wood back; ladders outside stay; beacons survive', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  s.mine.built = 10;
  for (let j = y - 4; j < y + 2; j++) mine.build[j * mine.w + 52] = 1;                // a 6-cell ladder (6/8 of 1 wood) at dx = -6
  for (let i = 50; i < 58; i++) mine.build[(y + 2) * mine.w + i] = 2;                 // a whole 8-cell platform (2 wood)
  for (let j = y - 4; j < y + 4; j++) mine.build[j * mine.w + 20] = 1;                // far ladder: outside
  const w0 = s.storage.items.wood; const log = events('pickup');
  const r = explode(mine, s, chargeAt(mine, x, y)); log.off();
  for (let j = y - 4; j < y + 2; j++) assert.equal(mine.build[j * mine.w + 52], 0);
  for (let j = y - 4; j < y + 4; j++) assert.equal(mine.build[j * mine.w + 20], 1);
  assert.ok(r.structs.platform >= 6 && r.structs.ladder === 6);
  assert.ok(Math.abs(s.storage.items.wood - w0 - r.wood) < 1e-9); assert.ok(r.wood > 0);
  // a whole ladder + a whole platform = 1 + 2 wood: half back = 1.5; cells at the very edge may fall outside the circle, so compare against the cell counts
  const expect = (r.structs.ladder / 8 * 1 + r.structs.platform / 8 * 2) * 0.5;
  assert.ok(Math.abs(r.wood - expect) < 0.011, r.wood + ' vs ' + expect);
  assert.ok(Math.abs(s.mine.built - (10 - expect * 2)) < 0.02, 'the wood spent on them is released from `built`');
  assert.ok(log.a.some((e) => e.id === 'wood'));
  // the beacon base on a wall cell column survives
  const m2 = slab(); m2.build[(y - 1) * m2.w + 56] = 4; explode(m2, stateWith(), chargeAt(m2, x, y)); assert.equal(m2.build[(y - 1) * m2.w + 56], 4);
});

test('trees in the radius are felled and give wood', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  mine.trees = [{ x: 55, y: y + 1 }, { x: 5, y: y + 1 }];
  const r = explode(mine, s, chargeAt(mine, x, y));
  assert.equal(r.trees, 1); assert.ok(mine.trees[0].cut); assert.ok(!mine.trees[1].cut); assert.equal(s.backpack.items.wood, 3);
});

test('chain reaction: a charge inside the radius goes off a few ticks after the first; one outside does not', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  const a = chargeAt(mine, x, y, 1), b = chargeAt(mine, x - 5, y, 200), far = chargeAt(mine, x - 40, y, 200);
  const blasts = events('blast');
  tickCharges(mine, s);                            // a blows
  assert.equal(blasts.a.length, 1); assert.ok(b.fuse <= 6 && b.fuse > 0); assert.equal(far.fuse, 199);
  for (let n = 0; n < 6; n++) tickCharges(mine, s);
  blasts.off();
  assert.equal(blasts.a.length, 2); assert.deepEqual(mine.charges, [far]);
  // three in a row ripple through
  const m3 = slab(); const s3 = stateWith(); const ps = [58, 52, 46].map((px) => chargeAt(m3, px, m3.base - 5, px === 58 ? 1 : 210)); const b3 = events('blast');
  for (let n = 0; n < 30; n++) tickCharges(m3, s3);
  b3.off(); assert.equal(b3.a.length, 3); assert.equal(m3.charges.length, 0);
});

test('blast impulse (B3): away from the blast, no stun, no damage; adds to momentum; capped at 85; zero beyond 1.5 r; rock shields', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  mine.player.x = x - 5; mine.player.y = mine.base;
  const r = explode(mine, s, chargeAt(mine, x, y));
  const p = mine.player;
  assert.ok(r.knocked); assert.ok(!p.stun, 'no stun'); assert.ok(p.vx < -10, 'thrown away from the blast: ' + p.vx); assert.ok(p.vy < -10, 'and up'); assert.ok(!p.onGround);
  assert.ok(Math.hypot(p.vx, p.vy) <= tuning.blastVCap + 1e-9);
  const x0 = p.x;
  updatePlayer(mine, s, { moveX: 1, moveY: 0, jump: false, crouch: false }, STEP);          // input works on the very next tick
  for (let n = 0; n < 5; n++) updatePlayer(mine, s, { moveX: 1, moveY: 0 }, STEP);
  assert.ok(p.x < x0, 'still flying away, but holding right already counts');
  // additive: a body already moving keeps its momentum; a blast on top is capped
  const m2 = slab(), s2 = stateWith(); m2.player.x = x - 5; m2.player.y = m2.base - 5; m2.player.vx = -30; m2.player.vy = 0; m2.player.onGround = false;
  const J2 = blastImpulse(m2, x + 0.5, y + 0.5, R, 0.42); assert.ok(J2 > 0 && m2.player.vx < -30 - 10, 'adds to the speed: ' + m2.player.vx);
  m2.player.vx = -80; m2.player.vy = 0; blastImpulse(m2, x + 0.5, y + 0.5, R, 0.95); assert.ok(Math.hypot(m2.player.vx, m2.player.vy) <= 85 + 1e-9, 'capped');
  // falloff: full inside 2.5 cells, zero at 1.5 r (12 cells), in between linear; more confinement pushes harder
  const J = (d, H = 0.42) => { const m = slab(); m.player.x = x + 0.5 - d; m.player.y = y + 0.5 + 4; m.player.vx = m.player.vy = 0; return blastImpulse(m, x + 0.5, y + 0.5, R, H); };
  assert.equal(J(2), J(0.8)); assert.ok(J(6) < J(2) && J(6) > 0); assert.equal(J(12.5), 0); assert.ok(J(3, 0.95) > J(3, 0.42));
  // rock in the line cuts it to 35 %
  const sh = slab(); sh.player.x = 38; sh.player.y = sh.base; for (let j = sh.base - 14; j < sh.base; j++) sh.mat[j * sh.w + 41] = G;
  const open = slab(); open.player.x = 38; open.player.y = open.base;
  const a = blastImpulse(open, 45, y + 0.5, R, 0.42), b = blastImpulse(sh, 45, y + 0.5, R, 0.42); assert.ok(a > 0 && Math.abs(b / a - 0.35) < 1e-6, 'shielded ' + b / a);
  // far away: untouched
  const far = slab(); far.player.x = 30; far.player.y = far.base; const rf = explode(far, stateWith(), chargeAt(far, 58, far.base - 5));
  assert.ok(!rf.knocked); assert.ok(!far.player.stun);
  // the hook stays attached; a ladder is let go
  const hk = slab(); hk.player.x = x - 5; hk.player.y = hk.base; hk.player.hook = { ax: x - 5, ay: hk.base - 30, len: 40 }; hk.player.climbing = true;
  blastImpulse(hk, x + 0.5, y + 0.5, R, 0.42); assert.ok(hk.player.hook); assert.equal(hk.player.climbing, false);
});

test('determinism: the same seed, charge and tick leave the same crater; another seed leaves different rubble', () => {
  const crater = (seed) => { const mine = slab(seed), s = stateWith(), { x, y } = room(mine); mine.tick = 123; explode(mine, s, chargeAt(mine, x, y)); return Array.from(mine.mat).join(','); };
  assert.equal(crater(777), crater(777)); assert.notEqual(crater(777), crater(778));
  const run = () => {   // through updateMine: click on the wall, then 210 ticks
    const mine = slab(5), s = stateWith(); s.player.hotbar[0] = 'dynamite'; s.player.sel = 0;
    const inp = (use) => ({ moveX: 0, moveY: 0, use, precise: true, aim: { x: 70, y: mine.base - 5 } });
    updateMine(mine, s, inp(true), STEP, null);
    for (let n = 0; n < 400; n++) updateMine(mine, s, inp(false), STEP, null);
    return { mat: Array.from(mine.mat).join(','), charges: mine.charges.length, sticks: E.stickCount(s), money: s.storage.items.wood };
  };
  const a = run(), b = run();
  assert.deepEqual(a, b); assert.equal(a.charges, 0); assert.equal(a.sticks, 4);
});

test('Shift + a press places once (edge, not repeated while held); a right-stick tap places along the facing', () => {
  const mine = slab(), s = stateWith(); s.player.hotbar[0] = 'dynamite'; s.player.sel = 0;
  const aim = { x: 70, y: mine.base - 5 };
  for (let n = 0; n < 30; n++) updateMine(mine, s, { moveX: 0, moveY: 0, use: true, precise: true, aim }, STEP, null);
  assert.equal(mine.charges.length, 1, 'held button: one charge'); assert.ok(mine.chargePreview && mine.chargePreview.r === 8);
  updateMine(mine, s, { moveX: 0, moveY: 0, use: false, precise: true, aim }, STEP, null);
  updateMine(mine, s, { moveX: 0, moveY: 0, use: true, precise: true, aim: { x: 70, y: mine.base + 9 } }, STEP, null);
  assert.equal(mine.charges.length, 2, 'a new press: the second');
  const m2 = slab(), s2 = stateWith(); s2.player.hotbar[0] = 'dynamite'; s2.player.sel = 0; m2.player.facing = 1;
  updateMine(m2, s2, { moveX: 0, moveY: 0, use: false, aim: null, tap: true }, STEP, null);
  assert.equal(m2.charges.length, 1); assert.ok(m2.charges[0].x >= 57 && m2.charges[0].x <= 59);
  // a gentle push then release: the tap carries the last stick aim and places that way (here upwards, not along the facing)
  const m3 = slab(), s3 = stateWith(); s3.player.hotbar[0] = 'dynamite'; s3.player.sel = 0; m3.player.facing = 1;
  updateMine(m3, s3, { moveX: 0, moveY: 0, use: false, aim: null, tap: true, tapAim: { x: 70, y: m3.base - 5 - 14 } }, STEP, null);
  assert.equal(m3.charges.length, 1); assert.ok(m3.charges[0].y <= m3.base - 5 - 3, 'placed along the remembered aim: ' + m3.charges[0].y);
  const ic = createInputCore({}); ic.touchTap({ x: 5, y: 6 }); assert.deepEqual(ic.frame().tapAim, { x: 5, y: 6 });
  // the input core hands the tap over once
  const c = createInputCore({}); c.touchTap(); assert.equal(c.frame().tap, true); assert.equal(c.frame().tap, false);
  c.touchTap(); c.setMode('ui'); assert.equal(c.frame().tap, false);
});

test('save v10: migration from v9 (stick count, upgrade keys), live charges saved with their fuse, junk repaired', () => {
  assert.equal(SAVE_VERSION, 21);
  const old = newGame(3); old.v = 9; delete old.player.upgrades.blastRadius; delete old.player.upgrades.blastYield; delete old.storage.items.dynamite; old.player.owned = ['drill']; old.money = 77;
  const out = migrate({ v: 9, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.equal(out.money, 77); assert.equal(out.storage.items.dynamite, 0); assert.equal(out.player.upgrades.blastRadius, 0); assert.equal(out.player.upgrades.blastYield, 0); assert.deepEqual(out.player.owned, ['drill']);
  const bad = newGame(3); bad.player.owned = ['dynamite', 'laser']; bad.storage.items.dynamite = -4.5; bad.player.upgrades.blastRadius = 99; bad.player.hotbar[7] = 'dynamite';
  const fixed = migrate({ v: 10, state: JSON.parse(JSON.stringify(bad)) });
  assert.deepEqual(fixed.player.owned, ['dynamite']); assert.equal(fixed.storage.items.dynamite, 0); assert.equal(fixed.player.upgrades.blastRadius, 15);   // the line now runs to 15 (50-level ladder)
   assert.equal(fixed.player.hotbar[7], 'dynamite');
  const unowned = newGame(3); unowned.player.hotbar[7] = 'dynamite'; assert.equal(migrate({ v: 10, state: unowned }).player.hotbar[7], null, 'a kit that is not owned leaves the bar');
});

test('save: live charges ride along in the mine delta with the remaining fuse; old entries load stuck or falling; junk is repaired', () => {
  const mine = slab(); mine.cx = mine.cx; chargeAt(mine, 58, mine.base - 5, 100); chargeAt(mine, 40, mine.base - 5, 7);
  const d = JSON.parse(JSON.stringify(getDelta(mine)));
  assert.deepEqual(d.charges, [{ x: 58, y: mine.base - 5, f: 100, n: 0 }, { x: 40, y: mine.base - 5, f: 7, n: 0 }], 'a bare hovering charge saves as before');
  const fresh = slab(); applyDelta(fresh, d);   // old-format entries in open air have no wall to hang on: they load as falling charges (B1)
  assert.deepEqual(fresh.charges.map((c) => [c.x, c.y, c.fuse, c.n, !!c.fly]), [[58, mine.base - 5, 100, 0, true], [40, mine.base - 5, 7, 0, true]], 'an old save without the counter loads with 0');
  const oldS = slab(); applyDelta(oldS, { ...d, charges: [{ x: 59, y: oldS.base - 5, f: 90, n: 4 }] });   // beside the wall: stuck on it, normal derived
  assert.deepEqual([oldS.charges[0].nx, oldS.charges[0].ny, !!oldS.charges[0].fly], [-1, 0, false]);
  restoreCharges(fresh, [{ x: -1, y: 3, f: 5 }, { x: 'a' }, null, { x: 3, y: 3, f: 99999 }, ...Array(5).fill({ x: 4, y: 4, f: 9 })]);
  assert.equal(fresh.charges.length, 3); assert.equal(fresh.charges[0].fuse, 210, 'a fuse is never longer than a new one');
  assert.equal(refundCharges(fresh, stateWith()), 3);
  const s = stateWith(); const m = slab(); chargeAt(m, 5, 5, 5); chargeAt(m, 6, 5, 5); refundCharges(m, s); assert.equal(s.storage.items.dynamite, 7); assert.equal(m.charges.length, 0);
});

test('upgrade lines: Säde and Saanto exist for the kit only, first 5 levels base 700 $ tier-3 cost formula, then the key-slot ladder to 15', () => {
  for (const [line, main] of [['blastRadius', 'iron'], ['blastYield', 'gold']]) {
    const d = TOOL_LINES[line]; assert.equal(d.tool, 'dynamite'); assert.equal(d.maxLevel, 15); assert.equal(d.base, 700); assert.equal(d.main, main);
    let sum = 0; for (let l = 0; l < 5; l++) sum += E.upgradeCost(line, l).money; assert.ok(Math.abs(sum - 12 * 700) < 40, 'five levels about 12 x base: ' + sum);
    assert.equal(E.upgradeCost(line, 15), null); assert.ok(E.upgradeCost(line, 5).slots.length === 1);
  }
  const s = newGame(1); s.money = 1e6; assert.equal(E.canBuyUpgrade(s, 'blastRadius').reason, 'notOwned'); assert.ok(!E.visibleLines(s).includes('blastRadius'));
  s.player.owned = ['dynamite']; assert.ok(E.visibleLines(s).includes('blastRadius') && E.visibleLines(s).includes('blastYield'));
  s.storage.items[MAT_INDEX.iron] = 500; assert.ok(E.buyUpgrade(s, 'blastRadius').ok); assert.equal(s.player.upgrades.blastRadius, 1);
  assert.equal(toolEffectOf('blastYield', 5).value, 80); assert.equal(toolEffectOf('blastYield', 0).value, 60);
  assert.ok(Math.abs(toolEffectOf('blastRadius', 5).value - 137.5) < 1e-9);
});

test('tuning sliders for the fuse, radius, blast impulse and speed cap exist (no stun slider any more); the blast burst is at most 60 particles', () => {
  for (const k of ['fuseTicks', 'blastRadius', 'blastJ', 'blastVCap']) assert.ok(typeof tuning[k] === 'number');
  assert.equal(tuning.blastStun, undefined); assert.equal(TUNING_VERSION, 4);
  const p = createParticles(); p.emitBlast(10, 10, 8, false); assert.ok(p.count <= 60 && p.count >= 30); const q = createParticles(); q.emitBlast(10, 10, 8, true); assert.ok(q.count <= 16);
  assert.equal(TOOLS.dynamite.kind, 'charge'); assert.equal(TOOLS.dynamite.power, 7);
});

test('fix 1: rubble gravel is thin, a blast never pays for itself in gravel (average well below the 30 $ stick)', () => {
  const val = (mine) => { let v = 0; for (let i = 0; i < mine.mat.length; i++) if (mine.mat[i] === GRAVEL) v += mine.den[i] / 255 * MATERIALS[GRAVEL].yield * MATERIALS[GRAVEL].price; return v; };
  let tot = 0, worst = 0; const N = 40;
  for (let k = 0; k < N; k++) {
    const mine = slab(1000 + k), s = stateWith(); const c = chargeAt(mine, 58 - (k % 3), mine.base - 5 - (k % 4)); c.n = k;
    // worst case: solid rock all around (no open room), then the real half-open room
    if (k % 2) for (let y = 0; y < mine.h; y++) for (let x = 0; x < mine.w; x++) { mine.mat[y * mine.w + x] = G; mine.den[y * mine.w + x] = 255; }
    explode(mine, s, c); const v = val(mine); tot += v; worst = Math.max(worst, v);
  }
  assert.ok(tot / N < 15, 'average gravel value per blast ' + (tot / N).toFixed(1)); assert.ok(worst < 30, 'worst ' + worst.toFixed(1));
});

test('fix 2: valuable stone (price >= 5: marble, slate, soapstone, bog oak) is loot at the blast yield and never rubble', () => {
  const MARBLE = MAT_INDEX.marble;
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  for (let j = y - 7; j <= y + 6; j++) for (let i = 60; i <= 66; i++) mine.mat[j * mine.w + i] = MARBLE;       // a marble wall, covers the outer ring too
  const r = explode(mine, s, chargeAt(mine, x, y));
  let marbleLeft = 0, gravelAt = 0; for (let j = y - 7; j <= y + 6; j++) for (let i = 60; i <= 66; i++) { const m = at(mine, i, j); if (m === MARBLE) marbleLeft++; if (m === GRAVEL) gravelAt++; }
  assert.equal(gravelAt, 0, 'marble does not turn to gravel'); assert.ok(r.gains.has(MARBLE)); assert.ok(s.backpack.items[MARBLE] > 0);
  assert.ok(Math.abs(s.backpack.items[MARBLE] - r.gains.get(MARBLE)) < 0.01);
  const g = events('pickup'); const m2 = slab(), s2 = stateWith(); mine.mat[0] = 0; explode(m2, s2, chargeAt(m2, x, y)); g.off();
  assert.equal(s2.backpack.items[MARBLE], undefined, 'plain granite still gives nothing');
});

test('fix 3: a second charge within 2 cells (Chebyshev) of a live one is refused with a toast and costs no stick', () => {
  const mine = slab(), s = stateWith();
  assert.ok(placeAt(mine, s, 0));
  const log = events('toast'); const again = placeAt(mine, s, 0); log.off();
  assert.equal(again, null); assert.equal(mine.charges.length, 1); assert.equal(E.stickCount(s), 4); assert.deepEqual(log.a.map((e) => e.key), ['mine.chargeNear']);
  assert.equal(placeCharge(mine, s, { x: 70, y: mine.base - 5 - 4 }), null, 'one cell above at the face is still near (dy 1-2)') ;
});

test('fix 6: loot fills the backpack most valuable stack first', () => {
  const mine = slab(), s = stateWith(), { x, y } = room(mine);
  for (let j = y - 2; j <= y; j++) for (let i = 60; i <= 61; i++) mine.mat[j * mine.w + i] = COAL;          // cheap and bulky
  mine.mat[(y + 1) * mine.w + 61] = GOLD;
  const order = []; const off = bus.on('pickup', (e) => order.push(e.mat));
  const r = explode(mine, s, chargeAt(mine, x, y)); off();
  const worth = (m) => MATERIALS[m].price * r.gains.get(m), want = [...r.gains.keys()].sort((a, b) => worth(b) - worth(a));
  assert.ok(want.length >= 2 && worth(want[0]) > worth(want[1]));
  assert.deepEqual(order.slice(0, want.length).map(String), want.map(String), 'pickups are reported most valuable first');
});

test('fix 7: a charge ray stops at the first solid cell: it cannot be placed through bedrock or protected ground', () => {
  const mine = slab(), s = stateWith(), y = mine.base - 5;
  for (let j = y - 3; j <= y + 3; j++) mine.mat[j * mine.w + 59] = BED;      // a bedrock curtain right in front of the wall
  assert.equal(chargeSpot(mine, s, { x: 70, y }), null); assert.equal(placeAt(mine, s), null); assert.equal(E.stickCount(s), 5);
  const m2 = slab(); for (let j = y - 3; j <= y + 3; j++) m2.prot[j * m2.w + 59] = 1; m2.mat[y * m2.w + 59] = G;
  assert.equal(chargeSpot(m2, stateWith(), { x: 70, y }), null, 'protected ground is solid for the ray too');
  assert.ok(chargeSpot(slab(), s, { x: 70, y }), 'plain rock still works');
});

test('fix 9: rubble is seeded from the saved charge (position + counter): same blast after a reload, different for another counter', () => {
  const crater = (mine) => Array.from(mine.mat).join(',');
  const a = slab(9), sa = stateWith(); placeAt(a, sa, 0); placeAt(a, sa, 1); assert.deepEqual(a.charges.map((c) => c.n), [1, 2]);
  const d = JSON.parse(JSON.stringify(getDelta(a))); assert.deepEqual(d.charges.map((c) => c.n), [1, 2]);
  const b = slab(9); applyDelta(b, d); assert.deepEqual(b.charges.map((c) => c.n), [1, 2]);
  a.tick = 5; b.tick = 99999;                               // the unsaved tick must not matter
  explode(a, sa, a.charges[0]); explode(b, stateWith(), b.charges[0]);
  assert.equal(crater(a), crater(b));
  const c1 = slab(9), c2 = slab(9), { x, y } = room(c1);
  explode(c1, stateWith(), { x, y, fuse: 1, n: 1 }); explode(c2, stateWith(), { x, y, fuse: 1, n: 2 });
  assert.notEqual(crater(c1), crater(c2));
  const nb = slab(9); applyDelta(nb, { ...d, charges: [{ x: 58, y: nb.base - 5, f: 50 }] }); assert.equal(nb.charges[0].n, 0, 'old save: counter 0');
  nb.chargeSeq = 0; applyDelta(nb, d); assert.equal(placeAt(nb, stateWith(), -1).n, 3, 'new placements continue after the restored counter');
});

test('shop: the 5-pack row sorts by its real price (5 x the stick price)', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../js/shop/ui/shopView.js', import.meta.url), 'utf8');
  assert.ok(/amount: sticks,/.test(src) && /name: t\('shop.stick.name'\)[^\n]*price, amount: sticks/.test(src), 'the row price is the pack price, not the single stick price');
  assert.equal(E.STICK_PRICE * E.STICKS_PER_PACK, 150);
});

test('fix 8: blasted ropes give whole ropes back (floor(cells / 40 * 0.5)); too few cells give none', () => {
  const run = (cols) => {
    const mine = slab(), s = stateWith(), { x, y } = room(mine);
    for (let i = 0; i < cols; i++) for (let j = y - 6; j <= y + 5; j++) mine.build[j * mine.w + 50 + i] = 3;
    const r = explode(mine, s, chargeAt(mine, x, y)); return { r, rope: s.storage.items.rope || 0 };
  };
  const few = run(1); assert.equal(few.rope, 0);
  const many = run(9); assert.ok(many.r.structs.rope >= 80, 'cells ' + many.r.structs.rope); assert.equal(many.rope, Math.floor(many.r.structs.rope / 40 * 0.5));
});
