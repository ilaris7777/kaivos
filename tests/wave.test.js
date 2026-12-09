// Chunk B2: the dynamite pressure wave (js/mine/model/wave.js): scenario ratios, crater growth, immunity, determinism, budget, loot, chain, one blast per tick, upgrade levels 6-15, a loose speed bound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { explode, tickCharges, blastRadius, blastYield, confinement, confinementInfo, gasVolume } from '../js/mine/model/blast.js';
import { blastWave, makeScratch } from '../js/mine/model/wave.js';
import { yieldAmount } from '../js/mine/model/dig.js';
import { B_LADDER } from '../js/mine/model/build.js';
import { newGame } from '../js/shared/state.js';
import { tuning } from '../js/shared/dev/tuning.js';

const G = MAT_INDEX.granite, COAL = MAT_INDEX.coal, BED = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma, GRAVEL = MAT_INDEX.gravel;
const W = TOOLS.dynamite.blast.wave, GAS = TOOLS.dynamite.blast.gas, TOOL = TOOLS.dynamite;
const P = { ...W, ...GAS, Vref: GAS.vRef, A: tuning.waveA, tau: tuning.waveTau };
/** Granite at ~41 m: surface row 20, scenes at row 186 (the sim's scenario grids of the design doc). */
function grid(w = 200, h = 240, surf = 20) {
  const mat = new Uint8Array(w * h), den = new Uint8Array(w * h);
  for (let y = surf; y < h; y++) for (let x = 0; x < w; x++) { mat[y * w + x] = G; den[y * w + x] = 255; }
  return { w, h, seed: 5, genVersion: 6, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(surf), trees: [], boosts: {}, charges: [], beacons: [], player: { x: 5, y: 10, vx: 0, vy: 0 } };
}
const air = (g, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { g.mat[y * g.w + x] = 0; g.den[y * g.w + x] = 0; } };
const B = 186;
// The player is 8 cells tall, so a real tunnel is >= 9 cells high and a pocket / drill hole opens into it: the scenarios below are player-sized.
const tunnel9 = (g) => air(g, 40, B - 8, 100, B);
const SCEN = {
  pocket3: () => { const g = grid(); tunnel9(g); air(g, 101, B - 2, 103, B); return { g, c: { x: 103, y: B - 1 }, want: 1.20 }; },       // 3x3 pocket dug into the end wall of a tunnel
  pocketFloor: () => { const g = grid(); tunnel9(g); air(g, 69, B + 1, 71, B + 3); return { g, c: { x: 70, y: B + 3 }, want: 0.89 }; },  // 3x3 pocket dug down from the tunnel floor (half the circle is tunnel air)
  drillOff: () => { const g = grid(); tunnel9(g); air(g, 101, B - 1, 105, B - 1); return { g, c: { x: 105, y: B - 1 }, want: 1.60 }; }, // 5-cell drill hole off the tunnel end
  drillFloor: () => { const g = grid(); tunnel9(g); air(g, 70, B + 1, 70, B + 5); return { g, c: { x: 70, y: B + 5 }, want: 1.29 }; },  // drill hole straight down from the floor
  drill1: () => { const g = grid(); air(g, 100, B - 4, 100, B); return { g, c: { x: 100, y: B }, want: 1.68 }; },                        // a lone drill hole (no tunnel at all)
  tunnelEnd: () => { const g = grid(); tunnel9(g); return { g, c: { x: 100, y: B }, want: 1.16 }; },                                      // dead end of a 9-high tunnel
  tunnelMid: () => { const g = grid(); tunnel9(g); return { g, c: { x: 70, y: B }, want: 0.86 }; },
  room: () => { const g = grid(); air(g, 0, B - 14, 99, B - 1); return { g, c: { x: 98, y: B - 6 }, want: 0.78 }; },
  cavern: () => { const g = grid(); air(g, 80, B - 24, 120, B); return { g, c: { x: 100, y: B }, want: 0.53 }; },                         // 40 x 25 cavern, charge on the floor
  surface: () => { const g = grid(200, 240, B + 1); return { g, c: { x: 100, y: B }, want: 0.54 }; },
};
/** Today's circle: every solid cell with its centre within r of the charge centre. */
const circle = (g, c, r) => { let n = 0; for (let y = c.y - 15; y <= c.y + 15; y++) for (let x = c.x - 15; x <= c.x + 15; x++) if (Math.hypot(x - c.x, y - c.y) <= r && g.mat[y * g.w + x]) n++; return n; };
const sc = makeScratch();
const waveCount = (s, r) => blastWave(s.g, s.c.x, s.c.y, r, P, sc, TOOL).nBroken;
const stateWith = (o = {}) => { const s = newGame(1); s.player.owned = ['dynamite']; s.storage.items.dynamite = 5; Object.assign(s.player.upgrades, o.up || {}); return s; };

test('scenario table (r = 8, granite 41 m, player-sized 9-high tunnels): crater size vs today\'s circle within 10 % of the measured value; a confined spot beats a tunnel beats the open', () => {
  const got = {};
  for (const [k, f] of Object.entries(SCEN)) { const s = f(), base = circle(s.g, s.c, 8); got[k] = waveCount(s, 8) / base; assert.ok(Math.abs(got[k] / s.want - 1) <= 0.10, k + ' ' + got[k].toFixed(2) + ' vs ' + s.want); }
  // the review's targets: hole off a tunnel >= 1.4, pocket off a tunnel >= 1.2 (a floor pocket shares half its circle with tunnel air), dead end ~1.0-1.15, tunnel floor ~0.85-1.0, cavern <= 0.6, surface ~0.5
  assert.ok(got.drillOff >= 1.4 && got.drillFloor >= 1.25 && got.drill1 > got.drillOff, 'holes ' + got.drillOff + ' ' + got.drillFloor);
  assert.ok(got.pocket3 >= 1.19 && got.pocket3 >= 1.0 * got.tunnelEnd && got.pocketFloor > 0.85, 'pockets ' + got.pocket3 + ' ' + got.pocketFloor);
  assert.ok(got.tunnelEnd >= 1.0 && got.tunnelEnd <= 1.17 && got.tunnelMid >= 0.84 && got.tunnelMid <= 1.0 && got.tunnelMid < got.tunnelEnd, 'tunnel ' + got.tunnelEnd + ' ' + got.tunnelMid);
  assert.ok(got.room < 1 && got.cavern <= 0.6 && got.surface <= 0.55 && got.surface >= 0.45);
  assert.ok(got.drillOff >= 2.5 * got.surface);
});

test('crater area grows with the radius squared (tunnel dead end: x1.7-2.1 at r 11, x2.7-3.4 at r 14)', () => {
  const a8 = waveCount(SCEN.tunnelEnd(), 8), a11 = waveCount(SCEN.tunnelEnd(), 11), a14 = waveCount(SCEN.tunnelEnd(), 14);
  assert.ok(a11 / a8 > 1.7 && a11 / a8 < 2.1, 'r 11: ' + (a11 / a8).toFixed(2)); assert.ok(a14 / a8 > 2.7 && a14 / a8 < 3.4, 'r 14: ' + (a14 / a8).toFixed(2));
});

test('through explode(): the real crater matches the wave, nothing lies beyond 1.6 r, loose ground leaves no wave state behind', () => {
  const s = SCEN.drill1(); s.g.seed = 3; initChunks(s.g); const before = s.g.mat.slice(), st = stateWith();
  const r = explode(s.g, st, { x: s.c.x, y: s.c.y, fuse: 0, n: 1 });
  let changed = 0, far = 0; for (let i = 0; i < before.length; i++) if (before[i] !== s.g.mat[i]) { changed++; if (Math.hypot(i % s.g.w + 0.5 - s.c.x - 0.5, ((i / s.g.w) | 0) + 0.5 - s.c.y - 0.5) > 1.6 * 8) far++; }
  assert.equal(far, 0); assert.equal(changed, r.cleared + r.rubble);   assert.ok(changed > 1.5 * 192 && changed < 1.8 * 192, 'about 1.63 x 192: ' + changed);
});

test('immunity: bedrock, magma, protected cells and cells a power-7 hit cannot break are never broken, even when the charge is buried in them', () => {
  const s = SCEN.pocket3(), g = s.g;
  for (let y = B - 8; y <= B + 8; y++) for (let x = 90; x <= 110; x++) { const i = y * g.w + x; if (!g.mat[i]) continue; const k = (x + y) % 4; if (k === 0) g.mat[i] = BED; else if (k === 1) g.mat[i] = MAGMA; else if (k === 2) g.prot[i] = 1; }
  const imm = []; for (let i = 0; i < g.mat.length; i++) if (g.mat[i] === BED || g.mat[i] === MAGMA || g.prot[i]) imm.push([i, g.mat[i]]);
  const st = stateWith(); explode(g, st, { x: s.c.x, y: s.c.y, fuse: 0, n: 1 });
  for (const [i, m] of imm) assert.equal(g.mat[i], m, 'immune cell ' + i);
  // too hard for a power-7 hit (s < 0.22): temporarily harden granite
  const h0 = MATERIALS[G].hardness; MATERIALS[G].hardness = 60;
  try { const t = SCEN.drill1(); assert.equal(waveCount(t, 8), 0); const b = t.g.mat.slice(); explode(t.g, st, { x: t.c.x, y: t.c.y, fuse: 0, n: 1 }); assert.deepEqual(t.g.mat, b); } finally { MATERIALS[G].hardness = h0; }
  // a charge buried in solid rock: only itself and neighbours are in play, nothing immune breaks
  const u = SCEN.pocket3(); for (let y = B - 9; y <= B + 9; y++) for (let x = 91; x <= 109; x++) if (!(Math.abs(x - 100) <= 1 && y >= B - 1 && y <= B + 1)) u.g.mat[y * u.g.w + x] = BED;
  assert.equal(waveCount(u, 8), 0, 'a pocket sealed in bedrock');
});

test('determinism: the same blast leaves identical mat / den bytes, also with a dirty reused scratch; another blast in between does not matter', () => {
  const run = (scratch) => { const s = SCEN.tunnelEnd(); initChunks(s.g); explode(s.g, stateWith(), { x: s.c.x, y: s.c.y, fuse: 0, n: 7 }); return [Buffer.from(s.g.mat), Buffer.from(s.g.den)]; };
  const a = run(), big = SCEN.cavern(); blastWave(big.g, big.c.x, big.c.y, 14, P, sc, TOOL); const b = run();
  assert.ok(a[0].equals(b[0]) && a[1].equals(b[1]));
  const f1 = makeScratch(), s1 = SCEN.room(); blastWave(s1.g, s1.c.x, s1.c.y, 11, P, f1, TOOL); const l1 = Array.from(f1.broken.slice(0, f1.nBroken));
  blastWave(s1.g, s1.c.x, s1.c.y, 11, P, sc, TOOL); assert.deepEqual(Array.from(sc.broken.slice(0, sc.nBroken)), l1);
});

test('budget: the total crush energy never exceeds kE x r^2 and a tight budget cuts the crater', () => {
  const s = SCEN.drill1(), r = 8;
  blastWave(s.g, s.c.x, s.c.y, r, P, sc, TOOL); const full = sc.nBroken; assert.ok(sc.spent <= sc.budget);
  const tight = { ...P, kE: 2 }; blastWave(s.g, s.c.x, s.c.y, r, tight, sc, TOOL);
  assert.ok(sc.spent <= 2 * r * r + 1e-9 && sc.nBroken < full * 0.6, 'cut to ' + sc.nBroken + ' of ' + full);
  const cap = { ...P, capR: 0.5 }; blastWave(s.g, s.c.x, s.c.y, r, cap, sc, TOOL); assert.ok(sc.nBroken < full * 0.2);
});

test('loot: ore gives 60 % (80 % with Saanto 5, 90 % at 15), stone never pays, rubble only comes from plain stone', () => {
  const mk = () => { const s = SCEN.drill1(); for (let y = B - 3; y <= B; y++) { const i = y * s.g.w + 101; s.g.mat[i] = COAL; s.g.den[i] = 255; } initChunks(s.g); return s; };
  for (const [lv, frac] of [[0, 0.6], [5, 0.8], [15, 0.9]]) {
    const s = mk(), st = stateWith({ up: { blastYield: lv } }); const r = explode(s.g, st, { x: s.c.x, y: s.c.y, fuse: 0, n: 1 });
    assert.ok(Math.abs(r.gains.get(COAL) - 4 * yieldAmount(255, COAL, {}) * frac) < 1e-9, 'level ' + lv); assert.ok(Math.abs(blastYield(st) - frac) < 1e-9);
    for (let y = B - 3; y <= B; y++) assert.equal(s.g.mat[y * s.g.w + 101], 0);
  }
  const s = mk(); explode(s.g, stateWith(), { x: s.c.x, y: s.c.y, fuse: 0, n: 1 }); let g = 0; for (let i = 0; i < s.g.mat.length; i++) if (s.g.mat[i] === GRAVEL) g++; assert.ok(g > 10 && g < 120, 'gravel ' + g);
});

test('economy: ordinary tunnel use keeps today\'s loot (dead end x1.0-1.17, floor x0.84-1.0), a drill hole digs ~60 % more, an open face about half', () => {
  const per = (k) => { const s = SCEN[k](); return waveCount(s, 8) / circle(s.g, s.c, 8); };
  assert.ok(per('tunnelEnd') >= 1.0 && per('tunnelEnd') <= 1.17); assert.ok(per('tunnelMid') >= 0.84 && per('tunnelMid') <= 1.0);
  assert.ok(per('drillOff') >= 1.4 && per('drill1') > 1.45 && per('drill1') < 1.8); assert.ok(per('cavern') < 0.6);
});

test('structures: a ladder in the gas within r is destroyed (wood back), one beyond r stays, the station row is immune', () => {
  const s = SCEN.tunnelEnd(), g = s.g, st = stateWith(); st.mine = { built: 10 };
  const near = (B - 1) * g.w + 95, far = (B - 1) * g.w + 60; g.build[near] = B_LADDER; g.build[far] = B_LADDER;
  const r = explode(g, st, { x: s.c.x, y: s.c.y, fuse: 0, n: 1 });
  assert.equal(g.build[near], 0); assert.equal(g.build[far], B_LADDER); assert.equal(r.structs.ladder, 1);
});

test('trees: felled only when inside r and reached by the gas', () => {
  const s = SCEN.surface(), g = s.g; g.trees = [{ x: 103, y: B + 1 }, { x: 160, y: B + 1 }];
  explode(g, stateWith(), { x: s.c.x, y: s.c.y, fuse: 0, n: 1 }); assert.ok(g.trees[0].cut); assert.ok(!g.trees[1].cut);
  const t = SCEN.drill1(); t.g.trees = [{ x: 101, y: B - 4 }];                      // behind rock: the gas of a drill hole never gets there
  t.g.mat[(B - 5) * t.g.w + 101] = G; t.g.mat[(B - 5) * t.g.w + 100] = G; t.g.mat[(B - 6) * t.g.w + 101] = G; t.g.mat[(B - 6) * t.g.w + 100] = G;
  explode(t.g, stateWith(), { x: t.c.x, y: t.c.y, fuse: 0, n: 1 }); assert.ok(!t.g.trees[0].cut, 'rock between the gas and the tree');
});

test('chain reaction unchanged: a charge inside r goes off 6 ticks later; at most one blast per tick, a second due charge waits one tick', () => {
  const s = SCEN.room(), g = s.g, st = stateWith(); initChunks(g);
  g.charges.push({ x: 98, y: B - 6, fuse: 1, n: 1 }, { x: 97, y: B - 8, fuse: 100, n: 2 }, { x: 40, y: B - 6, fuse: 100, n: 3 });
  assert.equal(tickCharges(g, st), 1); assert.equal(g.charges.length, 2);
  assert.equal(g.charges.find((c) => c.n === 2).fuse, 6, 'the neighbour is set to the chain fuse'); assert.equal(g.charges.find((c) => c.n === 3).fuse, 99);
  for (let i = 0; i < 5; i++) assert.equal(tickCharges(g, st), 0);
  assert.equal(tickCharges(g, st), 1); assert.equal(g.charges.length, 1);
  const h = SCEN.room(); initChunks(h.g); h.g.charges.push({ x: 98, y: B - 6, fuse: 1, n: 1 }, { x: 10, y: B - 6, fuse: 1, n: 2 });
  assert.equal(tickCharges(h.g, st), 1, 'one blast'); assert.equal(h.g.charges.length, 1); assert.equal(h.g.charges[0].fuse, 1);
  assert.equal(tickCharges(h.g, st), 1, 'the other one the next tick'); assert.equal(h.g.charges.length, 0);
});

test('upgrade lines past level 5 reach the blast: radius 11 at 5, 14 at 15, yield 80 % at 5, 90 % at 15; levels 1-5 keep today\'s values; the crater grows', () => {
  const rr = (l) => blastRadius(stateWith({ up: { blastRadius: l } })), yy = (l) => blastYield(stateWith({ up: { blastYield: l } }));
  for (let l = 0; l <= 5; l++) { assert.equal(rr(l), 8 + 0.6 * l); assert.equal(yy(l), 0.6 + 0.04 * l); }
  assert.ok(Math.abs(rr(15) - 14) < 1e-9); assert.ok(Math.abs(yy(15) - 0.9) < 1e-9); assert.ok(rr(10) > rr(5) && rr(15) > rr(10));
  assert.ok(waveCount(SCEN.tunnelEnd(), rr(15)) / waveCount(SCEN.tunnelEnd(), rr(5)) > 1.4);
});

test('confinement of the spot comes from the wave\'s own gas flood: drill hole off a tunnel 0.89, pocket 0.65, tunnel dead end 0.57, tunnel floor 0.36, cavern / open 0.33; the flood is at most 1200 cells', () => {
  const h = (k) => { const s = SCEN[k](); return confinement(s.g, s.c.x, s.c.y); };
  assert.ok(h('drillOff') > 0.85 && h('drill1') > 0.95 && h('pocket3') > 0.62 && h('pocket3') < 0.7 && h('tunnelEnd') > 0.53 && h('tunnelEnd') < 0.62, 'tight ' + h('drillOff') + ' ' + h('pocket3') + ' ' + h('tunnelEnd'));
  assert.ok(h('tunnelMid') > 0.32 && h('tunnelMid') < 0.42 && h('cavern') < 0.36 && h('surface') < 0.36 && h('cavern') < h('tunnelMid') && h('tunnelEnd') > h('tunnelMid'));
  const o = SCEN.cavern(); assert.ok(gasVolume(o.g, o.c.x, o.c.y) > 800 && gasVolume(o.g, o.c.x, o.c.y) <= 1200); assert.equal(gasVolume(SCEN.drill1().g, 100, B), 5);
  assert.ok(blastWave(o.g, o.c.x, o.c.y, 8, P, sc, TOOL).H > 0.3 && Math.abs(sc.H - h('cavern')) < 1e-12);
});

test('throw preview kinds: holes and pockets are tight, a player-sized tunnel (floor or dead end) is a tunnel, a cavern and the surface are open', () => {
  const kind = (k) => { const s = SCEN[k](); return confinementInfo(s.g, s.c.x, s.c.y).kind; };
  for (const k of ['drill1', 'drillOff', 'drillFloor', 'pocket3']) assert.equal(kind(k), 'tight', k);
  for (const k of ['tunnelEnd', 'tunnelMid', 'pocketFloor']) assert.equal(kind(k), 'tunnel', k);
  for (const k of ['cavern', 'surface']) assert.equal(kind(k), 'open', k);
});

test('speed (loose): the worst wave, r = 14 in a drill hole, stays well under 8 ms per blast after warm-up', () => {
  const s = SCEN.drill1(); for (let i = 0; i < 20; i++) blastWave(s.g, s.c.x, s.c.y, 14, P, sc, TOOL);
  const t = []; for (let i = 0; i < 60; i++) { const a = performance.now(); blastWave(s.g, s.c.x, s.c.y, 14, P, sc, TOOL); t.push(performance.now() - a); }
  t.sort((a, b) => a - b); assert.ok(t[Math.floor(t.length * 0.95)] < 8, 'p95 ' + t[Math.floor(t.length * 0.95)].toFixed(2) + ' ms');
});
