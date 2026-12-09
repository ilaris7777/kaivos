// Chunk T3: grappling hook (raycast, rope constraint, reel / swing / detach, controls, shop, save v11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, ownsTool, BUYABLE_TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { raycast, fireHook as fireHookRaw, hookMaxLen, anchorHolds, tickHookFx, previewHook } from '../js/mine/model/hook.js';
import { tuning } from '../js/shared/dev/tuning.js';
import { updatePlayer, blocked, knockPlayer } from '../js/mine/model/physics.js';
import { updateMine } from '../js/mine/model/mine.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { TOOL_LINES, toolEffectOf } from '../js/shop/data/upgrades.js';
import { createInputCore } from '../js/shared/input/actions.js';
import { attachPointer } from '../js/shared/input/pointer.js';
import { DEFAULT_BINDINGS, REBINDABLE, rebind, resolveBindings } from '../js/shared/input/bindings.js';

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
/** Test helper: shots in a row are not fire-rate limited (the cooldown has its own test, which uses fireHookRaw). */
const fireHook = (m, s, aim, assist) => { m.player.hookCd = 0; return fireHookRaw(m, s, aim, assist); };
const owner = (lvl = 0) => { const s = newGame(1); s.player.owned = ['hook']; s.player.upgrades.hookLen = lvl; return s; };
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, hookRelease: false, crouch: false, jumpHeld: false, ...o });
const dist = (m) => { const p = m.player, h = p.hook; return Math.hypot(p.x - h.ax, p.y - 5 - h.ay); };
/** Big open cave: air x 20..140, y 20..120 (ceiling rock above y = 20, floor rock from y = 121). */
const cave = (px = 80.5, py = 121) => world(160, 140, (air) => air(20, 20, 140, 120), px, py);
/** Run `n` steps at `hz`, calling check(mine) after each. */
function run(m, s, n, hz, input, check) {
  const dt = 1 / hz;
  for (let i = 0; i < n; i++) { updatePlayer(m, s, typeof input === 'function' ? input(i) : input, dt); if (check) check(m, i); }
}

test('hook: 900 $ tool, Pituus line 8 m -> 14 m in 5 levels (copper, tier-3 cost formula, base 150)', () => {
  assert.ok(BUYABLE_TOOLS.includes('hook')); assert.equal(TOOLS.hook.kind, 'hook'); assert.equal(E.TOOL_PRICES.hook, 900);
  const s = newGame(1); assert.equal(hookMaxLen(s), 32); s.player.upgrades.hookLen = 5; assert.equal(hookMaxLen(s), 56);
  assert.equal(hookMaxLen(s) / 4, 14); assert.equal(32 / 4, 8);
  const L = TOOL_LINES.hookLen; assert.equal(L.tool, 'hook'); assert.equal(L.maxLevel, 10); assert.equal(L.main, 'copper'); assert.equal(L.base, 150);
  let sum = 0;
  for (let l = 0; l < 5; l++) { const c = E.upgradeCost('hookLen', l); sum += c.money; assert.equal(c.money, Math.round(150 * Math.pow(1.45, l) / 10) * 10); assert.deepEqual(Object.keys(c.mats), [String(MAT_INDEX.copper)]); }
  assert.equal(E.upgradeCost('hookLen', 10), null); assert.equal(E.upgradeCost('hookLen', 5).slots.length, 1); assert.ok(sum > 1700 && sum < 1900);
  assert.equal(Math.round(toolEffectOf('hookLen', 5).value), 175);
  assert.equal(E.canBuyUpgrade(newGame(1), 'hookLen').reason, 'notOwned');
  const b = newGame(1); b.money = 899; assert.equal(E.buyTool(b, 'hook').reason, 'money'); b.money = 900;
  assert.ok(E.buyTool(b, 'hook').ok); assert.equal(b.money, 0); assert.ok(ownsTool(b, 'hook')); assert.ok(b.player.hotbar.includes('hook'));
});

test('raycast: catches the first solid cell within range, never air, never through a wall', () => {
  const m = cave();
  const r = raycast(m, 80.5, 60, 0, -1, 56);
  assert.ok(!r.miss); assert.equal(r.cx, 80); assert.equal(r.cy, 19); assert.ok(Math.abs(r.t - 40) < 1e-9); assert.ok(Math.abs(r.y - 20) < 1e-9);
  assert.equal(raycast(m, 80.5, 60, 0, -1, 32).miss, true, 'ceiling 40 cells away, rope only 32');
  assert.equal(raycast(m, 80.5, 115, 0, -1, 56).miss, true, 'ceiling 95 cells away');
  for (let y = 21; y <= 119; y++) m.mat[y * m.w + 100] = G;                      // a 1-cell wall at x = 100
  const w = raycast(m, 90.5, 70.5, 1, 0, 56); assert.equal(w.cx, 100); assert.equal(w.cy, 70); assert.ok(Math.abs(w.t - 9.5) < 1e-9);
  for (let k = -150; k <= 150; k += 5) {                                          // every hit sits on solid rock and the ray never gets past the thin wall
    const q = raycast(m, 90.5, 70.5, Math.cos(k / 100), Math.sin(k / 100), 56);
    if (!q.miss) { assert.ok(m.mat[q.cy * m.w + q.cx] !== 0); assert.ok(q.cx <= 100 || Math.cos(k / 100) < 0, 'not through the wall'); }
  }
  for (let k = 0; k < 200; k++) { const a = k * 0.0317, q = raycast(m, 70.5, 60.5, Math.cos(a), Math.sin(a), 56); if (!q.miss) { const o = { x: 70.5, y: 60.5 }; for (let t = 0; t < q.t - 1e-6; t += 0.25) assert.equal(m.mat[Math.floor(o.y + Math.sin(a) * t) * m.w + Math.floor(o.x + Math.cos(a) * t)], 0, 'air all the way to the hit'); } }
});
test('raycast: structures (ladder, platform, rope) are caught, a beacon, air and the world edge are not', () => {
  const m = cave();
  for (const b of [1, 2, 3]) { m.build[70 * m.w + 90] = b; const r = raycast(m, 80.5, 70.5, 1, 0, 56); assert.equal(r.cx, 90); assert.equal(r.kind, 'structure'); }
  m.build[70 * m.w + 90] = 4; assert.equal(raycast(m, 80.5, 70.5, 1, 0, 80).cx, 141, 'the ray goes on to the cave wall');
  m.build[70 * m.w + 90] = 0; assert.equal(raycast(m, 80.5, 70.5, 1, 0, 80).kind, 'solid');
  const open = world(60, 60, (air) => air(0, 0, 59, 59), 30, 59);
  assert.equal(raycast(open, 30.5, 30, 0, -1, 56).miss, true); assert.equal(raycast(open, 30.5, 30, -1, 0, 56).miss, true); assert.equal(raycast(open, 30.5, 30, 0, 0, 56).miss, true);
});

test('fireHook: a hit anchors a taut rope; a miss only flicks; firing again re-aims or lets go', () => {
  const m = cave(80.5, 50), s = owner(), p = m.player;                                      // pivot (80.5, 45), ceiling 25 above
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit');
  assert.equal(p.hook.cy, 19); assert.ok(Math.abs(p.hook.len - 25) < 1e-9); assert.ok(Math.abs(dist(m) - p.hook.len) < 1e-9); assert.equal(p.hookMiss, null);
  const a0 = p.hook;
  assert.equal(fireHook(m, s, { x: 140, y: 45 }), 'miss', 'the cave wall is 60 cells away, the rope 32');   // a miss keeps the current anchor
  assert.equal(p.hook, a0, 'a miss while hooked does not let go'); assert.ok(p.hookMiss && p.hookMiss.t > 0);
  tickHookFx(p, 0.5); assert.equal(p.hookMiss, null, 'the flick is only visual and fades');
  p.hook = null;
  assert.equal(fireHook(m, s, { x: 100.5, y: 45 }), 'miss', 'open air 20 cells away'); assert.equal(p.hook, null);
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); const a1 = p.hook;
  assert.equal(fireHook(m, s, { x: 20, y: 45 }), 'miss'); assert.equal(p.hook, a1);
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); assert.notEqual(p.hook, a1);
  assert.equal(previewHook(m, s, { x: 80.5, y: 0 }).ok, true); assert.equal(previewHook(m, s, { x: 100, y: 45 }).ok, false);
});

test('rope length is never exceeded, at 30 and 60 Hz, while swinging, pumping and reeling', () => {
  for (const hz of [30, 60]) for (const lvl of [0, 5]) {
    const s = owner(lvl), m = cave(80.5, lvl ? 70 : 50), p = m.player;
    assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); const max = hookMaxLen(s);
    let swing = 0;
    run(m, s, 10 * hz, hz, (i) => IN({ moveX: Math.floor(i / (hz / 2)) % 2 ? -1 : 1, moveY: i > 6 * hz && i < 8 * hz ? -1 : i > 8 * hz && i < 9 * hz ? 1 : 0, jump: i > 6 * hz && i < 8 * hz }), (mm) => {
      assert.ok(mm.player.hook, 'still hooked');
      assert.ok(dist(mm) <= mm.player.hook.len + 1e-6, `${hz} Hz: ${dist(mm)} > ${mm.player.hook.len}`); assert.ok(mm.player.hook.len <= max + 1e-9);
      assert.ok(!blocked(mm, mm.player.x, mm.player.y), 'never inside rock'); swing = Math.max(swing, Math.abs(mm.player.x - 80.5));
    });
    assert.ok(swing > 3, `pumping makes it swing (${hz} Hz, level ${lvl}): ${swing}`);
  }
});
test('a hanging body swings like a pendulum through the lowest point', () => {
  const m = cave(100.5, 55), s = owner(5), p = m.player;
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit');                                  // pivot (100.5, 50), anchor on the ceiling around x 80: the body hangs off to the side
  let minX = 1e9, maxX = -1e9;
  run(m, s, 300, 60, IN(), (mm) => { minX = Math.min(minX, mm.player.x); maxX = Math.max(maxX, mm.player.x); assert.ok(dist(mm) <= mm.player.hook.len + 1e-6); });
  assert.ok(minX < p.hook.ax - 5 && maxX > p.hook.ax + 5, `swings through the lowest point: ${minX}..${maxX}`);
});
test('slack rope: a body closer than the length moves freely (plain free fall)', () => {
  const m = cave(80.5, 50), s = owner(), p = m.player;
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); p.hook.len = 30;                 // 25 from the anchor with 30 of rope
  const c = cave(80.5, 50); run(c, s, 12, 60, IN());                                       // the same body without a rope
  run(m, s, 12, 60, IN()); assert.ok(Math.abs(p.vy - c.player.vy) < 0.5, 'free fall: ' + p.vy + ' vs ' + c.player.vy); assert.ok(Math.abs(p.y - c.player.y) < 0.2); assert.ok(p.hook && dist(m) < 30);
});

test('reel: W / up shortens at 24 cells/s, S / down lengthens up to the longest rope; neither lets go; W is no jump', () => {
  const m = cave(80.5, 80), s = owner(5), p = m.player;
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); const L0 = p.hook.len; assert.equal(L0, 55);
  const W = IN({ moveY: -1, jump: true, jumpHeld: true });                                  // the W key: "jump" held but no jumpKey
  run(m, s, 30, 60, W); assert.ok(p.hook, 'W does not let go'); assert.ok(Math.abs(L0 - p.hook.len - 12) < 0.01, 'half a second = 12 cells: ' + (L0 - p.hook.len));
  assert.ok(p.y < 80 - 8, 'the body went up');
  run(m, s, 60, 60, IN({ moveY: 1, crouch: true })); assert.ok(p.hook); assert.equal(p.hook.len, 56 - 0, 'lengthening stops at the longest rope (14 m)');
  assert.ok(dist(m) <= 56 + 1e-6);
  run(m, s, 600, 60, W); assert.ok(p.hook.len >= 0.5 - 1e-9); assert.ok(!blocked(m, p.x, p.y));
});
test('the jump key (Space, not W) lets go with a small upward kick; the release button too; the anchor going away just drops the rope', () => {
  const s = owner(); let m = cave(80.5, 50); let p = m.player;
  assert.equal(fireHook(m, s, { x: 80.5, y: 0 }), 'hit'); run(m, s, 5, 60, IN({ moveY: -1, jump: true }));       // W
  assert.ok(p.hook); run(m, s, 15, 60, IN({ moveY: -1, jump: true })); updatePlayer(m, s, IN({ jump: true, jumpKey: true, moveY: -1 }), 1 / 60);   // held 0.33 s, taut: the kick
  assert.equal(p.hook, null); assert.ok(p.vy < -30, 'kick: ' + p.vy); assert.equal(p.onGround, false);
  m = cave(80.5, 50); p = m.player; fireHook(m, s, { x: 80.5, y: 0 }); run(m, s, 20, 60, IN()); updatePlayer(m, s, IN({ hookRelease: true }), 1 / 60); assert.equal(p.hook, null); assert.ok(p.vy < -30);
  m = cave(80.5, 50); p = m.player; fireHook(m, s, { x: 80.5, y: 0 }); assert.ok(anchorHolds(m, p.hook));
  m.mat[19 * m.w + 80] = 0; assert.equal(anchorHolds(m, p.hook), false);                                          // dug / blasted away
  updatePlayer(m, s, IN(), 1 / 60); assert.equal(p.hook, null); assert.ok(p.vy >= 0, 'no kick when the anchor vanished');
  m = cave(80.5, 50); p = m.player; m.build[40 * m.w + 90] = 2; assert.equal(fireHook(m, s, { x: 90.5, y: 40.5 }), 'hit'); assert.equal(p.hook.kind, 'structure');
  m.build[40 * m.w + 90] = 0; updatePlayer(m, s, IN(), 1 / 60); assert.equal(p.hook, null, 'a platform that is gone');
  m = cave(80.5, 50); p = m.player; fireHook(m, s, { x: 80.5, y: 0 }); knockPlayer(m, 80, 48, 10, 40, 1); assert.equal(p.hook, null, 'a blast knocks the hook loose');
});
test('while hooked a W / up press never jumps off the ground and a ladder does not catch the body', () => {
  const m = cave(80.5, 121), s = owner(5), p = m.player; p.onGround = true;
  for (let y = 60; y <= 120; y++) m.build[y * m.w + 80] = 1;                                  // a ladder next to the hook point
  assert.equal(fireHook(m, s, { x: 80.5, y: 60 }), 'hit');                                    // hooks the ladder's top
  assert.equal(p.hook.kind, 'structure');
  run(m, s, 6, 60, IN({ moveY: -1, jump: true }));
  assert.equal(p.climbing, false); assert.ok(p.hook);
});

test('a thin wall is never tunnelled while swinging or reeling fast, at 30 Hz', () => {
  const m = world(200, 140, (air) => air(20, 20, 180, 120), 90, 121);
  for (let y = 20; y <= 120; y++) m.mat[y * m.w + 100] = G;                                    // a 1-cell wall at x = 100
  const s = owner(5), p = m.player;
  p.x = 96; p.y = 80; p.hook = { cx: 90, cy: 19, ax: 90.5, ay: 20, len: 56, kind: 'solid' }; p.vx = 150; p.vy = 0;                // slack, flying at 150 cells/s
  run(m, s, 90, 30, IN({ moveX: 1 }), (mm) => { assert.ok(mm.player.x < 98.6, 'stopped by the wall: ' + mm.player.x); assert.ok(!blocked(mm, mm.player.x, mm.player.y)); });
  const m2 = world(200, 140, (air) => air(20, 20, 180, 120), 90, 121);
  for (let y = 20; y <= 120; y++) m2.mat[y * m2.w + 100] = G;
  const p2 = m2.player; p2.x = 94; p2.y = 100; p2.hook = { cx: 105, cy: 19, ax: 105.5, ay: 20, len: 56, kind: 'solid' };           // anchor behind the wall: the rope pulls through it
  run(m2, s, 120, 30, IN({ moveY: -1, jump: true }), (mm) => { assert.ok(mm.player.x < 98.6, 'the rope cannot drag the body through the wall: ' + mm.player.x); assert.ok(!blocked(mm, mm.player.x, mm.player.y)); });
});

/** A closed shaft: air x 20..24, y 40..96, rock above (ceiling at y = 39) and below (feet at y = 97). 14 m = 56 cells. */
const shaft = () => world(100, 160, (air) => air(20, 40, 24, 96), 22.5, 97);
test('reel up a 14 m shaft: stops at the ceiling without clipping into rock, at 30 and 60 Hz', () => {
  for (const hz of [30, 60]) {
    const m = shaft(), s = owner(5), p = m.player; p.onGround = true;
    assert.equal(fireHook(m, s, { x: 22.5, y: 0 }), 'hit'); assert.ok(Math.abs(p.hook.len - 52) < 1e-9, 'pivot 92, ceiling bottom 40');
    let steps = -1;
    run(m, s, 12 * hz, hz, IN({ moveY: -1, jump: true }), (mm, i) => { if (steps < 0 && mm.player.y < 48.6) steps = i; assert.ok(!blocked(mm, mm.player.x, mm.player.y), `clipped at step ${i}`); assert.ok(dist(mm) <= mm.player.hook.len + 1e-6); });
    assert.ok(p.hook, 'W never lets go'); assert.ok(p.y - 8 >= 40 - 1e-6 && p.y - 8 < 41.5, `head at the ceiling: ${p.y - 8}`);
    assert.ok(steps > 0 && steps / hz < 49 / 24 + 0.3, 'about 49 / 24 s: ' + steps / hz);
  }
});
test('climb out of a 14 m shaft with the hook: hook the wall, reel, hook higher, let go at the rim and walk away', () => {
  for (const hz of [30, 60]) {
    const m = world(100, 160, (air) => { air(0, 0, 99, 39); air(20, 40, 24, 96); }, 22.5, 97), s = owner(5), p = m.player; p.onGround = true;   // sky above y = 40, shaft 5 wide
    const dt = 1 / hz; let hops = 0, t = 0;
    const step = (inp) => { updatePlayer(m, s, inp, dt); t += dt; assert.ok(!blocked(m, p.x, p.y), `clipped at t=${t}`); if (p.hook) assert.ok(dist(m) <= p.hook.len + 1e-6); };
    while (p.y - 5 > 43 && hops < 8) {
      hops++; const r = fireHook(m, s, p.y - 5 > 62 ? { x: 25.5, y: p.y - 5 - 30 } : { x: 25.5, y: 40.5 }); assert.equal(r, 'hit', 'hop ' + hops);   // along the wall, then at the rim itself
      let still = 0, last = p.y;
      for (let i = 0; i < 6 * hz && p.hook; i++) { step(IN({ moveY: -1, jump: true })); still = Math.abs(p.y - last) < 1e-6 ? still + 1 : 0; last = p.y; if (still > 2) break; }
    }
    assert.ok(hops <= 4, 'a few hops are enough: ' + hops); assert.ok(p.y - 5 <= 47, 'reached the rim: ' + p.y);
    step(IN({ jump: true, jumpKey: true, moveX: 1 }));                                                                    // Space: let go with the kick
    for (let i = 0; i < 2 * hz; i++) step(IN({ moveX: 1 }));
    assert.ok(p.x > 25 && p.y <= 40 + 1e-6, `standing on the rim: ${p.x},${p.y}`); assert.equal(p.hook, null);
  }
});

test('updateMine: right mouse (input.hook) fires whatever tool is selected; the hook slot fires on a press edge of use; needs the hook', () => {
  const m = cave(80.5, 50), s = owner(), p = m.player, aim = { x: 80.5, y: 0 };
  s.player.hotbar[0] = 'pickaxe';
  updateMine(m, s, IN({ aim, hook: true }), 1 / 60); assert.ok(p.hook, 'fired with the pickaxe in hand');
  updateMine(m, s, IN({ aim, hookRelease: true }), 1 / 60); assert.equal(p.hook, null);
  s.player.hotbar[0] = 'hook'; s.player.sel = 0; p.hookCd = 0;
  updateMine(m, s, IN({ aim, use: true }), 1 / 60); assert.ok(p.hook, 'a press with the hook selected');
  updateMine(m, s, IN({ aim: { x: 120, y: 45 }, use: true }), 1 / 60); assert.ok(p.hook, 'holding does not re-fire');
  updateMine(m, s, IN({ aim: { x: 120, y: 45 }, use: false }), 1 / 60); updateMine(m, s, IN({ aim: { x: 120, y: 45 }, use: true }), 1 / 60); assert.ok(p.hook, 'a new press that misses keeps the anchor (Space lets go)');
  assert.equal(m.hookPreview.ok, false);
  const none = newGame(1), m2 = cave(80.5, 50); updateMine(m2, none, IN({ aim, hook: true }), 1 / 60); assert.equal(m2.player.hook, undefined, 'not owned: nothing happens');
  assert.equal(m2.player.hookMiss, undefined);
});

test('input: right mouse fires the hook (no longer jumps); W reels (jump but no jumpKey); Space is jumpKey; scan = Q; context menu is suppressed', () => {
  const core = createInputCore({}); core.setMode('play');
  core.keyDown('KeyW'); let f = core.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, false); assert.equal(f.moveY, -1); core.keyUp('KeyW');
  core.keyDown('ArrowUp'); f = core.frame(); assert.equal(f.jumpKey, false); core.keyUp('ArrowUp');
  core.keyDown('Space'); f = core.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, true); f = core.frame(); assert.equal(f.jumpKey, false, 'an edge'); core.keyUp('Space');
  core.keyDown('KeyQ'); f = core.frame(); assert.equal(f.scan, true); assert.equal(core.frame().scan, false);
  assert.deepEqual(DEFAULT_BINDINGS.scan, ['KeyQ']); assert.ok(REBINDABLE.includes('scan'));
  const b = rebind(null, 'scan', 'KeyR'); const c2 = createInputCore({ bindings: b }); c2.setMode('play'); c2.keyDown('KeyR'); assert.equal(c2.frame().scan, true); c2.keyDown('KeyQ'); assert.equal(c2.frame().scan, false);
  // the DOM source: button 2 -> mouseHook, never a jump
  const handlers = {}, canvas = { addEventListener: (t, fn) => { handlers[t] = fn; }, removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const w = globalThis.window; globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const c3 = createInputCore({}); c3.setMode('play'); const off = attachPointer(canvas, c3);
  handlers.pointerdown({ pointerType: 'mouse', button: 2, clientX: 40, clientY: 30, buttons: 2 });
  f = c3.frame(); assert.equal(f.hook, true); assert.equal(f.jump, false); assert.deepEqual(f.aim, { x: 40, y: 30 }); assert.equal(c3.frame().hook, false);
  handlers.pointerdown({ pointerType: 'mouse', button: 0, clientX: 41, clientY: 30, buttons: 1 }); assert.equal(c3.frame().hook, false);
  let prevented = 0; handlers.contextmenu({ preventDefault() { prevented++; } }); assert.equal(prevented, 1, 'no browser menu on the canvas');
  off(); globalThis.window = w;
});

test('save v11: v10 saves migrate (gadgets, Pituus line), junk is repaired, the hook is a buyable tool id', () => {
  assert.equal(SAVE_VERSION, 21);
  const old = newGame(5); old.v = 10; delete old.player.gadgets; delete old.player.upgrades.hookLen; old.money = 321; old.player.owned = ['drill'];
  const out = migrate({ v: 10, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.deepEqual(out.player.gadgets, { scanner: false, thermometer: true, depthGauge: true }); assert.equal(out.player.upgrades.hookLen, 0); assert.equal(out.money, 321); assert.deepEqual(out.player.owned, ['drill']);
  assert.deepEqual(newGame(1).player.gadgets, { scanner: false, thermometer: false, depthGauge: false });
  const bad = newGame(6); bad.player.gadgets = { scanner: 'yes', other: true }; bad.player.upgrades.hookLen = 99; bad.player.owned = ['hook', 'nope'];
  const fixed = migrate({ v: 11, state: JSON.parse(JSON.stringify(bad)) });
  assert.deepEqual(fixed.player.gadgets, { scanner: false, thermometer: true, depthGauge: true }); assert.equal(fixed.player.upgrades.hookLen, 10); assert.deepEqual(fixed.player.owned, ['hook']);
  const ok = newGame(7); ok.player.gadgets.scanner = true; ok.player.owned = ['hook']; ok.player.hotbar[7] = 'hook';
  const kept = migrate({ v: 11, state: JSON.parse(JSON.stringify(ok)) }); assert.equal(kept.player.gadgets.scanner, true); assert.equal(kept.player.hotbar[7], 'hook');
  const un = newGame(8); un.player.hotbar[7] = 'hook'; assert.equal(migrate({ v: 11, state: un }).player.hotbar[7], null, 'a hook that is not owned leaves the bar');
  const v1 = migrate({ v: 1, state: { seed: 3, money: 5 } }); assert.equal(v1.v, 21); assert.deepEqual(v1.player.gadgets, { scanner: false, thermometer: true, depthGauge: true });
});

test('touch aim assist: a shot straight up in a shaft that misses fans out to the closest wall that catches; the exact aim never fans', () => {
  const m = world(100, 160, (air) => { air(0, 0, 99, 39); air(20, 40, 24, 96); }, 22.5, 97), s = owner(5), p = m.player;
  assert.equal(fireHook(m, s, { x: 22.5, y: 0 }), 'miss', 'straight up leaves the shaft: nothing to catch');
  assert.equal(fireHook(m, s, { x: 22.5, y: 0 }, true), 'hit', 'a thumb: fans out to the wall'); assert.ok(p.hook.ax === 25 || p.hook.ax === 20, 'anchored on a shaft wall');
  const k = Math.abs(Math.atan2(p.hook.ax - 22.5, 92 - p.hook.ay)); assert.ok(k <= 0.9 + 1e-9 && k >= 0.1 - 1e-9, 'within the fan: ' + k);
  p.hook = null; p.y = 50;                                                                                          // 6 cells below the rim: the fan reaches a steeper wall point
  assert.equal(fireHook(m, s, { x: 22.5, y: 0 }, true), 'hit'); assert.ok(p.hook.ay >= 40 && p.hook.ay < 46, 'a wall cell just under the rim: ' + p.hook.ay);
  assert.equal(previewHook(m, s, { x: 22.5, y: 0 }, true).ok, true);
  const open = world(60, 60, (air) => air(0, 0, 59, 59), 30, 59); assert.equal(fireHook(open, s, { x: 30, y: 0 }, true), 'miss', 'nothing within the fan: still a miss');
});

// ---- review round: chorded buttons, rebindable up, swing limits, accidental tethers, platforms ----
function pointerRig() {
  const wh = {}, ch = {}, canvas = { addEventListener: (t, fn) => { ch[t] = fn; }, removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const w = globalThis.window; globalThis.window = { addEventListener: (t, fn) => { wh[t] = fn; }, removeEventListener() {} };
  const core = createInputCore({}); core.setMode('play'); const off = attachPointer(canvas, core);
  const ev = (o) => ({ pointerType: 'mouse', clientX: 10, clientY: 10, target: canvas, ...o });
  return { core, canvas, wh, ch, ev, done() { off(); globalThis.window = w; } };
}
test('mouse chords: right click while left is held fires the hook; releasing left first still stops the dig', () => {
  const r = pointerRig();
  r.ch.pointerdown(r.ev({ button: 0, buttons: 1 })); let f = r.core.frame(); assert.equal(f.use, true); assert.equal(f.hook, false);
  r.wh.pointermove(r.ev({ button: 2, buttons: 3 })); f = r.core.frame(); assert.equal(f.hook, true, 'second button arrives as a move'); assert.equal(f.use, true);
  r.wh.pointermove(r.ev({ button: -1, buttons: 3 })); assert.equal(r.core.frame().hook, false, 'no re-fire while held');
  r.wh.pointerup(r.ev({ button: 0, buttons: 2 })); assert.equal(r.core.frame().use, false, 'left released first: use off');
  r.wh.pointermove(r.ev({ button: -1, buttons: 2 })); assert.equal(r.core.frame().use, false); assert.equal(r.core.frame().hook, false);
  r.wh.pointerup(r.ev({ button: 2, buttons: 0 }));
  // the other order: right held, left pressed in as a move event
  r.ch.pointerdown(r.ev({ button: 2, buttons: 2 })); assert.equal(r.core.frame().hook, true);
  r.wh.pointermove(r.ev({ button: 0, buttons: 3 })); assert.equal(r.core.frame().use, true);
  r.wh.pointerup(r.ev({ button: 2, buttons: 1 })); assert.equal(r.core.frame().use, true, 'left still held'); r.wh.pointerup(r.ev({ button: 0, buttons: 0 })); assert.equal(r.core.frame().use, false);
  // a press that began off the canvas never digs or fires
  r.wh.pointermove(r.ev({ button: 0, buttons: 1, target: {} })); assert.equal(r.core.frame().use, false);
  r.wh.pointermove(r.ev({ button: 2, buttons: 3, target: {} })); assert.equal(r.core.frame().hook, false);
  r.wh.pointerup(r.ev({ buttons: 0 }));
  r.done();
});
test('rebindable up: defaults, W reels and never lets go, jump (Space only) always does, a rebound jump keeps W reeling; old saves are split', () => {
  assert.deepEqual(DEFAULT_BINDINGS.jump, ['Space']); assert.deepEqual(DEFAULT_BINDINGS.up, ['KeyW', 'ArrowUp']); assert.ok(REBINDABLE.includes('up') && REBINDABLE.includes('jump'));
  const b = rebind(null, 'jump', 'KeyZ'); const c = createInputCore({ bindings: b }); c.setMode('play');
  c.keyDown('KeyW'); let f = c.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, false); assert.equal(f.moveY, -1); c.keyUp('KeyW');
  c.keyDown('KeyZ'); f = c.frame(); assert.equal(f.jumpKey, true); c.keyUp('KeyZ');
  c.keyDown('Space'); assert.equal(c.frame().jump, false, 'Space is no longer bound'); c.keyUp('Space');
  const b2 = rebind(null, 'up', 'KeyT'); const c2 = createInputCore({ bindings: b2 }); c2.setMode('play'); c2.keyDown('KeyT'); f = c2.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, false); assert.equal(f.moveY, -1);
  const legacy = resolveBindings({ jump: ['Space', 'KeyW', 'ArrowUp'], left: ['KeyJ'] });
  assert.deepEqual(legacy.jump, ['Space']); assert.deepEqual(legacy.up, ['KeyW', 'ArrowUp']); assert.deepEqual(legacy.left, ['KeyJ']);
  assert.deepEqual(resolveBindings({ jump: ['KeyW'] }).up, ['KeyW']); assert.deepEqual(resolveBindings({ jump: ['KeyW'] }).jump, ['Space']);
  assert.deepEqual(resolveBindings({ jump: ['KeyZ'], crouch: ['KeyW'] }).up, ['ArrowUp'], 'a key given to another action is not taken back');
  assert.deepEqual(resolveBindings({ jump: ['KeyZ'] }).up, ['KeyW', 'ArrowUp']);
  const t = createInputCore({}); t.setMode('play'); t.touchJump(); f = t.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, true, 'a jump button lets go of the hook'); t.touchJump(false); f = t.frame(); assert.equal(f.jump, true); assert.equal(f.jumpKey, false, 'the stick-up edge only reels');
});
test('swing limits (Tarzan): speed <= hookMaxSpeed (90) at both step rates, a release keeps the swing and flies, but never above HOOK.vyCap x the jump speed, never higher than over x len above the anchor (+ kick)', () => {
  const normal = 47 * 47 / (2 * 110), H = TOOLS.hook.hook;
  for (const lvl of [0, 5]) for (const hz of [60, 30]) {
    const m = world(400, 400, (air) => air(20, 20, 380, 380), 200.5, lvl ? 75 : 52), s = owner(lvl), p = m.player;
    assert.equal(fireHook(m, s, { x: 200.5, y: 0 }), 'hit'); let maxV = 0, best = 0, high = -1e9; const L = p.hook.len, ay = p.hook.ay;
    for (let i = 0; i < hz * 20; i++) {
      updatePlayer(m, s, IN({ moveX: i < hz / 2 ? 1 : Math.abs(p.vx) > 3 ? Math.sign(p.vx) : 0 }), 1 / hz); maxV = Math.max(maxV, Math.hypot(p.vx, p.vy));   // pump with the swing, let go of A / D at the ends
      if (i % 5 === 0 && i >= hz / 2) {                               // try a release now (on a copy of the state)
        const sv = JSON.parse(JSON.stringify(p)), hk = p.hook, vx0 = p.vx; updatePlayer(m, s, IN({ jumpKey: true, jumpHeld: true }), 1 / hz);
        assert.ok(p.vy >= -47 * H.vyCap - 1e-9, 'upward speed cap: ' + p.vy); assert.ok(Math.abs(p.vx - vx0) <= Math.abs(vx0) * 0.01 + tuning.airBrake / hz + 1e-6, 'the swing speed is kept on release: ' + vx0 + ' -> ' + p.vx);
        let y = p.y, minY = y; for (let k = 0; k < 400 && p.vy <= 0; k++) { updatePlayer(m, s, IN({ jumpHeld: true }), 1 / hz); minY = Math.min(minY, p.y); }
        best = Math.max(best, y - minY); high = Math.max(high, ay - (minY - 5)); Object.assign(p, sv); p.hook = hk;
      }
    }
    assert.ok(maxV <= 90 + 1e-6, `max speed ${maxV} (level ${lvl}, ${hz} Hz)`); assert.ok(maxV > 60, 'pumping does get it going: ' + maxV);
    assert.ok(best <= 47 * 47 * H.vyCap * H.vyCap / 220 + 1, `launch ${best} vs jump ${normal}`); assert.ok(best >= normal * 1.2, `launch is worth it: ${best}`);
    assert.ok(high <= H.over * L + 8, `chest at most ${H.over} x len (+ kick) above the anchor: ${high} (len ${L})`);
  }
});
test('no accidental tether: a hit below the chest within 3 cells (floor, dig face) is a miss; farther down, above and sideways still catch; a miss keeps the anchor', () => {
  const m = cave(80.5, 121), s = owner(), p = m.player;                                                   // standing on the floor, pivot at y 115, floor top y 121
  m.mat[118 * m.w + 82] = G;                                                                              // a rock cell 2.5 below and 1.5 aside: the dig face next to you
  assert.equal(fireHook(m, s, { x: 82.5, y: 118.5 }), 'miss', 'next to your feet: no tether'); assert.ok(!p.hook);
  assert.equal(previewHook(m, s, { x: 82.5, y: 118.5 }).ok, false);
  assert.equal(fireHook(m, s, { x: 82.5, y: 118.5 }, true), 'hit', 'touch assist fans out to the floor (5 cells below) rather than the near rock'); assert.ok(p.hook.ay <= 116 || Math.hypot(p.hook.ax - 80.5, p.hook.ay - 116) >= 3, 'a real catch, not the near rock: ' + p.hook.ay);
  p.hook = null; m.mat[116 * m.w + 83] = G;                                                               // beside the chest, not below it
  assert.equal(fireHook(m, s, { x: 83.5, y: 116.4 }), 'hit', 'level with the chest counts'); p.hook = null;
  assert.equal(fireHook(m, s, { x: 80.5, y: 125 }), 'hit', 'the floor 5 cells straight down is a real catch'); p.hook = null;
  assert.equal(fireHook(m, s, { x: 83.5, y: 116.4 }), 'hit'); const a0 = p.hook;
  assert.equal(fireHook(m, s, { x: 82.5, y: 118.5 }), 'miss'); assert.equal(p.hook, a0, 'a miss while hooked keeps the anchor');
});
test('hooked body pulled down by the rope lands on a platform (dropT 0) instead of sinking through it', () => {
  const m = cave(80.5, 90), s = owner(5), p = m.player;                                                    // pivot 85; floor anchor 36 cells below
  assert.equal(fireHook(m, s, { x: 80.5, y: 125 }), 'hit');
  for (let x = 76; x <= 84; x++) m.build[100 * m.w + x] = 2;                                              // a platform row under the feet
  p.hook.len = 36 - 0; run(m, s, 120, 60, IN({ moveY: -1, jumpHeld: false }));                              // reel in: pulls the body down
  assert.ok(p.y <= 100 + 1e-6 && p.y > 90, 'stopped on the platform: ' + p.y);
});

test('the jump press that lets go of the hook does not also buffer a jump', () => {
  const s = owner(), m = cave(80.5, 50), p = m.player;
  fireHook(m, s, { x: 80.5, y: 0 }); updatePlayer(m, s, IN({ jump: true, jumpKey: true }), 1 / 60);
  assert.equal(p.hook, null); assert.ok(!p.jumpBuf, 'jumpBuf ' + p.jumpBuf);
});

test('fire + Space spam gives no free climb: the release kick needs a hook that held (>= 0.25 s, taut); fire rate is TOOLS.hook.rate', () => {
  // cooldown
  { const m = cave(80.5, 50), s = owner(), p = m.player;
    assert.equal(fireHookRaw(m, s, { x: 80.5, y: 0 }), 'hit'); assert.equal(fireHookRaw(m, s, { x: 80.5, y: 0 }), 'cooldown');
    tickHookFx(p, TOOLS.hook.rate - 0.01); assert.equal(fireHookRaw(m, s, { x: 80.5, y: 0 }), 'cooldown'); tickHookFx(p, 0.02); assert.equal(fireHookRaw(m, s, { x: 80.5, y: 0 }), 'hit'); }
  // an instant release keeps the velocity only
  { const m = cave(80.5, 50), s = owner(), p = m.player; p.vy = 5; fireHook(m, s, { x: 80.5, y: 0 }); updatePlayer(m, s, IN({ jumpKey: true }), 1 / 60);
    assert.equal(p.hook, null); assert.ok(p.vy > -5, 'no kick: ' + p.vy); }
  // spam next to a wall for 5 s, at several rates and step rates
  for (const hz of [60, 30]) for (const rate of [5, 10, 15]) {
    const m = world(300, 400, (air) => air(20, 20, 280, 379), 40, 380), s = owner(5), p = m.player; p.onGround = true;
    const period = Math.max(1, Math.round(hz / rate)); let minY = p.y;
    for (let i = 0; i < hz * 5; i++) {
      const ph = i % period; let inp = IN({ jumpHeld: true });
      if (ph === 0) fireHookRaw(m, s, { x: 0, y: p.y - 5 - 10 });
      if (ph === 1 % period || period === 1) inp = IN({ jump: true, jumpKey: true, jumpHeld: true });
      updatePlayer(m, s, inp, 1 / hz); minY = Math.min(minY, p.y);
    }
    console.log(`spam ${rate}/s @${hz} Hz: climbed ${(380 - minY).toFixed(1)} cells in 5 s`);
    assert.ok(380 - minY <= 24 * 5, `spam climb ${380 - minY}`); assert.ok(380 - minY <= 12, `ideally no climb: ${380 - minY}`);
  }
});
