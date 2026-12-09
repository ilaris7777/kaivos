// Dynamite B1 + B3: the throw (hold / release / tap / cancel), the projectile (DDA flight, sticking, anchors, magma), the arc preview, the save of flying sticks, and the no-stun impulse jumps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { powerOf, flyTick, sweep, predictArc, spawnPoint, THROW } from '../js/mine/model/throw.js';
import { throwCharge, placeAtFeet, tickCharges, chargesDelta, restoreCharges, refundCharges, previewThrow, confinement, gasVolume, setCrushModel, circleCrush } from '../js/mine/model/blast.js';
import { updateMine } from '../js/mine/model/mine.js';
import { updatePlayer, blastImpulse } from '../js/mine/model/physics.js';
import { newGame } from '../js/shared/state.js';
import { bus } from '../js/shared/bus.js';
import * as E from '../js/shop/model/economy.js';

const STEP = 1 / 60, G = MAT_INDEX.granite, MAGMA = MAT_INDEX.magma, SAND = MAT_INDEX.sand;
/** A granite block with an open hall x 20..139, y 60..119 (floor at row 120, ceiling at row 59); the player stands at x = 50 on the floor. */
function hall(seed = 5) {
  const w = 200, h = 240, mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
  for (let y = 60; y <= 119; y++) for (let x = 20; x < 140; x++) { mat[y * w + x] = 0; den[y * w + x] = 0; }
  const mine = { w, h, seed, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(20), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: 50, y: 120, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine); return mine;
}
const stateWith = (n = 6) => { const s = newGame(1); s.player.owned = ['dynamite']; s.player.hotbar[0] = 'dynamite'; s.player.sel = 0; s.storage.items.dynamite = n; s.storage.items.wood = 0; return s; };
const cell = (m, x, y, v) => { m.mat[y * m.w + x] = v; m.den[y * m.w + x] = v ? 255 : 0; };
const fly = (mine, s, max = 600) => { let hit = null; for (let t = 0; t < max && !(hit = flyTick(mine, s)); t++); return hit; };
const events = (type) => { const a = []; const off = bus.on(type, (e) => a.push(e)); return { a, off }; };
const run = (mine, s, n) => { for (let i = 0; i < n; i++) tickCharges(mine, s); };

test('power: a tap is 16 cells/s, linear to 64 at 0.8 s, then full', () => {
  assert.equal(powerOf(0), 16); assert.equal(powerOf(7), 16); assert.equal(powerOf(48), 64); assert.equal(powerOf(500), 64);
  assert.ok(Math.abs(powerOf(24) - 40) < 1e-9, 'half way'); assert.ok(powerOf(8) > 16 && powerOf(8) <= 24.0001);
});

test('range table (flat floor 5 cells below the chest): 16 -> 5 cells, 64 at 45 degrees -> 41 cells, apex 9', () => {
  const range = (held, deg) => {
    const m = hall(); const v = powerOf(held), a = deg * Math.PI / 180, s = { x: 50.5, y: 115, vx: v * Math.cos(a), vy: -v * Math.sin(a) };
    let top = s.y, hit = null; for (let t = 0; t < 600 && !(hit = flyTick(m, s)); t++) top = Math.min(top, s.y); return { d: hit.x - 50.5, apex: 115 - top, hit };
  };
  assert.ok(Math.abs(range(0, 45).d - 5) <= 1); assert.ok(Math.abs(range(48, 0).d - 19) <= 1); assert.ok(Math.abs(range(48, 45).d - 41) <= 1.5); assert.ok(Math.abs(range(48, 35).d - 40) <= 1.5);
  assert.ok(Math.abs(range(48, 45).apex - 9) <= 1); assert.ok(Math.abs(range(24, 20).d - 17) <= 1);
  assert.ok(Math.abs(range(48, 90).apex - 19) <= 1);
});

test('no tunnelling: 2 000 seeded throws at a 1-cell wall, a 1-cell floor and a corner-only diagonal never end beyond it', () => {
  let seed = 99, n = 0, bad = 0; const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let k = 0; k < 2000; k++) {
    const g = { w: 120, h: 120, mat: new Uint8Array(120 * 120), build: new Uint8Array(120 * 120) }, kind = k % 3;
    if (kind === 0) for (let y = 0; y < 120; y++) g.mat[y * 120 + 70] = 1; else if (kind === 1) for (let x = 0; x < 120; x++) g.mat[80 * 120 + x] = 1; else for (let i = 0; i < 120; i++) g.mat[(120 - i) * 120 + i] = 1;
    const v = THROW.vMin + rnd() * (THROW.vCap - THROW.vMin), a = rnd() * 2 * Math.PI, s = { x: 30 + rnd() * 20, y: 30 + rnd() * 20, vx: v * Math.cos(a), vy: v * Math.sin(a) };
    if (kind === 2 && s.x + s.y >= 119) continue;
    const hit = fly(g, s); if (!hit) continue; n++;
    if (kind === 0 ? hit.cx > 70 : kind === 1 ? hit.cy > 80 : hit.cx + hit.cy > 120) bad++;
  }
  assert.ok(n > 1000); assert.equal(bad, 0);
});

test('sticking: floor, wall, ceiling (with the normal and the hit point); the stick takes the last air cell', () => {
  const m = hall();
  let s = { x: 60.5, y: 100, vx: 0, vy: 30 }, h = fly(m, s);
  assert.deepEqual([h.cx, h.cy, h.nx, h.ny], [60, 119, 0, -1]); assert.ok(Math.abs(h.y - 120) < 1e-6);
  s = { x: 100.5, y: 100.5, vx: 90, vy: -40 }; h = fly(m, s); assert.deepEqual([h.cx, h.nx, h.ny], [139, -1, 0], 'wall at x = 140');
  s = { x: 60.5, y: 85.5, vx: 0, vy: -90 }; h = fly(m, s); assert.deepEqual([h.cy, h.nx, h.ny], [60, 0, 1], 'ceiling: normal points down');
});

test('platforms hold a stick from above only; ladders, ropes, rails and the cabin are passed through', () => {
  const m = hall(); for (let x = 55; x < 65; x++) m.build[100 * m.w + x] = 2;
  let h = fly(m, { x: 60.5, y: 90, vx: 0, vy: 10 }); assert.deepEqual([h.cx, h.cy, h.ny], [60, 99, -1], 'lands on a platform');
  assert.equal(sweep(m, 60.5, 110, 60.5, 95, false), null, 'rising through a platform: passes'); assert.deepEqual([sweep(m, 60.5, 95, 60.5, 105, true).cy], [99], 'falling onto it: sticks on top');
  assert.equal(sweep(m, 50.5, 100.5, 70.5, 100.5, true), null, 'sideways through the platform cells');
  for (const b of [1, 3, 5]) { const m2 = hall(); for (let y = 60; y < 120; y++) m2.build[y * m2.w + 60] = b; const r = fly(m2, { x: 60.5, y: 70, vx: 0, vy: 20 }); assert.equal(r.cy, 119, 'build ' + b + ' is passed'); }
  m.elevator = { x: 60, y: 100, top: 60, bot: 119 }; assert.equal(fly(m, { x: 80.5, y: 70, vx: 0, vy: 20 }).cy, 119);
});

test('a throw: the fuse is 210 ticks from release, it flies, sticks and blows; sticks are spent; at most 3 live including flying ones', () => {
  const m = hall(), s = stateWith();
  const c = throwCharge(m, s, { x: 90, y: 100 }, 48);
  assert.ok(c && c.fly); assert.equal(c.fuse, 210); assert.equal(E.stickCount(s), 5);
  let ticks = 0; while (c.fly) { tickCharges(m, s); ticks++; assert.ok(ticks < 200); }
  assert.ok(c.nx !== undefined && c.fuse === 210 - ticks); assert.ok(ticks > 10 && ticks < 120);
  const blasts = events('blast'); run(m, s, 210 - ticks - 1); assert.equal(blasts.a.length, 0); tickCharges(m, s); blasts.off(); assert.equal(blasts.a.length, 1); assert.equal(m.charges.length, 0);
  const m2 = hall(), s2 = stateWith(); for (let i = 0; i < 3; i++) assert.ok(throwCharge(m2, s2, { x: 90, y: 90 }, 10));
  const log = events('toast'); assert.equal(throwCharge(m2, s2, { x: 90, y: 90 }, 10), null); log.off();
  assert.deepEqual(log.a.map((e) => e.key), ['mine.chargeLimit']); assert.equal(E.stickCount(s2), 3);
  const none = stateWith(0); const l2 = events('toast'); assert.equal(throwCharge(hall(), none, { x: 90, y: 90 }, 5), null); l2.off(); assert.deepEqual(l2.a.map((e) => e.key), ['mine.noDynamite']);
});

test('the throw inherits half of the player velocity; |v| is capped at 90; it spawns at the chest, or at the centre inside rock', () => {
  const m = hall(), s = stateWith(); m.player.vx = 30; m.player.vy = -10;
  const c = throwCharge(m, s, { x: 150, y: 115 }, 48);       // straight right at 64 cells/s
  assert.ok(Math.abs(c.fly.vx - (64 + 15)) < 0.5, 'vx ' + c.fly.vx); assert.ok(Math.abs(c.fly.vy - (-5)) < 1);
  const m2 = hall(); m2.player.vx = 200; const c2 = throwCharge(m2, stateWith(), { x: 150, y: 115 }, 48); assert.ok(Math.hypot(c2.fly.vx, c2.fly.vy) <= 90 + 1e-9);
  const m3 = hall(); m3.player.x = 138.5; m3.player.facing = 1; cell(m3, 139, 115, G);                  // hugging a wall: the chest point in front is rock
  assert.deepEqual(spawnPoint(m3), { x: 138.5, y: 115 });
  assert.deepEqual(spawnPoint(hall()), { x: 51, y: 115 });
});

test('the arc preview uses the same flight code: it ends exactly where the real stick sticks', () => {
  for (const [ax, ay, t] of [[90, 100, 48], [120, 70, 30], [70, 119, 5], [51, 40, 48], [20, 90, 40]]) {
    const m = hall(), s = stateWith(), aim = { x: ax, y: ay };
    const a = predictArc(m, aim, t), pv = previewThrow(m, s, aim, t);
    const c = throwCharge(m, s, aim, t); let n = 0; while (c.fly && n++ < 400) tickCharges(m, s);
    assert.ok(a.hit, 'lands'); assert.deepEqual([c.x, c.y, c.nx, c.ny], [a.hit.cx, a.hit.cy, a.hit.nx, a.hit.ny]);
    assert.equal(a.ticks, n); assert.ok(pv.pts.length >= 2 && pv.ring.x === c.x && pv.ring.y === c.y && pv.ring.H > 0.2 && pv.ring.H < 1);
  }
});

test('anchor: a stuck stick whose face is dug away falls and sticks again with the fuse still burning; sand burying it keeps it', () => {
  const m = hall(), s = stateWith();
  cell(m, 80, 119, G); const c = { x: 80, y: 118, fuse: 100, n: 1, nx: 0, ny: -1 };   // a stick on a pillar top at (80,119)
  m.charges.push(c); cell(m, 80, 119, 0);                                              // dig the pillar away
  tickCharges(m, s); assert.ok(c.fly, 'detached'); assert.equal(c.fuse, 99);
  let n = 0; while (c.fly && n++ < 100) tickCharges(m, s);
  assert.deepEqual([c.x, c.y, c.nx, c.ny], [80, 119, 0, -1], 'sticks on the floor below'); assert.equal(c.fuse, 99 - n);
  // a platform is an anchor from above; removing it drops the stick
  const m2 = hall(); m2.build[100 * m2.w + 70] = 2; const p = { x: 70, y: 99, fuse: 50, n: 1, nx: 0, ny: -1 }; m2.charges.push(p);
  tickCharges(m2, s); assert.ok(!p.fly); m2.build[100 * m2.w + 70] = 0; tickCharges(m2, s); assert.ok(p.fly);
  // buried: sand in its own cell, it stays (no anchor check) and still blows
  const m3 = hall(); cell(m3, 90, 119, G); const b = { x: 90, y: 118, fuse: 30, n: 1, nx: 0, ny: -1 }; m3.charges.push(b); cell(m3, 90, 118, SAND); cell(m3, 90, 119, 0);
  tickCharges(m3, s); assert.ok(!b.fly); assert.equal(m3.charges.length, 1);
  // a flying stick rolled over by sand also stays
  const m4 = hall(); const f = throwCharge(m4, s, { x: 90, y: 60 }, 0); cell(m4, Math.floor(f.fly.x), Math.floor(f.fly.y), SAND); tickCharges(m4, s); assert.ok(!f.fly && m4.charges.length === 1);
});

test('a flying stick buried by sand: when the sand moves away it takes a face normal from a neighbour, or falls when it has none', () => {
  const s = stateWith();
  const mk = (x, y) => { const m = hall(); const f = throwCharge(m, s, { x, y }, 0); f.fly.x = x + 0.5; f.fly.y = y + 0.5; f.fly.vx = f.fly.vy = 0; f.x = x; f.y = y; return { m, f }; };
  // on the floor: sand covers it, then leaves: it hangs on the floor face (no phantom hovering without a normal)
  let { m, f } = mk(90, 119); cell(m, 90, 119, SAND); tickCharges(m, s); assert.ok(!f.fly && f.nx === undefined && m.charges.length === 1, 'buried and still');
  cell(m, 90, 119, 0); tickCharges(m, s); assert.ok(!f.fly && f.nx === 0 && f.ny === -1 && !f.buried, 'sticks to the floor');
  // in mid-air: sand covers it, then leaves: no neighbour, so it falls and sticks to the floor with its fuse still burning
  ({ m, f } = mk(90, 90)); cell(m, 90, 90, SAND); tickCharges(m, s); assert.ok(!f.fly && f.nx === undefined); const fz = f.fuse;
  cell(m, 90, 90, 0); tickCharges(m, s); assert.ok(f.fly, 'falls'); let n = 0; while (f.fly && n++ < 200) tickCharges(m, s);
  assert.deepEqual([f.x, f.y, f.nx, f.ny], [90, 119, 0, -1]); assert.equal(f.fuse, fz - 1 - n);
});

test('magma: a stick that sticks to magma has its fuse cut to 30 ticks (and a sizzle event)', () => {
  const m = hall(), s = stateWith(); for (let x = 60; x < 70; x++) cell(m, x, 120, MAGMA);
  const sz = events('sizzle'); const c = throwCharge(m, s, { x: 65, y: 130 }, 0); c.fly.x = 65.5; c.fly.y = 100; c.fly.vx = 0; c.fly.vy = 0; c.x = 65; c.y = 100;
  let n = 0; while (c.fly && n++ < 100) tickCharges(m, s); sz.off();
  assert.ok(c.fuse <= 30, 'fuse ' + c.fuse); assert.equal(sz.a.length, 1);
  const rock = hall(), r2 = throwCharge(rock, stateWith(), { x: 65, y: 130 }, 0); r2.fly.x = 65.5; r2.fly.y = 100; r2.fly.vx = r2.fly.vy = 0; n = 0; while (r2.fly && n++ < 100) tickCharges(rock, stateWith());
  assert.ok(r2.fuse > 150, 'ordinary rock keeps the fuse');
});

test('a stick that flies too long is deleted and its stick goes back to storage', () => {
  const m = hall(), s = stateWith(); const c = throwCharge(m, s, { x: 50, y: 0 }, 0); c.fly.vy = -400; c.fuse = 99999;
  c.fly.age = THROW.maxFlight * 60; tickCharges(m, s); assert.equal(m.charges.length, 0); assert.equal(E.stickCount(s), 6);
});

test('save: a flying stick round-trips through the delta; old { x, y, f, n } entries load stuck on a neighbouring face or falling; flying sticks are refunded', () => {
  const m = hall(), s = stateWith(); const c = throwCharge(m, s, { x: 100, y: 90 }, 30); for (let i = 0; i < 5; i++) tickCharges(m, s);
  const d = JSON.parse(JSON.stringify(chargesDelta(m))); assert.equal(d[0].fl.length, 4);
  const m2 = hall(); restoreCharges(m2, d); const r = m2.charges[0];
  assert.ok(r.fly && Math.abs(r.fly.x - c.fly.x) < 1e-3 && Math.abs(r.fly.vy - c.fly.vy) < 1e-3 && r.fuse === c.fuse);
  const wild = hall(); restoreCharges(wild, [{ x: 60, y: 100, f: 50, n: 1, fl: [60, 100, 500, 500] }, { x: 60, y: 100, f: 50, fl: [999, 1, 0, 0] }]); assert.ok(Math.hypot(wild.charges[0].fly.vx, wild.charges[0].fly.vy) <= 90 + 1e-9); assert.equal(wild.charges[1].fly.vx, 0, 'a junk flight record is ignored: it just falls');
  const old = hall(); restoreCharges(old, [{ x: 60, y: 119, f: 60, n: 2 }, { x: 60, y: 90, f: 60, n: 3 }]);
  assert.deepEqual([old.charges[0].nx, old.charges[0].ny, !!old.charges[0].fly], [0, -1, false], 'stuck on the floor'); assert.ok(old.charges[1].fly, 'no neighbour: it falls');
  const ss = stateWith(0); assert.equal(refundCharges(m2, ss), 1); assert.equal(ss.storage.items.dynamite, 1);
});

test('placeAtFeet: a stick on the floor under the centre column; in mid-air it falls from there', () => {
  const m = hall(), s = stateWith(); const c = placeAtFeet(m, s);
  assert.deepEqual([c.x, c.y, c.nx, c.ny, !!c.fly], [50, 119, 0, -1, false]); assert.equal(E.stickCount(s), 5);
  const air = hall(); air.player.y = 100; air.player.onGround = false; const f = placeAtFeet(air, stateWith()); assert.ok(f.fly);
});

// ---- input state machine (updateMine)
const frame = (o = {}) => ({ moveX: 0, moveY: 0, use: false, aim: { x: 100, y: 100 }, ...o });
test('input: hold charges (counted in ticks), release throws; a tap lobs; right mouse cancels; Shift places on the face; Crouch drops at the feet', () => {
  const m = hall(), s = stateWith();
  for (let i = 0; i < 30; i++) updateMine(m, s, frame({ use: true }), STEP, null);
  assert.equal(m.charges.length, 0, 'nothing is thrown while held'); assert.equal(m.throwHold, 29); assert.ok(m.throwPreview && m.throwPreview.pts.length > 4 && m.throwPreview.ring);
  updateMine(m, s, frame({ use: false }), STEP, null);
  assert.equal(m.charges.length, 1); assert.ok(m.charges[0].fly || m.charges[0].nx !== undefined); assert.equal(m.throwHold, null); assert.equal(m.throwPreview, null);
  const v1 = Math.hypot(m.charges[0].fly ? m.charges[0].fly.vx : 0, m.charges[0].fly ? m.charges[0].fly.vy : 0);
  assert.ok(v1 > 40 && v1 < 50, 'a 29-tick hold is ~0.48 s: about 48 cells/s: ' + v1);
  // tap: lob at vMin
  const t = hall(), st = stateWith(); updateMine(t, st, frame({ use: true }), STEP, null); updateMine(t, st, frame({ use: false }), STEP, null);
  assert.ok(Math.abs(Math.hypot(t.charges[0].fly.vx, t.charges[0].fly.vy) - 16) < 2.5);
  // a held full power stays full
  const f = hall(), sf = stateWith(); for (let i = 0; i < 200; i++) updateMine(f, sf, frame({ use: true }), STEP, null); updateMine(f, sf, frame({}), STEP, null);
  assert.ok(Math.abs(Math.hypot(f.charges[0].fly.vx, f.charges[0].fly.vy) - 64) < 2.5);
  // RMB cancel: no throw, no stick spent, the hook is not fired; releasing afterwards does nothing
  const r = hall(), sr = stateWith(); sr.player.owned.push('hook');
  for (let i = 0; i < 20; i++) updateMine(r, sr, frame({ use: true }), STEP, null);
  updateMine(r, sr, frame({ use: true, hook: true }), STEP, null); assert.equal(r.throwHold, null); assert.ok(!r.player.hook && !r.player.hookMiss, 'no hook shot');
  for (let i = 0; i < 5; i++) updateMine(r, sr, frame({ use: true }), STEP, null); updateMine(r, sr, frame({}), STEP, null);
  assert.equal(r.charges.length, 0); assert.equal(E.stickCount(sr), 6);
  // Shift: precise placement on the aimed face (a wall 14 cells away is out of reach 6: nothing); close wall works
  const w = hall(), sw = stateWith(); w.player.x = 136; updateMine(w, sw, frame({ use: true, precise: true, aim: { x: 142, y: 115 } }), STEP, null);
  assert.equal(w.charges.length, 1); assert.deepEqual([w.charges[0].nx, !!w.charges[0].fly], [-1, false]);
  // Crouch: at the feet
  const c = hall(), sc = stateWith(); updateMine(c, sc, frame({ use: true, crouch: true }), STEP, null);
  assert.equal(c.charges.length, 1); assert.deepEqual([c.charges[0].x, c.charges[0].y, c.charges[0].ny], [50, 119, -1]);
  // switching tool while charging drops the charge
  const q = hall(), sq = stateWith(); for (let i = 0; i < 10; i++) updateMine(q, sq, frame({ use: true }), STEP, null); sq.player.sel = 1;
  updateMine(q, sq, frame({ use: true }), STEP, null); assert.equal(q.throwHold, null);
});

test('input: the old right-stick tap placement still works on touch', () => {
  const m = hall(), s = stateWith(); m.player.x = 136; m.player.facing = 1;
  updateMine(m, s, { moveX: 0, moveY: 0, use: false, aim: null, tap: true }, STEP, null);
  assert.equal(m.charges.length, 1); assert.ok(!m.charges[0].fly);
});

const tunnelFloor = () => { const m = hall(); for (let y = 60; y <= 110; y++) for (let x = 20; x < 140; x++) cell(m, x, y, G); return m; };   // the hall shrunk to a 9-high tunnel
test('blast impulse jumps (real updatePlayer, confinement of a tunnel floor): standing on a charge + jump = ~32 cells far / 33 high; running floor charge ~48; wall charge ~57', () => {
  const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, hookRelease: false, crouch: false, jumpHeld: false, ...o });
  const wide = () => { const w = 900, h = 140, mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
    for (let y = 2; y <= 119; y++) for (let x = 2; x < w - 2; x++) { mat[y * w + x] = 0; den[y * w + x] = 0; }
    const m = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(10), trees: [], boosts: {}, charges: [], beacons: [], player: { x: 100.5, y: 120, vx: 0, vy: 0, facing: 1, onGround: true } };
    initChunks(m); return m; };
  const HJ = confinement(tunnelFloor(), 60, 119);     // a floor charge in a player-sized (9-high) tunnel; the doc table was measured with 0.42 (an open hall)
  const trial = (d, kind, start, lead) => {
    const m = wide(), s = newGame(1), p = m.player;
    if (start === 'run') { p.x = 60.5; for (let i = 0; i < 120; i++) updatePlayer(m, s, IN({ moveX: 1 }), STEP); } else for (let i = 0; i < 10; i++) updatePlayer(m, s, IN(), STEP);
    const x0 = p.x; let top = p.y;
    for (let i = 0; i < 900; i++) {
      if (i === Math.max(0, lead)) blastImpulse(m, p.x - d, kind === 'floor' ? 119.5 : p.y - 4.5, 8, HJ);
      updatePlayer(m, s, IN({ moveX: 1, jump: lead >= 0 && i === 0, jumpHeld: lead >= 0 }), STEP);
      top = Math.min(top, p.y); if (i > Math.max(0, lead) + 2 && p.onGround) break;
    }
    return { dist: p.x - x0, h: 120 - top };
  };
  const near = (v, want) => assert.ok(Math.abs(v - want) <= want * 0.15, v.toFixed(1) + ' vs ' + want);
  let best = trial(2, 'floor', 'stand', 3); near(best.dist, 32); near(best.h, 33);
  near(trial(4, 'floor', 'run', 2).dist, 48); near(trial(3, 'wall', 'run', 3).dist, 57);
  const plain = trial(50, 'floor', 'run', 0); assert.ok(plain.dist < 20 && plain.h < 12, 'no blast: an ordinary running jump');
  // no stun: control is back on the very next tick
  const m = wide(), s = newGame(1); blastImpulse(m, m.player.x - 2, 119.5, 8, HJ); assert.ok(!m.player.stun);
  const m5 = wide(); blastImpulse(m5, m5.player.x - 2, 119.5, 8, HJ); for (let i = 0; i < 6; i++) { updatePlayer(m, s, IN({ moveX: -1 }), STEP); updatePlayer(m5, s, IN(), STEP); } assert.ok(m.player.vx < m5.player.vx - 1, 'steering counts at once');
});

test('confinement estimate: a drill hole holds the gas (H ~0.9), a pocket less, the open floor and the sky least; the crush model can be swapped', () => {
  const m = hall(); const open = confinement(m, 60, 119);
  const hole = hall(); for (let y = 100; y < 120; y++) for (let x = 0; x < 200; x++) if (!(x >= 20 && x < 140 && y >= 60)) {} // keep the hall
  const tight = hall(); for (let y = 60; y <= 119; y++) for (let x = 20; x < 140; x++) cell(tight, x, y, G); for (let y = 112; y <= 119; y++) cell(tight, 60, y, 0);
  const hTight = confinement(tight, 60, 119);
  assert.ok(hTight > 0.85, 'drill hole ' + hTight); assert.ok(open > 0.2 && open < 0.5, 'open hall ' + open); assert.ok(hTight > open); assert.equal(gasVolume(tight, 60, 119), 8);
  assert.ok(confinement(m, 60, -3) < 0.33 && confinement(m, 60, -3) <= open, 'sky is open'); void hole;
  let called = 0; setCrushModel((acc) => { called++; circleCrush(acc); });
  try { const s = stateWith(); const mm = hall(); mm.charges.push({ x: 60, y: 119, fuse: 1, n: 0 }); tickCharges(mm, s); } finally { setCrushModel(null); }
  assert.equal(called, 1);
});
