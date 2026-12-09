// Momentum movement: air momentum, limited air control, ground skid, Tarzan swing + release, sub-stepped free flight (no tunnelling), wall / ceiling slide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { updatePlayer, blocked } from '../js/mine/model/physics.js';
import { newGame } from '../js/shared/state.js';
import { tuning, TUNING_RANGES, TUNING_VERSION } from '../js/shared/dev/tuning.js';
import { loadTuning, saveTuning } from '../js/shared/dev/panel.js';

const G = MAT_INDEX.granite;
/** w x h of granite; `carve(air)` opens boxes (inclusive). Player feet at (px, py). */
function world(w, h, carve, px, py) {
  const mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
  const mine = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(10), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: px, y: py, vx: 0, vy: 0, facing: 1, onGround: false }, digCd: 0, buildCd: 0, lastUse: false };
  carve((x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { mat[y * w + x] = 0; den[y * w + x] = 0; } });
  initChunks(mine);
  return mine;
}
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, hookRelease: false, crouch: false, jumpHeld: false, ...o });
const owner = (lvl = 0) => { const s = newGame(1); s.player.owned = ['hook']; s.player.upgrades.hookLen = lvl; return s; };
/** A long flat hall: air x 20..580, y 20..119, floor top at y = 120. */
const hall = (px = 60.5, py = 120) => world(600, 140, (air) => air(20, 20, 580, 119), px, py);
const run = (m, s, n, hz, input, check) => { for (let i = 0; i < n; i++) { updatePlayer(m, s, typeof input === 'function' ? input(i) : input, 1 / hz); if (check) check(m, i); } };

test('tuning: the momentum values are F4 sliders; values saved under older defaults are ignored', () => {
  for (const k of ['airAccel', 'airDrag', 'airBrake', 'skidFriction', 'hookMaxSpeed', 'releaseKick', 'hookPump', 'hookDrag']) assert.ok(typeof tuning[k] === 'number' && TUNING_RANGES[k], k);
  assert.ok(!('accelAir' in tuning), 'the old snap-style air acceleration is gone');
  const store = {}; const ls = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const keep = { ...tuning };
  try {
    store['kaivos:tuning'] = JSON.stringify({ ...tuning, hookMaxSpeed: 60 });                     // an old save without a version
    loadTuning(ls); assert.equal(tuning.hookMaxSpeed, keep.hookMaxSpeed, 'stale save ignored');
    tuning.hookMaxSpeed = 70; saveTuning(ls); tuning.hookMaxSpeed = keep.hookMaxSpeed;
    assert.equal(JSON.parse(store['kaivos:tuning'])._v, TUNING_VERSION); loadTuning(ls); assert.equal(tuning.hookMaxSpeed, 70, 'a current save loads');
  } finally { Object.assign(tuning, keep); }
});

test('air momentum: a running jump keeps its speed after the keys are released; air control steers but never pushes past the run speed', () => {
  for (const hz of [60, 30]) {
    const m = hall(), s = owner(), p = m.player; p.onGround = true;
    run(m, s, hz, hz, IN({ moveX: 1 }));                                                    // a second of running: full run speed
    assert.ok(Math.abs(p.vx - tuning.runSpeed) < 1e-6, 'run speed ' + p.vx);
    updatePlayer(m, s, IN({ moveX: 1, jump: true, jumpHeld: true }), 1 / hz);
    const x0 = p.x; let t = 0;
    while (!p.onGround && t < 3) { updatePlayer(m, s, IN({ jumpHeld: true }), 1 / hz); t += 1 / hz; }   // keys released in the air
    assert.ok(t > 0.6, 'a real jump: ' + t);
    // keys released at the run speed: a gentle air brake (airBrake), so it coasts ~ v^2 / (2 brake) cells instead of stopping dead
    const coast = tuning.runSpeed * tuning.runSpeed / (2 * tuning.airBrake);
    assert.ok(p.x - x0 > coast * 0.7, `coasted on: ${p.x - x0} cells in ${t} s (expected ~${coast})`);
    // from a standstill in the air, holding a direction tops out at the run speed
    const a = hall(60.5, 40), q = a.player; let top = 0;
    run(a, s, hz, hz, IN({ moveX: 1 }), () => { top = Math.max(top, q.vx); });
    assert.ok(top <= tuning.runSpeed + 1e-9 && top > tuning.runSpeed * 0.9, 'air control tops out at the run speed: ' + top);
    // a fast body is not slowed by holding the same way (only the light drag), and only gradually by holding the other way
    const b = hall(60.5, 40), r = b.player, n = Math.round(hz / 4); r.vx = 60; run(b, s, n, hz, IN({ moveX: 1 }));
    assert.ok(r.vx < 60 && r.vx > 60 * Math.exp(-tuning.airDrag * n / hz) - 1e-6, 'same way: only drag ' + r.vx);
    const c = hall(60.5, 40), u = c.player; u.vx = 22; run(c, s, Math.round(hz / 10), hz, IN({ moveX: -1 }));
    assert.ok(u.vx > 5 && u.vx < 22 - tuning.airAccel * 0.08, 'the other way: gradual brake ' + u.vx);
  }
});

test('ground: walking feel unchanged (accel to run speed, quick stop); a landing faster than the run speed skids, the other way brakes harder', () => {
  const s = owner();
  const m = hall(), p = m.player; p.onGround = true;
  run(m, s, 6, 60, IN({ moveX: 1 })); assert.ok(Math.abs(p.vx - 22) < 1e-6, 'run speed in 0.1 s');
  run(m, s, 7, 60, IN()); assert.equal(p.vx, 0, 'idle stops within 0.12 s');
  const slide = (vx, inp) => { const a = hall(), q = a.player; q.onGround = true; q.vx = vx; const x0 = q.x; let t = 0; while (Math.abs(q.vx) > 0 && t < 3) { updatePlayer(a, s, inp, 1 / 60); t += 1 / 60; } return { d: q.x - x0, t }; };
  const walk = slide(22, IN()), skid = slide(70, IN()), brake = slide(70, IN({ moveX: -1 }));
  assert.ok(skid.d > walk.d + 8, `skids further: ${skid.d} vs ${walk.d}`);
  assert.ok(skid.t < 0.6, 'but only briefly: ' + skid.t);
  assert.ok(brake.d < skid.d * 0.7, `the other way brakes harder: ${brake.d} vs ${skid.d}`);
});

test('Tarzan: a 32-cell rope swing released on the upswing flies a long arc (>= 25 cells) and stays bounded, at 30 and 60 Hz', () => {
  const H = TOOLS.hook.hook;
  for (const hz of [60, 30]) for (const pump of [0, 1]) for (const relDeg of [20, 45]) {
    const m = world(800, 200, (air) => air(20, 100, 780, 139), 0, 0), s = owner(), p = m.player;   // ceiling at y 100, floor top at y 140
    p.x = 200.5 - 31.4; p.y = 111; p.hook = { cx: 200, cy: 99, ax: 200.5, ay: 100, len: 32, kind: 'solid' };   // pivot 6 below the anchor, 31.4 to the left
    let maxV = 0, rx = null, ry = 0, minY = 1e9;
    for (let i = 0; i < hz * 8; i++) {
      const h = p.hook;
      if (h) {
        if (Math.atan2(p.x - h.ax, p.y - 5 - h.ay) * 180 / Math.PI >= relDeg && p.vx > 0) { rx = p.x; ry = p.y; updatePlayer(m, s, IN({ jump: true, jumpKey: true, jumpHeld: true }), 1 / hz); continue; }
        updatePlayer(m, s, IN({ moveX: pump }), 1 / hz); maxV = Math.max(maxV, Math.hypot(p.vx, p.vy));
      } else {
        updatePlayer(m, s, IN({ jumpHeld: true }), 1 / hz); minY = Math.min(minY, p.y);
        assert.ok(!blocked(m, p.x, p.y), 'never inside rock');
        if (p.onGround) break;
      }
    }
    assert.ok(rx !== null && p.onGround, 'released and landed');
    const travel = p.x - rx, rise = ry - minY;
    assert.ok(travel >= 25, `${hz} Hz pump ${pump} at ${relDeg} deg: flew ${travel} cells`);
    assert.ok(maxV <= tuning.hookMaxSpeed + 1e-6, 'top speed ' + maxV);
    assert.ok(rise <= 47 * 47 * H.vyCap * H.vyCap / 220 + 1 && 100 - (minY - 5) <= H.over * 32 + 8, `bounded height: rise ${rise}, chest ${100 - (minY - 5)} above the anchor`);
  }
});

test('a hooked pendulum neither gains nor loses height by itself (plain gravity on a taut rope), even without drag', () => {
  const keep = tuning.hookDrag; tuning.hookDrag = 0;
  try {
    for (const hz of [60, 30]) {
      const m = world(400, 200, (air) => air(20, 20, 380, 180), 0, 0), s = owner(), p = m.player;
      p.x = 200.5 - 22; p.y = 20 + 22 + 5; p.hook = { cx: 200, cy: 19, ax: 200.5, ay: 20, len: Math.hypot(22, 22), kind: 'solid' };   // 45 degrees
      let first = 1e9, last = 1e9;
      run(m, s, hz * 20, hz, IN(), (mm, i) => { const y = mm.player.y; if (i < hz * 3) first = Math.min(first, y); if (i > hz * 17) last = Math.min(last, y); });
      assert.ok(Math.abs(last - first) < 1.5, `${hz} Hz: top of the swing ${first} -> ${last}`);
    }
  } finally { tuning.hookDrag = keep; }
});

test('no tunnelling: free flight at top speed into 1-cell walls, floors and ceilings, at 30 and 60 Hz; walls only kill the normal speed (slide)', () => {
  const s = owner(), V = tuning.hookMaxSpeed * 1.5;
  for (const hz of [30, 60]) {
    const m = world(300, 200, (air) => air(20, 20, 280, 180), 100, 100);
    for (let y = 20; y <= 180; y++) m.mat[y * m.w + 150] = G;                                    // a 1-cell wall at x = 150
    const p = m.player; p.x = 140; p.y = 100; p.vx = V; p.vy = -20;
    let vyAtWall = null;
    run(m, s, hz, hz, IN({ moveX: 1 }), (mm) => {
      assert.ok(mm.player.x < 148.6, 'stopped by the wall: ' + mm.player.x); assert.ok(!blocked(mm, mm.player.x, mm.player.y));
      if (vyAtWall === null && mm.player.vx === 0) vyAtWall = mm.player.vy;
    });
    assert.ok(vyAtWall !== null && vyAtWall !== 0, 'the wall kills vx only, the body keeps moving vertically: ' + vyAtWall);
    // diagonal at top speed into the wall from the other side
    p.x = 165; p.y = 60; p.vx = -V; p.vy = 40;
    run(m, s, hz, hz, IN(), (mm) => { assert.ok(mm.player.x > 151.4, 'other side: ' + mm.player.x); assert.ok(!blocked(mm, mm.player.x, mm.player.y)); });
    // a 1-cell floor (thin slab) under a fast fall, and a 1-cell ceiling over a fast rise: never passed, vx kept (slide)
    const f = world(300, 200, (air) => air(20, 20, 280, 180), 100, 100);
    for (let x = 20; x <= 280; x++) f.mat[120 * f.w + x] = G;
    const q = f.player; q.x = 60; q.y = 100; q.vx = 30; q.vy = tuning.maxFall;
    let vxLand = null;
    run(f, s, hz / 2, hz, IN(), (mm) => { assert.ok(mm.player.y <= 120 + 1e-6, 'never through the floor slab: ' + mm.player.y); assert.ok(!blocked(mm, mm.player.x, mm.player.y)); if (vxLand === null && mm.player.onGround) vxLand = mm.player.vx; });
    assert.ok(q.onGround && vxLand > 20, 'landed on the slab still moving sideways: ' + vxLand);
    q.x = 60; q.y = 140; q.vx = 30; q.vy = -V; q.onGround = false;
    let vxAtCeil = null;
    run(f, s, hz / 4, hz, IN(), (mm) => { assert.ok(mm.player.y - 8 >= 121 - 1e-6, 'never through the ceiling slab: ' + mm.player.y); assert.ok(!blocked(mm, mm.player.x, mm.player.y)); if (vxAtCeil === null && mm.player.vy >= 0) vxAtCeil = mm.player.vx; });
    assert.ok(vxAtCeil > 20, 'the ceiling kills vy only: ' + vxAtCeil);
  }
});

test('the world side stops a flung body and zeroes its speed into the edge', () => {
  const m = world(120, 100, (air) => air(0, 20, 119, 79), 100, 60), s = owner(), p = m.player;
  for (let y = 20; y < 80; y++) { m.mat[y * m.w] = 0; m.mat[y * m.w + 119] = 0; }
  p.vx = 90; run(m, s, 60, 60, IN());
  assert.ok(p.x <= m.w - 1.5 - 2 + 1e-9 && p.vx === 0, `${p.x} ${p.vx}`);
});

test('air brake: no input and at or below the run speed brakes gently (airBrake); above the run speed only the light drag keeps acting', () => {
  const s = owner();
  for (const hz of [60, 30]) {
    const a = hall(60.5, 40), p = a.player; p.vx = 20; run(a, s, Math.round(hz * 0.2), hz, IN());
    assert.ok(Math.abs(p.vx - (20 - tuning.airBrake * 0.2) * Math.exp(-tuning.airDrag * 0.2)) < 0.5, 'brakes at airBrake: ' + p.vx);
    run(a, s, hz, hz, IN({ jumpHeld: true })); assert.equal(Math.sign(p.vx) * p.vx >= 0, true); assert.ok(Math.abs(p.vx) < 1e-9 || p.vx > 0, 'never reverses: ' + p.vx);
    const b = hall(60.5, 40), q = b.player; const n = Math.round(hz * 0.25); q.vx = 60; run(b, s, n, hz, IN());
    assert.ok(q.vx > 60 * Math.exp(-tuning.airDrag * n / hz) - 1e-6, 'a flung body keeps its momentum: ' + q.vx);
  }
});

test('swing pumped from rest with D held: the energy correction neither freezes the swing near the top nor creeps up (30 and 60 Hz, 60 s)', () => {
  for (const hz of [60, 30]) {
    const m = world(400, 200, (air) => air(20, 20, 380, 180), 200.5, 70), s = owner(), p = m.player;
    p.hook = { cx: 200, cy: 19, ax: 200.5, ay: 20, len: 45, kind: 'solid', age: 1, taut: true }; p.y = 20 + 45 + 5;   // hanging straight down, at rest
    const ang = () => Math.abs(Math.atan2(p.x - 200.5, p.y - 5 - 20));
    let turned = null, prev = 0, max30 = 0, max60 = 0, t = 0;
    for (let i = 0; i < hz * 60; i++, t += 1 / hz) {
      updatePlayer(m, s, IN({ moveX: 1 }), 1 / hz);
      assert.ok(p.hook, 'rope still held at ' + t);
      const a = ang();
      if (turned === null && i > hz / 2 && a < prev - 1e-3 && prev > 0.3) turned = t;      // it comes back down after its first rise
      prev = a; if (t < 30) max30 = Math.max(max30, a); max60 = Math.max(max60, a);
    }
    assert.ok(turned !== null && turned < 3, `${hz} Hz: turns back within 3 s: ${turned}`);
    assert.ok(max60 <= max30 + 0.02, `${hz} Hz: max angle ${max30} (first 30 s) -> ${max60} (60 s): no creep`);
  }
});
