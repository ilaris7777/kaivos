// Multiplayer step M2 (network-independent): many players in one mine. Headless deterministic harness: a mine with 2-4 players, scripted inputs for
// N ticks, per-player backpacks, shared money, independent movement / digging, the context swap, the elevator carrying two riders, blasts, fog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { createMine, updateMine, nearShop, teleportToShop } from '../js/mine/model/mine.js';
import { initPlayers, addPlayer, removePlayer, setLocalPlayer, localPlayer, bodies, PLAYER_RT } from '../js/mine/model/players.js';
import { playerCtx, addPartyMember, partyIds, HOST_ID, SHARED_PLAYER_KEYS } from '../js/shared/party.js';
import { placeElevator } from '../js/mine/model/elevatorBuild.js';
import { createFog, isSeen } from '../js/mine/model/fog.js';
import { newGame } from '../js/shared/state.js';
import { checksum } from '../js/mine/model/gen.js';
import * as E from '../js/shop/model/economy.js';
import { bus, remoteActor } from '../js/shared/bus.js';

const STEP = 1 / 60, SOIL = MAT_INDEX.soil, G = MAT_INDEX.granite, IRON = MAT_INDEX.iron, SURF = 10;
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, crouch: false, jumpHeld: false, use: false, aim: null, hotbar: null, ...o });

/** Flat soil world (sky above row SURF), players added at the given x positions on the surface. */
function world(xs = [30.5], w = 200, h = 200, fill = SOIL) {
  const mat = new Uint8Array(w * h), den = new Uint8Array(w * h);
  for (let y = SURF; y < h; y++) for (let x = 0; x < w; x++) { mat[y * w + x] = fill; den[y * w + x] = 255; }
  const mine = { w, h, seed: 1, kind: 'home', mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [],
    shop: { x0: 150, x1: 166, y: SURF }, chest: { x: 172, y: SURF }, player: { id: HOST_ID, x: xs[0], y: SURF, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, tick: 0, cam: { x: 0, y: 0 } };
  initChunks(mine);
  initPlayers(mine, mine.player);
  xs.slice(1).forEach((x, i) => { const b = addPlayer(mine, 'g' + (i + 1)); b.x = x; b.y = SURF; b.onGround = true; });
  return mine;
}
const run = (mine, state, inputs, n) => { for (let i = 0; i < n; i++) updateMine(mine, state, typeof inputs === 'function' ? inputs(i) : inputs, STEP); };
const sum = (items) => Object.entries(items).filter(([k]) => k !== 'wood' && k !== 'rope').reduce((a, [, v]) => a + v, 0);
const digDown = (p) => IN({ use: true, hotbar: 0, aim: { x: p.x, y: p.y + 1.5 } });

test('alias: mine.player is players[0] on a created mine; the array / Map input form with one player equals the plain input', async () => {
  const s1 = newGame(1), s2 = newGame(1), s3 = newGame(1);
  const a = await createMine({ seed: 4 }), b = await createMine({ seed: 4 }), c = await createMine({ seed: 4 });
  assert.equal(a.players.length, 1); assert.equal(a.player, a.players[0]); assert.equal(a.player.id, HOST_ID); assert.equal(localPlayer(a), a.player);
  const script = (i) => IN({ moveX: i < 40 ? 1 : i < 80 ? -1 : 0, jump: i === 50, use: i > 90, hotbar: 0, aim: i > 90 ? { x: 0, y: 0 } : null });
  for (let i = 0; i < 160; i++) {
    const inp = script(i), aim = inp.aim ? { x: a.player.x + 1, y: a.player.y + 1.5 } : null;
    updateMine(a, s1, { ...inp, aim }, STEP); updateMine(b, s2, [{ ...inp, aim }], STEP); updateMine(c, s3, new Map([[HOST_ID, { ...inp, aim }]]), STEP);
  }
  for (const m of [b, c]) { assert.deepEqual([m.player.x, m.player.y, m.player.vx, m.player.vy], [a.player.x, a.player.y, a.player.vx, a.player.vy]); assert.equal(checksum(m.mat), checksum(a.mat)); }
  assert.deepEqual(s2.backpack, s1.backpack); assert.deepEqual(s3.backpack, s1.backpack);
  a.player = { ...a.player, x: 1 }; assert.equal(a.players[0].x, 1, 'assigning mine.player writes players[0]');
});

test('party: the host slice IS state.player / state.backpack (no save change); a guest view has its own player and backpack and shares everything else', () => {
  const s = newGame(7), before = JSON.stringify(s);
  const host = playerCtx(s);
  assert.equal(host.state, s); assert.equal(host.player, s.player); assert.equal(host.backpack, s.backpack);
  const g = addPartyMember(s, 'g1'), v = g.state;
  assert.deepEqual(partyIds(s), [HOST_ID, 'g1']);
  assert.equal(JSON.stringify(s), before, 'adding a guest does not touch the saved state');
  assert.notEqual(v.player, s.player); assert.notEqual(v.backpack, s.backpack);
  assert.deepEqual(v.player.hotbar, s.player.hotbar); assert.deepEqual(v.player.owned, []);
  for (const k of SHARED_PLAYER_KEYS) assert.equal(v.player[k], s.player[k], k + ' is the team\'s object');
  v.money += 500; assert.equal(s.money, 500, 'money is shared'); assert.equal(v.storage, s.storage); assert.equal(v.map, s.map);
  v.backpack.items.iron = 2; assert.equal(s.backpack.items.iron, undefined);
  v.player.upgrades.pickPower = 3; assert.equal(s.player.upgrades.pickPower, 0);
  assert.deepEqual(Object.keys({ ...v }).sort(), Object.keys(s).sort());
  assert.equal(playerCtx(s, 'g1').state, v, 'the same view every time');
  assert.equal(playerCtx(s, 'nobody').backpack !== s.backpack, true, 'an unknown guest never gets the host backpack');
});

test('movement: 3 players move independently from their own inputs (array and Map forms agree)', () => {
  const s = newGame(1), m = world([40.5, 60.5, 80.5]), s2 = newGame(1), m2 = world([40.5, 60.5, 80.5]);
  const x0 = m.players.map((p) => p.x);
  run(m, s, [IN({ moveX: 1 }), IN({ moveX: -1 }), IN()], 30);
  run(m2, s2, new Map([[HOST_ID, IN({ moveX: 1 })], ['g1', IN({ moveX: -1 })]]), 30);
  assert.ok(m.players[0].x > x0[0] + 4); assert.ok(m.players[1].x < x0[1] - 4); assert.ok(Math.abs(m.players[2].x - x0[2]) < 1e-9);
  assert.deepEqual(m2.players.map((p) => p.x), m.players.map((p) => p.x));
  run(m, s, [IN(), IN({ jump: true }), IN()], 1); run(m, s, [], 10);
  assert.ok(m.players[1].y < SURF - 1 && Math.abs(m.players[0].y - SURF) < 1e-6, 'only the jumper is in the air');
  assert.equal(m.player, m.players[0], 'context back on the local player');
});

test('digging: each player\'s pickups go to its own backpack, a standing neighbour does not block, money is shared', () => {
  const s = newGame(1), m = world([40.5, 43.5, 90.5]);   // players 0 and 1 stand shoulder to shoulder
  const v1 = playerCtx(s, 'g1').state, v2 = playerCtx(s, 'g2').state;
  run(m, s, (i) => [digDown(m.players[0]), digDown(m.players[1]), IN()], 90);
  const a = sum(s.backpack.items), b = sum(v1.backpack.items);
  assert.ok(a > 0, 'host dug'); assert.ok(b > 0, 'guest 1 dug next to the host');
  assert.equal(sum(v2.backpack.items), 0, 'the idle guest got nothing');
  assert.ok(m.players[0].y > SURF + 1 && m.players[1].y > SURF + 1, 'both dug down under their feet');
  // money: a guest selling adds to the one shared cash and empties only its own backpack
  const bp0 = JSON.stringify(s.backpack.items);
  const r = E.sellAll(v1, 'backpack');
  assert.ok(r.gained > 0); assert.equal(s.money, r.gained); assert.equal(v2.money, s.money);
  assert.equal(sum(v1.backpack.items), 0); assert.equal(JSON.stringify(s.backpack.items), bp0);
});

test('digging the same rock: two players on the same spot both dig (bodies never block a dig), both are paid', () => {
  const s = newGame(1), m = world([40.5, 40.5], 200, 200, G);
  for (let y = 0; y < SURF; y++) for (let x = 0; x < m.w; x++) m.mat[y * m.w + x] = 0;
  const before = m.den.reduce((a, d, i) => a + (m.mat[i] === G ? d : 0), 0);
  run(m, s, () => [digDown(m.players[0]), digDown(m.players[1])], 120);
  const v1 = playerCtx(s, 'g1').state;
  assert.ok(sum(s.backpack.items) > 0 && sum(v1.backpack.items) > 0, 'both got granite');
  const after = m.den.reduce((a, d, i) => a + (m.mat[i] === G ? d : 0), 0);
  assert.ok(after < before);
});

test('per-player runtime: cooldowns, the use edge and previews are swapped per player; the local one shows after the step', () => {
  const s = newGame(1), m = world([40.5, 70.5]);
  run(m, s, [digDown(m.players[0]), IN({ hotbar: 3, aim: { x: 75, y: SURF - 3 } })], 1);   // host digs, guest aims a ladder
  assert.ok(m.digCd > 0 && m.lastUse === true, 'the local (host) cooldown');
  assert.ok(m.aimPreview && !m.buildPreview, 'the host\'s pickaxe preview, not the guest\'s ladder ghost');
  const g = m.players[1].rt;
  assert.ok(g.buildPreview && !g.lastUse && !(g.digCd > 0), 'the guest\'s own fields live on its body');
  assert.equal(playerCtx(s, 'g1').state.player.sel, 3); assert.equal(s.player.sel, 0, 'each player\'s hotbar selection');
  assert.ok(PLAYER_RT.every((k) => k in g), 'every per-player field stashed');
  setLocalPlayer(m, 1);
  assert.equal(m.player, m.players[1]); assert.equal(localPlayer(m), m.players[1]); assert.ok(m.buildPreview, 'the guest is now the local player');
  run(m, s, [IN(), IN()], 2);
  assert.equal(m.player, m.players[1], 'the step returns to the local player');
  setLocalPlayer(m, 0);
});

test('building: a guest\'s ladder costs the shared storage first, then its own backpack', () => {
  const s = newGame(1), m = world([40.5, 70.5]);
  s.storage.items.wood = 0; const v = playerCtx(s, 'g1').state; v.backpack.items.wood = 5;
  run(m, s, [IN(), IN({ use: true, hotbar: 3, aim: { x: 75.5, y: SURF - 4 } })], 1);
  assert.ok(v.backpack.items.wood < 5, 'paid from the guest backpack'); assert.equal(s.backpack.items.wood, undefined);
  let n = 0; for (let i = 0; i < m.build.length; i++) if (m.build[i] === 1) n++;
  assert.ok(n > 0, 'ladder placed');
});

test('determinism: a scripted 4-player run of 600 ticks is identical twice', () => {
  const play = () => {
    const s = newGame(3), m = world([30.5, 60.5, 90.5, 120.5]);
    const script = (i) => m.players.map((p, k) => {
      const ph = (i + k * 37) % 200;
      if (ph < 60) return IN({ moveX: k % 2 ? -1 : 1, jump: ph === 20 });
      if (ph < 150) return digDown(p);
      return IN({ moveX: k % 2 ? 1 : -1 });
    });
    run(m, s, script, 600);
    return { pos: m.players.map((p) => [p.x, p.y, p.vx, p.vy]), mat: checksum(m.mat), bp: [HOST_ID, 'g1', 'g2', 'g3'].map((id) => JSON.stringify(playerCtx(s, id).backpack)) };
  };
  const a = play(), b = play();
  assert.deepEqual(a, b);
  assert.equal(new Set(a.bp).size, 4, 'four different backpacks');
});

test('elevator: one cabin carries two riders; a rider\'s drive moves both', () => {
  const s = newGame(1); s.player.elevator.owned = 1; s.storage.items.wood = 100;
  const m = world([34.5, 28.5], 160, 260);
  for (let y = SURF; y <= 80; y++) for (let x = 28; x <= 32; x++) { m.mat[y * m.w + x] = 0; m.den[y * m.w + x] = 0; }
  m.player.x = 34.5;
  assert.ok(placeElevator(m, s, { x: 30.5, y: SURF }), 'placed');
  s.mine.elevator = m.elevator;
  for (const p of m.players) { p.x = p.id === HOST_ID ? 29.6 : 31.4; p.y = m.elevator.y; p.vy = 0; p.onGround = true; }
  run(m, s, [IN({ moveY: 1 }), IN()], 30);
  const y = m.elevator.y;
  assert.ok(y > SURF + 5, 'the host drove the cabin down');
  for (const p of m.players) assert.ok(Math.abs(p.y - y) < 1e-6, p.id + ' rode along');
});

test('blast: a charge knocks every player in range and pays its owner', () => {
  const s = newGame(1), m = world([40.5, 46.5, 120.5], 200, 200, G);
  const v1 = playerCtx(s, 'g1').state; v1.player.owned = ['dynamite']; v1.player.hotbar[7] = 'dynamite'; s.storage.items.dynamite = 2;
  for (let y = 0; y < SURF; y++) for (let x = 0; x < m.w; x++) m.mat[y * m.w + x] = 0;
  m.mat[(SURF + 2) * m.w + 44] = IRON; m.mat[(SURF + 1) * m.w + 43] = IRON;
  run(m, s, [IN(), IN({ use: true, precise: true, hotbar: 7, aim: { x: 44.5, y: SURF + 0.5 } }), IN()], 1);
  assert.equal(m.charges.length, 1); assert.equal(m.charges[0].by, 'g1');
  const far = { ...m.players[2] };
  let blew = false; for (let i = 0; i < 400 && !blew; i++) { run(m, s, [IN(), IN(), IN()], 1); blew = !m.charges.length; }
  assert.ok(blew);
  assert.ok(m.players[0].vy < 0 || m.players[0].y < SURF, 'host thrown'); assert.ok(m.players[1].vy < 0 || m.players[1].y < SURF, 'guest thrown');
  assert.equal(m.players[2].x, far.x, 'the far player untouched');
  assert.ok(sum(v1.backpack.items) > 0, 'the owner got the minerals'); assert.equal(sum(s.backpack.items), 0, 'the host got none');
});

test('fog: every player\'s lamp reveals the shared mask', () => {
  const s = newGame(1), m = world([20.5, 170.5], 200, 200);
  m.genVersion = 6;
  createFog(m);
  for (const p of m.players) { p.y = 120; for (let y = 108; y <= 121; y++) for (let x = Math.floor(p.x) - 4; x <= Math.floor(p.x) + 4; x++) m.mat[y * m.w + x] = y === 121 ? SOIL : 0; }
  assert.ok(!isSeen(m, 170, 115));
  run(m, s, [IN(), IN({ moveX: 1 })], 12);
  assert.ok(isSeen(m, 20, 115), 'host surroundings'); assert.ok(isSeen(m, 171, 115), 'guest surroundings');
});

test('add / remove players, shop proximity per body, toasts of other players are marked remote', () => {
  const s = newGame(1), m = world([40.5]);
  const g = addPlayer(m, 'g1'); assert.throws(() => addPlayer(m, 'g1'));
  teleportToShop(m, g); assert.ok(nearShop(m, g)); assert.ok(!nearShop(m, m.players[0]));
  assert.equal(bodies(m).length, 2);
  const seen = []; const off = bus.on('toast', (e) => seen.push([e.key, remoteActor()]));
  s.storage.items.wood = 0;
  run(m, s, [IN(), IN({ use: true, hotbar: 3, aim: { x: g.x + 3, y: g.y - 4 } })], 1);   // the guest has no wood
  run(m, s, [IN(), IN()], 30);
  run(m, s, [IN({ use: true, hotbar: 3, aim: { x: m.players[0].x + 3, y: SURF - 4 } }), IN()], 1);   // nor the host
  off();
  assert.deepEqual(seen.map((x) => x[1]), [true, false], JSON.stringify(seen));
  assert.ok(removePlayer(m, 'g1')); assert.ok(!removePlayer(m, HOST_ID), 'never the local player'); assert.equal(m.players.length, 1);
  assert.equal(bus.actor, null, 'no actor outside a step');
});
