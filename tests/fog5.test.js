// Phase 4.5 chunk 5: fog of reveal (model/fog.js), scanner reveal, aim assist / hover leaks, delta field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { heightFor } from '../js/mine/model/gen.js';
import { initChunks } from '../js/mine/model/sand.js';
import { createMine, deepen, getDelta, applyDelta } from '../js/mine/model/mine.js';
import { createFog, isSeen, seenCount, revealCircle, revealRays, revealScan, revealRect, fogTick, encodeFog, wantsFog, FOG } from '../js/mine/model/fog.js';
import { tryScan, SCAN } from '../js/mine/model/scanner.js';
import { findTarget } from '../js/mine/model/dig.js';
import { describeCell } from '../js/mine/ui/hover.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { newGame } from '../js/shared/state.js';

const G = MAT_INDEX.granite, W = 480, H = 300;
/** A synthetic v6 home mine of solid granite, surface at row 20 (always seen down to row 28). */
function slab(px = 240, py = 100) {
  const mat = new Uint8Array(W * H).fill(G), den = new Uint8Array(W * H).fill(255);
  const mine = { w: W, h: H, seed: 1, genVersion: 6, kind: 'home', mat, den, build: new Uint8Array(W * H), prot: new Uint8Array(W * H), surface: new Int32Array(W).fill(20), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: px, y: py, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine); createFog(mine);
  return mine;
}
const air = (m, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m.mat[y * m.w + x] = 0; };
const base = { seed: 4242, boosts: {}, w: 320, genVersion: 6, biome: 'home', dev6: true };
const sameMask = (a, b, rows) => { const n = rows * a.fog.fw; for (let i = 0; i < n; i++) if (a.fog.m[i] !== b.fog.m[i]) return false; return true; };

test('fog exists for v6 home mines only; the surface band is always seen, the rest is dark', async () => {
  const m = slab();
  assert.ok(wantsFog(m));
  assert.ok(isSeen(m, 100, 5) && isSeen(m, 100, 27)); assert.ok(!isSeen(m, 100, 29) && !isSeen(m, 100, 150));
  const old = await createMine({ seed: 9, w: 160, h: heightFor(40), genVersion: 5, biome: 'home' });
  assert.equal(old.fog, undefined); assert.ok(isSeen(old, 50, 100)); assert.equal(getDelta(old).fog, undefined, 'old mines have no fog and save none');
  const v6 = await createMine({ ...base, h: heightFor(40) });
  assert.ok(v6.fog); assert.ok(!isSeen(v6, 60, 120));
  const lvl = await createMine({ kind: 'abandoned', seed: 5 });
  assert.equal(lvl.fog, undefined, 'the abandoned level has no fog');
});

test('seen stays seen across save and load; deepen grows the mask and keeps seen blocks', async () => {
  const m = await createMine({ ...base, h: heightFor(40) });
  revealCircle(m, 100, 90, 6); revealRect(m, 200, 100, 215, 111); revealCircle(m, 40, 40, 3);
  m.mat[90 * m.w + 100] = 0; m.changed[2 * m.cx + 3] = 1;
  const before = seenCount(m);
  const delta = JSON.parse(JSON.stringify(getDelta(m)));
  assert.ok(delta.fog && delta.fog.chunks);
  const m2 = await createMine({ ...base, h: heightFor(40) });
  applyDelta(m2, delta);
  assert.ok(isSeen(m2, 100, 90) && isSeen(m2, 210, 105) && !isSeen(m2, 300, 150));
  assert.ok(sameMask(m, m2, m.fog.fh), 'identical mask after load'); assert.equal(seenCount(m2), before);
  // deepen in place
  const oldFh = m.fog.fh, snap = m.fog.m.slice(0, oldFh * m.fog.fw);
  assert.ok(deepen(m, heightFor(120)));
  assert.equal(m.fog.fh, Math.ceil(m.h / 2)); assert.equal(m.fog.m.length, m.fog.fw * m.fog.fh); assert.equal(m.fog.cnt.length, m.cx * m.cy);
  for (let i = 0; i < snap.length; i++) if (snap[i]) assert.equal(m.fog.m[i], 1, 'seen block kept');
  assert.ok(isSeen(m, 100, 90) && !isSeen(m, 100, m.h - 40));
  revealCircle(m, 100, m.h - 40, 4); assert.ok(isSeen(m, 100, m.h - 40));
  const m3 = await createMine({ ...base, h: heightFor(120) }); applyDelta(m3, JSON.parse(JSON.stringify(getDelta(m))));
  assert.ok(isSeen(m3, 100, 90) && isSeen(m3, 100, m3.h - 40) && !isSeen(m3, 300, m3.h - 100));
});

test('a v6 delta without fog starts with its changed chunks revealed', async () => {
  const m = await createMine({ ...base, h: heightFor(40) });
  m.changed[3 * m.cx + 2] = 1; m.mat[100 * m.w + 70] = 0;
  const d = getDelta(m); delete d.fog;
  const f = await createMine({ ...base, h: heightFor(40) });
  assert.ok(!isSeen(f, 70, 100)); applyDelta(f, d);
  assert.ok(isSeen(f, 70, 100) && isSeen(f, 64, 96) && isSeen(f, 95, 127), 'the whole changed chunk (64..95, 96..127)');
  assert.ok(!isSeen(f, 96, 100) && !isSeen(f, 70, 128));
});

test('rays never reveal through more than 2 solid cells', () => {
  const m = slab(), ox = 240, oy = 95;
  air(m, 220, 90, 260, 100);                 // the player's cave
  air(m, 220, 108, 260, 118);                // a pocket behind a 7-cell wall (rows 101..107)
  fogTick(m); revealRays(m, ox, oy); revealRays(m, ox, oy);
  assert.ok(isSeen(m, 250, 95) && isSeen(m, 225, 92), 'the cave is seen');
  assert.ok(isSeen(m, 240, 101), 'the first wall cells are the skin');
  for (let y = 106; y <= 118; y++) for (let x = 200; x <= 280; x += 2) assert.ok(!isSeen(m, x, y), `unseen behind the wall (${x},${y})`);
  // a long straight tunnel is seen to the ray length and not beyond
  const t = slab(); air(t, 100, 100, 300, 103);
  revealRays(t, 150, 101.5); revealRays(t, 150, 101.5);
  assert.ok(isSeen(t, 174, 101) && isSeen(t, 126, 101)); assert.ok(!isSeen(t, 184, 101) && !isSeen(t, 116, 101));
});

test('rays run every 6 ticks, and only after moving a cell or digging', () => {
  const m = slab(); air(m, 220, 90, 260, 100);
  m.player.x = 240; m.player.y = 100;
  fogTick(m); const a = m.fog.rays;      // first tick: the body radius, the fan waits for its slot
  for (let i = 0; i < 20; i++) fogTick(m);
  assert.ok(a >= 0 && m.fog.rays >= 1);
  const n = m.fog.rays;
  for (let i = 0; i < 30; i++) fogTick(m);
  assert.equal(m.fog.rays, n, 'standing still: no more rays');
  m.player.x += 1.5; for (let i = 0; i < 6; i++) fogTick(m);
  assert.equal(m.fog.rays, n + 1, 'moved a cell: one fan within 6 ticks');
  for (let i = 0; i < 12; i++) { m.player.x += 1; fogTick(m); }
  assert.ok(m.fog.rays - n <= 3, 'at most one fan per 6 ticks');
  assert.ok(isSeen(m, 240, 95), 'body radius');
});

test('the scanner reveals the cave air within range only, plus the marker bins', () => {
  const m = slab(240, 150), s = newGame(1); s.player.gadgets.scanner = true;
  air(m, 230, 140, 250, 150);                            // near cave
  air(m, 255, 160, 262, 165);                            // inside range (about 17 cells away)
  air(m, 240, 190, 252, 196);                            // 40..46 cells away: inside
  air(m, 340, 140, 350, 150);                            // 100 cells away: outside
  air(m, 240, 215, 252, 225);                            // 65 cells: outside
  m.mat[145 * W + 280] = MAT_INDEX.gold; for (let i = 0; i < 6; i++) m.mat[(146 + i % 2) * W + 281 + (i >> 1)] = MAT_INDEX.gold;
  const r = tryScan(m, s); assert.ok(r.ok);
  for (const [x, y] of [[240, 145], [258, 162], [246, 193]]) assert.ok(isSeen(m, x, y), `cave air seen (${x},${y})`);
  assert.ok(isSeen(m, 229, 145), 'one cell of wall border');
  assert.ok(!isSeen(m, 345, 145) && !isSeen(m, 246, 220), 'caves out of range stay dark');
  assert.ok(!isSeen(m, 300, 125), 'unseen rock stays black');
  assert.ok(r.markers.length > 0); const mk = r.markers[0];
  assert.ok(isSeen(m, Math.floor(mk.x / 8) * 8, Math.floor(mk.y / 8) * 8) && isSeen(m, Math.floor(mk.x / 8) * 8 + 7, Math.floor(mk.y / 8) * 8 + 7), 'the 8x8 bin of a marker');
  // a mine without fog is untouched
  const o = slab(240, 150); o.fog = null; assert.ok(tryScan(o, s).ok); assert.equal(o.fog, null);
});

test('smart aim never locks onto an unseen ore cell; hover and sparkle test say nothing', () => {
  const Wd = 80, Hd = 90, mat = new Uint8Array(Wd * Hd), den = new Uint8Array(Wd * Hd).fill(255);
  const m = { w: Wd, h: Hd, mat, den, prot: new Uint8Array(Wd * Hd), build: new Uint8Array(Wd * Hd), surface: new Int16Array(Wd).fill(0), trees: [], genVersion: 6, kind: 'home', player: { x: 40, y: 60 }, boosts: {} };
  initChunks(m); createFog(m);
  for (let y = 52; y <= 58; y++) mat[y * Wd + 46] = MAT_INDEX.granite;
  mat[53 * Wd + 46] = MAT_INDEX.iron;
  const st = { settings: { smartAim: true }, player: { upgrades: {}, relics: [], hotbar: ['pickaxe'], sel: 0 } };
  const t = findTarget(m, st, TOOLS.pickaxe, 50, 55.5);
  assert.ok(!t || !t.assist, 'no lock on the unseen ore'); if (t) assert.notDeepEqual([t.x, t.y], [46, 53]);
  assert.equal(describeCell(st, m, 46.5, 53.5), null, 'unseen: no tooltip');
  revealCircle(m, 46, 53, 3);
  const t2 = findTarget(m, st, TOOLS.pickaxe, 50, 55.5);
  assert.deepEqual([t2.x, t2.y, t2.assist], [46, 53, true], 'locks once seen');
  assert.equal(describeCell(st, m, 46.5, 53.5).kind, 'mat');
});

test('encoding: at most 44 characters per partial chunk, "1" for a full one, surface band not saved', () => {
  const m = slab();
  revealCircle(m, 100, 100, 5); revealRect(m, 192, 64, 223, 95);       // one full chunk (192..223 x 64..95)
  revealRect(m, 300, 200, 301, 201);
  const d = encodeFog(m), vals = Object.values(d.chunks);
  assert.ok(vals.length >= 3);
  for (const v of vals) assert.ok(v === '1' || v.length <= 44, v);
  assert.equal(d.chunks[2 * m.cx + 6], '1');
  const surfaceOnly = (0 * m.cx + 0); assert.equal(d.chunks[surfaceOnly], undefined, 'a chunk with only the surface band is omitted');
  assert.ok(vals.filter((v) => v !== '1').every((v) => v.length === 44));
});

test('fog cost in node (reported)', () => {
  const m = slab(); air(m, 100, 60, 400, 140);
  const N = 2000; let t0 = performance.now();
  for (let i = 0; i < N; i++) revealRays(m, 240, 100);
  const rayMs = (performance.now() - t0) / N;
  const f2 = slab(); air(f2, 100, 60, 400, 140);
  t0 = performance.now(); for (let i = 0; i < 200; i++) { f2.fog.m.fill(0); f2.fog.cnt.fill(0); revealRays(f2, 240, 100); } const freshRayMs = (performance.now() - t0) / 200;
  const m2 = slab(); revealRect(m2, 20, 40, 460, 280);
  t0 = performance.now(); for (let i = 0; i < 50; i++) encodeFog(m2); const encMs = (performance.now() - t0) / 50;
  const m3 = slab(240, 150); air(m3, 150, 100, 330, 200);
  t0 = performance.now(); for (let i = 0; i < 20; i++) revealScan(m3, 240, 150, SCAN.range); const scanMs = (performance.now() - t0) / 20;
  // the renderer's per-visible-tile work: 30 tiles x 256 blocks regenerated in one frame (worst case: every tile changed)
  const buf = new Uint32Array(256); t0 = performance.now(); for (let r = 0; r < 200; r++) for (let tile = 0; tile < 30; tile++) for (let i = 0; i < 256; i++) buf[i] = m2.fog.m[(tile * 256 + i) % m2.fog.m.length] ? 0 : 0xff000000; const tileMs = (performance.now() - t0) / 200;
  console.log(`fog5 perf: rays(48x28, warm) ${rayMs.toFixed(3)} ms, rays(fresh) ${freshRayMs.toFixed(3)} ms, encode(145k mask) ${encMs.toFixed(2)} ms, scan reveal ${scanMs.toFixed(2)} ms, 30 tile rebuilds ${tileMs.toFixed(3)} ms`);
  assert.ok(rayMs < 0.5 && freshRayMs < 1 && tileMs < 0.5);
  assert.equal(FOG.ray.n, 48); assert.equal(FOG.ray.len, 28);
});

test('rays do not see through a 1- or 2-cell wall into air behind it', () => {
  for (const thick of [1, 2]) {
    const m = slab(); air(m, 220, 90, 260, 100); air(m, 220, 101 + thick, 260, 112);   // wall rows 101..100+thick
    for (let i = 0; i < 4; i++) revealRays(m, 240, 95);
    let leak = 0; for (let y = 101 + thick + 2; y <= 112; y++) for (let x = 215; x <= 265; x++) if (isSeen(m, x, y)) leak++;
    assert.equal(leak, 0, `thick ${thick}: cells seen behind the wall`);
  }
});
test('a one-cell diagonal wall leaks nothing', () => {
  const m = slab(); air(m, 200, 60, 300, 140);
  for (let i = 0; i < 100; i++) m.mat[(140 - i) * m.w + (200 + i)] = 1;    // x + y = 340 diagonal, corners touching
  for (let i = 0; i < 6; i++) revealRays(m, 240, 80);
  let leak = 0; for (let y = 60; y <= 140; y++) for (let x = 200; x <= 300; x++) if (x + y >= 343 && isSeen(m, x, y)) leak++;
  assert.equal(leak, 0);
});

test('fog: build plans and the hook preview tell nothing about unseen cells', async () => {
  const { previewHook } = await import('../js/mine/model/hook.js');
  const { planAimed } = await import('../js/mine/model/build.js');
  const m = slab(); air(m, 220, 90, 260, 100);
  m.player.x = 240; m.player.y = 100; m.player.facing = 1;
  const state = { player: { upgrades: {}, tools: {}, relics: [], beacons: { owned: 1, placed: [] } }, storage: { items: {} }, backpack: { items: {} } };
  const aim = { x: 252, y: 95 };
  const pv0 = previewHook(m, state, aim);
  assert.equal(pv0.ok, null, 'unseen hit point: neutral');
  assert.equal(planAimed(m, state, 'platform', aim), null, 'unseen: not buildable');
  revealRect(m, 220, 90, 260, 100);
  assert.notEqual(previewHook(m, state, aim).ok, null);
  assert.ok(planAimed(m, state, 'platform', aim));
});

test('a block on a chunk border bumps the versions of the neighbouring chunks (their fog tile apron)', () => {
  const m = slab(); const f = m.fog, v = Array.from(f.ver);
  const bx = 32, by = 48;                                   // block (32,48): chunk (2,3), local (0,0): left, up and up-left neighbours
  revealRect(m, bx * 2, by * 2, bx * 2, by * 2);
  const k = 3 * f.cx + 2;
  for (const [dx, dy, up] of [[0, 0, 1], [-1, 0, 1], [0, -1, 1], [-1, -1, 1], [1, 0, 0], [0, 1, 0]]) assert.equal(f.ver[k + dy * f.cx + dx] - v[k + dy * f.cx + dx], up, `chunk ${dx},${dy}`);
  const v2 = f.ver[k]; revealRect(m, 2 * 40, 2 * 56, 2 * 40, 2 * 56);   // interior block: only its own chunk
  assert.equal(f.ver[k] - v2, 1); assert.equal(f.ver[k - 1] - v[k - 1], 1, 'left neighbour: only the earlier border bump');
});
