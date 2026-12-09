// Elevator (Hissi): kit purchase, placement rules, rails, cabin movement / carrying / call, refunds, save v13, determinism, blast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { initChunks, sandStep } from '../js/mine/model/sand.js';
import { updateMine } from '../js/mine/model/mine.js';
import { updatePlayer, blocked, onClimbable } from '../js/mine/model/physics.js';
import { updateElevator, isRiding, nearElevator, callElevator, gatherRequests, sanitizeElevator, restoreElevator, ELEV, B_SHAFT } from '../js/mine/model/elevator.js';
import { planElevator, placeElevator, removeShaft } from '../js/mine/model/elevatorBuild.js';
import { place, B_LADDER } from '../js/mine/model/build.js';
import { explode } from '../js/mine/model/blast.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { bus } from '../js/shared/bus.js';
import t from '../js/shared/text/fi.js';

const SOIL = MAT_INDEX.soil, SAND = MAT_INDEX.sand, G = MAT_INDEX.granite;
const SURF = 10;
/** Flat world: sky above row SURF, soil below. Shop / chest are far to the right of the test shaft at x = 30. */
function world(w = 160, h = 260) {
  const mat = new Uint8Array(w * h), den = new Uint8Array(w * h);
  for (let y = SURF; y < h; y++) for (let x = 0; x < w; x++) { mat[y * w + x] = SOIL; den[y * w + x] = 255; }
  const mine = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [],
    shop: { x0: 72, x1: 88, y: SURF }, chest: { x: 94, y: SURF }, player: { x: 30.5, y: SURF, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, tick: 0 };
  initChunks(mine);
  return mine;
}
const air = (m, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { m.mat[y * m.w + x] = 0; m.den[y * m.w + x] = 0; } };
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, crouch: false, jumpHeld: false, ...o });
const loaded = (state) => { state.player.elevator.owned = 1; state.storage.items.wood = 100; return state; };
/** A built shaft at centre column cx, dug down to row `to`, kit owned. */
function shaft(cx = 30, to = 60, h = 260) {
  const m = world(160, h), s = loaded(newGame(1));
  air(m, cx - 2, SURF, cx + 2, to);
  m.player.x = cx + 4.5;
  assert.ok(placeElevator(m, s, { x: cx + 0.5, y: SURF }), 'placed');
  return { m, s };
}
const toasts = () => { const l = []; const off = bus.on('toast', (p) => l.push(p.key)); return { l, off }; };

test('kit: 1 500 $ + 15 iron + 10 copper, one per mine, bought in Tavarat', () => {
  assert.deepEqual(E.ELEVATOR_PRICE, { money: 1500, iron: 15, copper: 10 });
  const s = newGame(1); s.money = 5000;
  assert.equal(E.buyElevator(s).reason, 'mats');
  s.storage.items[MAT_INDEX.iron] = 14; s.storage.items[MAT_INDEX.copper] = 10;
  assert.equal(E.canBuyElevator(s).ok, false);
  s.backpack.items[MAT_INDEX.iron] = 1;                                   // backpack counts too
  s.money = 1499; assert.equal(E.buyElevator(s).reason, 'money');
  s.money = 1600; const r = E.buyElevator(s);
  assert.ok(r.ok); assert.equal(s.money, 100); assert.equal(s.player.elevator.owned, 1);
  assert.equal(E.haveItem(s, MAT_INDEX.iron), 0); assert.equal(E.haveItem(s, MAT_INDEX.copper), 0);
  s.money = 9999; assert.equal(E.buyElevator(s).reason, 'max');
  assert.ok(t['shop.goods.elevator'] && t['ui.ctx.elevator'] === 'Kutsu hissi' && t['build.elevator'] === 'Hissi');
});

test('placement: needs the kit, a 5-wide hole from the surface, aimed at the surface; rails auto-lay to the first solid cell', () => {
  const m = world(), s = newGame(1); s.storage.items.wood = 100;
  m.player.x = 34.5;
  const aim = { x: 30.5, y: SURF - 0.5 };
  assert.equal(planElevator(m, s, aim).reason, 'hole');                   // nothing dug yet
  air(m, 28, SURF, 32, 30);
  const g = planElevator(m, s, aim);
  assert.equal(g.ok, true); assert.equal(g.reason, 'kit'); assert.equal(g.afford, false);   // no kit yet
  const T = toasts(); assert.equal(placeElevator(m, s, aim), false); assert.deepEqual(T.l, ['mine.noElevator']); T.off();
  s.player.elevator.owned = 1;
  const g2 = planElevator(m, s, aim);
  assert.equal(g2.afford, true); assert.equal(g2.top, SURF); assert.equal(g2.bot, 30);
  assert.equal(g2.cells.length / 2, 5 * 21);                              // rows 10..30 x 5 columns
  assert.equal(g2.cost.wood, 5.25);                                       // 2 wood per 2 m: 21 rows = 5.25 wood
  const wood0 = s.storage.items.wood;
  assert.ok(placeElevator(m, s, aim));
  assert.deepEqual(m.elevator, { x: 30, top: SURF, bot: 30, y: SURF }); assert.equal(s.mine.elevator, m.elevator);
  assert.equal(s.storage.items.wood, Math.round((wood0 - 5.25) * 100) / 100); assert.equal(s.mine.built, 5.25);
  for (let y = SURF; y <= 30; y++) for (let x = 28; x <= 32; x++) assert.equal(m.build[y * m.w + x], B_SHAFT);
  assert.equal(m.build[31 * m.w + 30], 0); assert.equal(m.build[SURF * m.w + 27], 0);
});

test('placement: not underground, not over the shop / chest / museum / a tree, not with too little wood, rows must be 2 m', () => {
  const s = loaded(newGame(1));
  // underground aim
  let m = world(); air(m, 28, SURF, 32, 40); m.player.x = 34.5; m.player.y = 30;
  assert.equal(planElevator(m, s, { x: 30.5, y: 30.5 }).reason, 'surface');
  // short hole
  m = world(); air(m, 28, SURF, 32, SURF + 5); m.player.x = 34.5;
  assert.equal(planElevator(m, s, { x: 30.5, y: SURF }).reason, 'hole');
  // shop / chest
  m = world(); air(m, 72, SURF, 76, 40); m.player.x = 78.5;
  assert.equal(planElevator(m, s, { x: 74.5, y: SURF }).reason, 'shop');
  m = world(); air(m, 92, SURF, 96, 40); m.player.x = 98.5;
  assert.equal(planElevator(m, s, { x: 94.5, y: SURF }).reason, 'shop');
  // museum (left of the shop): its site is 3 cells left of the shop's flat ground
  m = world(); const ms = m.museumSite = { x0: 46, x1: 62, cx: 54, y: SURF, low: SURF, posts: [] };
  air(m, 50, SURF, 54, 40); m.player.x = 57.5;
  assert.equal(planElevator(m, s, { x: 52.5, y: SURF }).reason, 'museum'); assert.equal(ms.x0, 46);
  // a tree beside the station
  m = world(); air(m, 28, SURF, 32, 40); m.player.x = 34.5; m.trees = [{ x: 27, y: SURF }];
  assert.equal(planElevator(m, s, { x: 30.5, y: SURF }).reason, 'tree');
  m.trees[0].cut = true; assert.equal(planElevator(m, s, { x: 30.5, y: SURF }).ok, true);
  // wood
  m = world(); air(m, 28, SURF, 32, 40); m.player.x = 34.5; s.storage.items.wood = 3;
  const g = planElevator(m, s, { x: 30.5, y: SURF }); assert.equal(g.reason, 'wood'); assert.equal(g.afford, false);
  const T = toasts(); assert.equal(placeElevator(m, s, { x: 30.5, y: SURF }), false); assert.deepEqual(T.l, ['mine.noMaterials']); T.off();
  assert.equal(m.elevator || null, null);
  // all the Finnish texts exist
  for (const k of ['mine.noElevator', 'mine.elevatorSurface', 'mine.elevatorHole', 'mine.elevatorShop', 'mine.elevatorMuseum', 'mine.elevatorTree', 'mine.elevatorExists', 'mine.elevatorDone', 'mine.shaftBlocked', 'mine.elevatorSqueeze', 'mine.shaftBusy']) assert.ok(t[k], k);
});

test('shaft stops at the first solid cell in any of the 5 columns, and building again at the bottom extends it after digging further', () => {
  const s = loaded(newGame(1)), m = world();
  air(m, 28, SURF, 32, 50); m.mat[40 * m.w + 32] = G;                      // one rock cell in the last column
  m.player.x = 34.5;
  const aim = { x: 30.5, y: SURF };
  assert.ok(placeElevator(m, s, aim)); assert.equal(m.elevator.bot, 39);
  const T = toasts(); assert.equal(placeElevator(m, s, aim), false); assert.deepEqual(T.l, ['mine.elevatorDone']); T.off();   // nothing to add yet
  m.mat[40 * m.w + 32] = 0;                                              // dig it out
  const wood = s.storage.items.wood;
  const g = planElevator(m, s, aim);
  assert.equal(g.extend, true); assert.equal(g.cells.length / 2, 5 * 11); assert.equal(g.cost.wood, 2.75);   // rows 40..50 only
  assert.ok(placeElevator(m, s, aim));
  assert.equal(m.elevator.bot, 50); assert.equal(s.storage.items.wood, Math.round((wood - 2.75) * 100) / 100); assert.equal(s.mine.built, 10.25);
  // a second kit cannot exist, and the aim must be at the existing shaft
  assert.equal(planElevator(m, s, { x: 40.5, y: SURF }).reason, 'exists');
});

test('rails are climbable like a ladder, and ladders / platforms / ropes cannot overlap the shaft', () => {
  const { m, s } = shaft();
  assert.equal(onClimbable(m, 30.5, 30), true);
  m.player.x = 30.5; m.player.y = 30; m.player.onGround = true;
  const p = m.player;
  for (let i = 0; i < 20; i++) updatePlayer(m, s, IN({ moveY: -1 }), 1 / 60);
  assert.ok(p.climbing && p.y < 30 - 3, 'climbs up the rails');
  const up = p.y;
  for (let i = 0; i < 30; i++) updatePlayer(m, s, IN({ moveY: 1 }), 1 / 60);
  assert.ok(p.y > up, 'and down');
  // a ladder column inside the shaft: every cell is taken
  s.storage.items.wood = 50; m.player.x = 38.5; m.player.y = 40;
  assert.equal(place(m, s, 'ladder', 30, 35, false), false);
  assert.equal(place(m, s, 'platform', 30, 35), false);
  assert.equal(place(m, s, 'rope', 30, 35), false);
  assert.equal(m.build[35 * m.w + 30], B_SHAFT);
  air(m, 34, 30, 34, 50);   // next to the shaft is fine (a dug column)
  assert.equal(place(m, s, 'ladder', 34, 35, false), true); assert.equal(m.build[35 * m.w + 34], B_LADDER);
  // and a shaft cannot be laid over an existing ladder
  const m2 = world(), s2 = loaded(newGame(1)); air(m2, 28, SURF, 32, 40); m2.build[20 * m2.w + 31] = B_LADDER; m2.player.x = 34.5;
  assert.equal(placeElevator(m2, s2, { x: 30.5, y: SURF }), true); assert.equal(m2.elevator.bot, 19);
});

/** Drive: hold `dir` for `sec` seconds at `hz` through the real update order (cabin first, then the player). */
function driveFor(m, s, dir, sec, hz = 60, check) {
  const dt = 1 / hz, n = Math.round(sec * hz);
  for (let i = 0; i < n; i++) { updateMine(m, s, IN({ moveY: dir }), dt); if (check) check(i); }
}

test('cabin: 5 m/s = 20 cells/s both ways, clamped to the shaft, deterministic', () => {
  const { m } = shaft(30, 60);
  const el = m.elevator; assert.equal(el.y, SURF);
  const reqDown = [{ type: 'drive', dir: 1 }];
  for (let i = 0; i < 60; i++) updateElevator(m, 1 / 60, reqDown);
  assert.ok(Math.abs(el.y - (SURF + 20)) < 1e-6, 'one second = 20 cells, got ' + el.y);
  for (let i = 0; i < 30; i++) updateElevator(m, 1 / 30, [{ type: 'drive', dir: -1 }]);
  assert.ok(Math.abs(el.y - SURF) < 1e-6, 'back up (at 30 Hz) to the top, got ' + el.y);
  for (let i = 0; i < 300; i++) updateElevator(m, 1 / 60, reqDown);
  assert.equal(el.y, 60);                                                // bot: never past the rails
  for (let i = 0; i < 300; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: -1 }]);
  assert.equal(el.y, SURF);
  // same inputs, same result (no clock, no random): two runs agree bit for bit at every frame rate
  for (const hz of [30, 60, 144]) {
    const a = shaft(30, 60).m, b = shaft(30, 60).m, ya = [], yb = [];
    for (let i = 0; i < hz * 2; i++) { const r = i % 7 === 0 ? [{ type: 'drive', dir: 1 }] : i % 11 === 0 ? [{ type: 'call', y: 40 }] : []; updateElevator(a, 1 / hz, r); updateElevator(b, 1 / hz, r); ya.push(a.elevator.y); yb.push(b.elevator.y); }
    assert.deepEqual(ya, yb);
  }
});

test('cabin stops at rock, at sand and with the player\'s head in the way; "Kuilu tukossa" toast', () => {
  let { m } = shaft(30, 60);
  m.mat[40 * m.w + 31] = G;                                              // rock reappears in the shaft (a column of the floor's path)
  const T = toasts();
  for (let i = 0; i < 200; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: 1 }]);
  assert.ok(Math.abs(m.elevator.y - 39) < 1e-6, String(m.elevator.y)); assert.deepEqual(T.l, ['mine.shaftBlocked']);                      // floor [39,40) rests on the rock, one toast only
  // sand: the same
  ({ m } = shaft(30, 60));
  m.mat[45 * m.w + 29] = SAND; m.den[45 * m.w + 29] = 255;
  for (let i = 0; i < 200; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: 1 }]);
  assert.ok(Math.abs(m.elevator.y - 44) < 1e-6, 'rests on the sand: ' + m.elevator.y);
  m.mat[45 * m.w + 29] = 0;                                              // the player digs it away
  for (let i = 0; i < 200; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: 1 }]);
  assert.equal(m.elevator.y, 60);
  // a rider's head: the roof of the shaft (rock) above the rider's head stops the cabin going up
  let s;
  ({ m, s } = shaft(30, 60));
  m.player.x = 30.5; m.player.y = SURF; m.player.onGround = true;
  driveFor(m, s, 1, 1.5);                                                  // down about 30 cells with the rider
  assert.ok(isRiding(m) && m.elevator.y > 39);
  T.l.length = 0;
  m.mat[(Math.ceil(m.elevator.y) - 12) * m.w + 30] = G;                    // rock 4 rows above the rider's head
  const y0 = m.elevator.y;
  for (let i = 0; i < 120; i++) updateMine(m, s, IN({ moveY: -1 }), 1 / 60);
  assert.ok(m.elevator.y < y0 && m.elevator.y > y0 - 8, 'stops where the head meets the rock, ' + (y0 - m.elevator.y));
  assert.ok(!blocked(m, m.player.x, m.player.y), 'the rider is never inside rock');
  assert.ok(T.l.includes('mine.elevatorSqueeze'));
  T.off();
  // a player standing below the descending cabin: the floor stops on the head, never squashes
  ({ m } = shaft(30, 60));
  m.player.x = 30.5; m.player.y = 40; m.player.vy = 0;                     // feet at 40, head at 32; the cabin floor comes from above
  for (let i = 0; i < 400; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: 1 }]);
  assert.ok(m.elevator.y + 1 <= 32 + 1e-6, 'floor bottom stays above the head: ' + m.elevator.y);
});

for (const hz of [30, 60]) test(`cabin carries the player 50 m down and up without clipping or jitter at ${hz} Hz`, () => {
  const { m, s } = shaft(30, 230);
  const p = m.player; p.x = 30.5; p.y = SURF; p.onGround = true; p.vy = 0;
  let maxGap = 0, clipped = 0, riding = 0;
  const check = () => { const gap = Math.abs(p.y - m.elevator.y); maxGap = Math.max(maxGap, gap); if (blocked(m, p.x, p.y)) clipped++; if (isRiding(m)) riding++; };
  driveFor(m, s, 1, 10, hz, check);                                        // 200 cells = 50 m
  assert.ok(Math.abs(m.elevator.y - (SURF + 200)) < 0.5, 'cabin at ' + m.elevator.y);
  assert.ok(maxGap < 1e-3, 'player stays on the floor, max gap ' + maxGap);
  assert.equal(clipped, 0);
  assert.equal(riding, hz * 10);
  assert.ok(p.onGround && p.vy === 0);
  driveFor(m, s, -1, 11, hz, check);
  assert.equal(m.elevator.y, SURF); assert.ok(maxGap < 1e-3 && clipped === 0);
  // stopping: the player stands still on the stopped cabin, no drift
  const y = p.y; driveFor(m, s, 0, 1, hz, check); assert.equal(p.y, y);
});

test('rider: jump is suppressed while the cabin moves, Space on a still cabin starts climbing the rails; the hook lets go', () => {
  const { m, s } = shaft(30, 100);
  const p = m.player; p.x = 30.5; p.y = SURF; p.onGround = true;
  driveFor(m, s, 1, 0.5);
  const y = p.y;
  updateMine(m, s, IN({ moveY: 1, jump: true, jumpKey: true }), 1 / 60);   // Space while it moves: no jump
  assert.ok(p.y > y && p.vy === 0 && p.onGround);
  p.hook = { ax: 30, ay: 5, cx: 30, cy: 5, len: 20 };                     // a hook that is attached when the cabin moves: it is released
  updateMine(m, s, IN({ moveY: 1 }), 1 / 60); assert.equal(p.hook, null);
  updateMine(m, s, IN(), 1 / 60);                                          // standing still
  assert.equal(m.elevMoving, 0);
  const still = p.y; for (let i = 0; i < 20; i++) updateMine(m, s, IN({ jump: true, jumpKey: true, moveY: 0 }), 1 / 60);
  assert.ok(p.climbing || p.y < still, 'Space on the still cabin leaves it');
});

test('call: "Kutsu hissi" sends the cabin to the floor the player stands on (shaft side), only within reach', () => {
  const { m, s } = shaft(30, 120);
  const p = m.player;
  assert.equal(m.elevator.y, SURF);
  // a side tunnel at row 80 into the shaft; the player stands at its floor, 6 cells from the shaft's centre
  air(m, 20, 72, 27, 79); p.x = 24.5; p.y = 80; p.onGround = true; p.vy = 0;
  assert.equal(nearElevator(m), true); assert.equal(callElevator(m), true);
  for (let i = 0; i < 260; i++) updateMine(m, s, IN(), 1 / 60);
  assert.equal(m.elevator.y, 80); assert.equal(m.elevTo, null);
  assert.equal(callElevator(m), false);                                    // already here
  // from the surface the cabin comes back up
  p.x = 36.5; p.y = SURF; p.onGround = true;
  assert.equal(callElevator(m), true);
  for (let i = 0; i < 260; i++) updateMine(m, s, IN(), 1 / 60);
  assert.equal(m.elevator.y, SURF);
  // too far away / not in the shaft's rows: no call
  p.x = 60.5; assert.equal(nearElevator(m), false); assert.equal(callElevator(m), false);
  p.x = 24.5; p.y = 200; assert.equal(nearElevator(m), false);
  // a call can be cancelled by driving; a call below the bottom is clamped
  p.y = 119; p.x = 24.5; m.elevTo = null; m.elevReq = [{ type: 'call', y: 999 }];
  for (let i = 0; i < 400; i++) updateMine(m, s, IN(), 1 / 60);
  assert.equal(m.elevator.y, 120);
});

test('cabin floor is a moving one-way platform: land on it from above, climb up through it from below', () => {
  const { m, s } = shaft(30, 60);
  m.elevator.y = 30;
  const p = m.player; p.x = 30.5; p.y = 22; p.vy = 0; p.onGround = false; p.climbing = false;
  for (let i = 0; i < 60 && !p.onGround; i++) updatePlayer(m, s, IN(), 1 / 60);
  assert.equal(p.y, 30); assert.ok(p.onGround);
  // below the floor on the rails: climbing up passes through the floor (one-way) and ends up on top
  p.y = 40; p.vy = 0; p.onGround = false; p.climbing = false;
  for (let i = 0; i < 200; i++) updatePlayer(m, s, IN({ moveY: -1 }), 1 / 60);
  assert.ok(p.y < 30, 'went up through the floor, y = ' + p.y);
  // climbing down from above stops on the cabin, never falls through it
  p.y = 20; p.climbing = true;
  for (let i = 0; i < 200; i++) updatePlayer(m, s, IN({ moveY: 1 }), 1 / 60);
  assert.equal(p.y, 30);
  // a rising cabin picks up a climber standing above its floor
  const { m: m2, s: s2 } = shaft(30, 60); m2.elevator.y = 50; m2.player.x = 30.5; m2.player.y = 45; m2.player.climbing = true; m2.player.onGround = false;
  for (let i = 0; i < 40; i++) { updateElevator(m2, 1 / 60, [{ type: 'drive', dir: -1 }]); updatePlayer(m2, s2, IN(), 1 / 60); }
  assert.ok(m2.elevator.y < 45 && Math.abs(m2.player.y - m2.elevator.y) < 0.05, 'carried: ' + m2.player.y + ' / ' + m2.elevator.y);
});

test('axe on rails takes the shaft away from that row down, 50 % of the wood back; the cabin must be above the cut', () => {
  const { m, s } = shaft(30, 40);                                          // 31 rows x 5 = 155 cells = 7.75 wood
  assert.equal(s.mine.built, 7.75);
  m.elevator.y = 38;
  const T = toasts(); assert.equal(removeShaft(m, s, 30, 20), null); assert.deepEqual(T.l, ['mine.shaftBusy']); T.off();
  m.elevator.y = 15;
  const w0 = s.storage.items.wood;
  const back = removeShaft(m, s, 30, 20);                                  // rows 20..40 = 21 rows = 5.25 wood spent, half back
  assert.equal(back, 2.63); assert.equal(s.storage.items.wood, Math.round((w0 + 2.63) * 100) / 100);
  assert.equal(m.elevator.bot, 19); assert.equal(m.build[20 * m.w + 30], 0); assert.equal(m.build[19 * m.w + 30], B_SHAFT);
  assert.equal(s.mine.built, 2.5);
  removeShaft(m, s, 30, 10);                                               // at / above the station row: the whole shaft goes, the kit stays
  assert.equal(m.elevator, null); assert.equal(s.mine.elevator, null); assert.equal(s.player.elevator.owned, 1);
  assert.equal(m.build.reduce((a, b) => a + (b === B_SHAFT ? 1 : 0), 0), 0);
});

test('blast: rails are destroyed with 50 % of the wood back; the cabin and the station are untouched', () => {
  const { m, s } = shaft(30, 60);
  m.elevator.y = 40; s.player.upgrades.blastRadius = 0;
  const built = s.mine.built, w0 = s.storage.items.wood;
  const r = explode(m, s, { x: 30, y: 40, fuse: 0, n: 1 });
  assert.ok(r.structs.shaft > 0);
  const share = Math.round(r.structs.shaft * ELEV.woodPerCell * 100) / 100;
  assert.equal(Math.round((s.storage.items.wood - w0) * 100) / 100, Math.round(share * 50) / 100 || Math.round(share * 0.5 * 100) / 100);
  assert.equal(s.mine.built, Math.round((built - share) * 100) / 100);
  assert.deepEqual(m.elevator, { x: 30, top: SURF, bot: 60, y: 40 }, 'the cabin entity is unchanged');
  assert.equal(m.build[SURF * m.w + 30], B_SHAFT, 'rails outside the blast stay');
  // the cabin still travels through the gap, and building again repairs the rails
  for (let i = 0; i < 600; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: -1 }]);
  assert.equal(m.elevator.y, SURF);
  m.player.x = 34.5; s.storage.items.wood = 50;
  const g = planElevator(m, s, { x: 30.5, y: SURF });
  assert.equal(g.extend, true); assert.ok(g.cells.length > 0 && g.ok);
  assert.ok(placeElevator(m, s, { x: 30.5, y: SURF }));
  assert.equal(planElevator(m, s, { x: 30.5, y: SURF }).reason, 'done');
});

test('sand cannot fall into rail cells; a sand grain on the floor does not trap the cabin', () => {
  const { m } = shaft(30, 60);
  m.mat[(SURF + 1) * m.w + 40] = SAND; air(m, 36, SURF - 3, 40, SURF);   // loose sand dropped next to the shaft
  for (let i = 0; i < 400; i++) sandStep(m);
  for (let y = SURF; y <= 60; y++) for (let x = 28; x <= 32; x++) assert.equal(m.mat[y * m.w + x], 0);
  m.mat[30 * m.w + 30] = SAND; m.elevator.y = 29.5;                       // already inside the floor's rows: only entered rows count
  for (let i = 0; i < 30; i++) updateElevator(m, 1 / 60, [{ type: 'drive', dir: -1 }]);
  assert.ok(m.elevator.y < 29.5);
});

test('refund: "Uusi kaivos" gives the kit money back (not iron / copper), together with the beacon refund; the shaft is gone', () => {
  const { m, s } = shaft(30, 60);
  s.player.beacons.owned = 1; s.money = 100;
  assert.equal(E.refundMoney(s), E.BEACON_PRICE + 1500);
  const r = E.newMineRefund(s);
  assert.equal(r.money, E.BEACON_PRICE + 1500); assert.equal(s.money, 100 + r.money);
  assert.equal(s.player.elevator.owned, 0); assert.equal(s.mine.elevator, null); assert.equal(s.mine.built, 0);
  assert.equal(E.refundMoney(s), 0);                                       // idempotent
  assert.equal(E.newMineRefund(s).money, 0);
  assert.equal(m.elevator.x, 30);                                          // the old mine object is simply dropped by main.js
});

test('save: v12 -> v13 migration, the cabin y round-trips, bad data is dropped, restore checks the rails', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  assert.deepEqual(newGame(5).player.elevator, { owned: 0, chest: 0 }); assert.equal(newGame(5).mine.elevator, null);
  const old = newGame(7); old.v = 12; delete old.player.elevator; delete old.mine.elevator; old.money = 321;
  const out = migrate({ v: 12, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.deepEqual(out.player.elevator, { owned: 0, chest: 0 }); assert.equal(out.mine.elevator, null); assert.equal(out.money, 321);
  assert.equal(migrate({ v: 1, state: { seed: 3 } }).v, 21);
  // a placed shaft survives JSON, fractional y included; it implies the kit
  const g = newGame(7); g.mine.elevator = { x: 30, top: 10, bot: 60, y: 33.4 }; g.player.elevator.owned = 0;
  const back = migrate({ v: 13, state: JSON.parse(JSON.stringify(g)) });
  assert.deepEqual(back.mine.elevator, { x: 30, top: 10, bot: 60, y: 33.4 }); assert.equal(back.player.elevator.owned, 1);
  // junk
  for (const bad of [{ x: 'a', top: 1, bot: 5, y: 2 }, { x: 30, top: 9, bot: 3, y: 5 }, { x: 1, top: 1, bot: 5, y: 2 }, { x: 30, top: 1, bot: 5, y: NaN }, 5, []]) assert.equal(sanitizeElevator(bad, 160, 240), null);
  assert.deepEqual(sanitizeElevator({ x: 30, top: 10, bot: 20, y: 99 }, 160, 240), { x: 30, top: 10, bot: 20, y: 20 });
  const h = newGame(7); h.player.elevator = { owned: 7 }; assert.equal(migrate({ v: 13, state: h }).player.elevator.owned, 1);
  // restoreElevator: rails present -> kept (same object in state and mine); rails missing -> dropped, kit stays
  const { m, s } = shaft(30, 60);
  const st = JSON.parse(JSON.stringify(s)); const fresh = world(160, 260);
  fresh.build.set(m.build); st.mine.elevator.y = 41.25;
  assert.ok(restoreElevator(fresh, st)); assert.equal(fresh.elevator, st.mine.elevator); assert.equal(fresh.elevator.y, 41.25);
  const bare = world(160, 260); assert.equal(restoreElevator(bare, st), null); assert.equal(st.mine.elevator, null); assert.equal(st.player.elevator.owned, 1);
});

test('hotbar / craft: the recipe exists, hover knows the rails, the cabin is not a build cell', async () => {
  const { RECIPE_INDEX } = await import('../js/mine/data/recipes.js');
  assert.equal(RECIPE_INDEX.elevator.layer, 5); assert.equal(RECIPE_INDEX.elevator.size.w, 5); assert.equal(B_SHAFT, 5);
  const { recipeStatus } = await import('../js/mine/ui/craft.js');
  const s = newGame(1); assert.equal(recipeStatus(s, RECIPE_INDEX.elevator).can, false);
  s.player.elevator.owned = 1; s.storage.items.wood = 5; assert.equal(recipeStatus(s, RECIPE_INDEX.elevator).can, true);
  const { describeCell } = await import('../js/mine/ui/hover.js');
  const { m } = shaft(30, 60); assert.equal(describeCell(s, m, 30.5, 20.5).name, 'build.shaft'); assert.ok(t['build.shaft']);
});

test('review: station row is immune to blasts; restore keeps an elevator with any rail left and rebuilds the station row; orphan rails go with the axe', () => {
  const { m, s } = shaft(30, 60);
  s.player.upgrades.blastRadius = 0;
  explode(m, s, { x: 30, y: SURF + 1, fuse: 0, n: 1 });
  for (let x = 28; x <= 32; x++) assert.equal(m.build[SURF * m.w + x], B_SHAFT, 'station row rails stay');
  // restore: station row rails gone but deeper rails remain
  const st = JSON.parse(JSON.stringify(s)); const fresh = world(160, 260);
  fresh.build.set(m.build); air(fresh, 28, SURF, 32, 60); for (let x = 28; x <= 32; x++) fresh.build[SURF * fresh.w + x] = 0;
  assert.ok(restoreElevator(fresh, st));
  for (let x = 28; x <= 32; x++) assert.equal(fresh.build[SURF * fresh.w + x], B_SHAFT);
  // orphan rails (no elevator): flood fill, half the wood back, built reduced
  const o = shaft(30, 40); o.m.elevator = o.s.mine.elevator = null;
  const w0 = o.s.storage.items.wood, built = o.s.mine.built;
  const back = removeShaft(o.m, o.s, 30, 20);
  assert.ok(back > 0); assert.equal(o.m.build.reduce((a, b) => a + (b === B_SHAFT ? 1 : 0), 0), 0);
  assert.equal(o.s.storage.items.wood, Math.round((w0 + back) * 100) / 100); assert.equal(o.s.mine.built, 0); assert.ok(built > 0);
});

test('review: sand rests on the cabin floor; nearElevator false at the cabin level; drive needs a vertical stick; release settles to a whole row', () => {
  const { m } = shaft(30, 60);
  m.elevator.y = 20; air(m, 26, 10, 34, 19); m.mat[19 * m.w + 30] = SAND; m.player.x = 35.5; m.player.y = SURF;
  for (let i = 0; i < 100; i++) sandStep(m);
  assert.equal(m.mat[20 * m.w + 30], 0, 'floor row is an obstacle');
  m.player.y = 20; assert.equal(nearElevator(m), false);
  m.player.y = 30; assert.equal(nearElevator(m), true);
  air(m, 26, 10, 34, 19); m.player.vy = 0;
  m.player.x = 30.5; m.player.y = 20; m.elevator.y = 20; m.player.onGround = true;
  assert.deepEqual(gatherRequests(m, IN({ moveY: 0.9, moveX: 0.9 })), []);
  const r = gatherRequests(m, IN({ moveY: 0.9 })); assert.deepEqual(r, [{ type: 'drive', dir: 1 }]);
  updateElevator(m, 1 / 60, r); m.player.y = m.elevator.y;
  assert.ok(m.elevator.y % 1 !== 0);
  updateElevator(m, 1 / 60, gatherRequests(m, IN()));
  for (let i = 0; i < 60; i++) updateElevator(m, 1 / 60, gatherRequests(m, IN()));
  assert.equal(m.elevator.y % 1, 0);
});
