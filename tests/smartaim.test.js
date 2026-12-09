import test from 'node:test';
import assert from 'node:assert/strict';
import { findTarget, aimPreview } from '../js/mine/model/dig.js';
import { isMineralMat } from '../js/mine/model/aimassist.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { tuning } from '../js/shared/dev/tuning.js';

const W = 80, H = 60, PX = 40, PY = 30;           // chest at (40, 25)
function world() {
  const mat = new Uint8Array(W * H), den = new Uint8Array(W * H).fill(255);
  return { w: W, h: H, mat, den, prot: new Uint8Array(W * H), build: new Uint8Array(W * H), surface: new Int16Array(W), trees: [], player: { x: PX, y: PY } };
}
const set = (m, x, y, id) => { m.mat[y * W + x] = MAT_INDEX[id]; };
const st = (extra = {}) => ({ settings: { smartAim: true, ...extra }, player: { upgrades: {}, relics: [] } });
// aim straight right of the chest at x = 50 (the granite face), ore one row above it
function scene() {
  const m = world();
  for (let y = 22; y <= 28; y++) set(m, 46, y, 'granite');     // granite wall
  set(m, 46, 23, 'iron');                                       // exposed ore in the wall, 2 rows above the aim line
  return m;
}
const aimAt = (m, x, y) => ({ x, y });

test('mineral notion: ore, gem and stone worth >= 5, not soil or cheap stone', () => {
  for (const id of ['iron', 'gold', 'quartz', 'bogoak', 'marble', 'slate', 'soapstone']) assert.ok(isMineralMat(MAT_INDEX[id]), id);
  for (const id of ['soil', 'sand', 'gravel', 'granite', 'limestone', 'chalk', 'schist', 'bedrock']) assert.ok(!isMineralMat(MAT_INDEX[id]), id);
});

test('picks the exposed mineral in the cone when the direct aim hits granite', () => {
  const m = scene(), s = st();
  const t = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);
  assert.deepEqual([t.kind, t.x, t.y, t.assist], ['cell', 46, 23, true]);
  const pv = aimPreview(m, s, 'pickaxe', aimAt(m, 50, 25.5));
  assert.equal(pv.assist, true); assert.equal(pv.cx, 46); assert.equal(pv.cy, 23);
});

test('hold tools centre the bore on the mineral, pointing at it', () => {
  const m = world(), s = st();                          // the drill's reach is short: wall at x = 43
  for (let y = 22; y <= 28; y++) set(m, 43, y, 'granite');
  set(m, 43, 23, 'iron');
  const t = findTarget(m, s, TOOLS.drill, 50, 25.5);
  assert.equal(t.x, 43); assert.equal(t.y, 23);
  assert.ok(t.dy < 0 && t.dx > 0.9, 'oriented along chest -> ore');
});

test('minerals hidden behind rock are ignored (no line of sight)', () => {
  const m = scene();
  set(m, 46, 23, 'granite'); set(m, 47, 22, 'iron'); set(m, 45, 22, 'granite'); set(m, 45, 23, 'granite'); set(m, 45, 24, 'granite');
  // ore at (47,22) lies behind granite (46,23)/(46,22) seen from the chest
  for (let x = 41; x < 46; x++) for (let y = 21; y <= 25; y++) if (!m.mat[y * W + x]) set(m, x, y, 'granite');
  assert.equal(findTarget(m, st(), TOOLS.pickaxe, 50, 25.5).assist, undefined);
});

test('minerals outside the cone or the reach are ignored', () => {
  const m = world(), s = st();
  set(m, 46, 25, 'granite');
  set(m, 46, 5, 'iron');                                // far above the aim direction (outside cone)
  set(m, 62, 25, 'iron');                               // inside the cone but beyond the 14-cell reach
  const t = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);
  assert.equal(t.x, 46); assert.equal(t.y, 25); assert.ok(!t.assist);
  tuning.aimCone = 60; try { assert.ok(!findTarget(m, s, TOOLS.pickaxe, 50, 25.5).assist); } finally { tuning.aimCone = 28; }
});

test('a mineral hit directly is kept; no mineral falls back to the plain target', () => {
  const m = scene(), s = st();
  set(m, 46, 25, 'iron');
  const t = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);
  assert.deepEqual([t.x, t.y], [46, 25]); assert.ok(!t.assist);
  const m2 = world(); set(m2, 46, 25, 'granite');
  const t2 = findTarget(m2, s, TOOLS.pickaxe, 50, 25.5);
  assert.deepEqual([t2.x, t2.y], [46, 25]); assert.ok(!t2.assist);
  assert.equal(findTarget(world(), s, TOOLS.pickaxe, 50, 25.5), null);
});

test('not applied to axe, dynamite, hook or when the setting is off', () => {
  const m = scene();
  for (const id of ['axe', 'dynamite', 'hook']) { const t = findTarget(m, st(), TOOLS[id], 50, 25.5); assert.ok(!t || !t.assist, id); }
  const t = findTarget(m, st({ mineralAim: false }), TOOLS.pickaxe, 50, 25.5);
  assert.deepEqual([t.x, t.y, !!t.assist], [46, 25, false]);
});

test('the shovel does not lock on ore it cannot dig', () => {
  const t = findTarget(scene(), st(), TOOLS.shovel, 50, 25.5);
  assert.ok(!t || !t.assist);
});

test('hysteresis keeps the lock; re-picks when mined out', () => {
  const m = scene(), s = st();
  set(m, 46, 27, 'copper');                            // a second ore, just below the aim line
  const a = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);   // ore (46,23): offset 2 rows up; (46,27): 1.5 down... lock whichever wins
  const first = [a.x, a.y];
  // nudge the aim slightly towards the other ore: still keeps the lock (within the switch margin)
  const b = findTarget(m, s, TOOLS.pickaxe, 50, 25.5 + (first[1] === 23 ? 0.3 : -0.3));
  assert.deepEqual([b.x, b.y], first);
  // mine it out: the next ore is picked
  m.mat[first[1] * W + first[0]] = 0;
  const c = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);
  assert.ok(c.assist && (c.x !== first[0] || c.y !== first[1]));
  // the lock is dropped when nothing is left
  m.mat[c.y * W + c.x] = 0;
  const d = findTarget(m, s, TOOLS.pickaxe, 50, 25.5);
  assert.ok(!d || !d.assist); assert.equal(m.aimLock, null);
});

test('smart aim off: a direct hit is never overridden by the assist; Shift (mine.precise) bypasses it', () => {
  const m = scene();
  // aim at granite face (50,25.5): direct hit is granite; assist would pick the ore at (46,23)
  assert.ok(findTarget(m, st(), TOOLS.pickaxe, 50, 25.5).assist);
  const off = findTarget(m, st({ smartAim: false }), TOOLS.pickaxe, 46.5, 25.5);
  assert.ok(!off.assist); assert.equal(off.kind, 'cell');
  m.precise = true;
  const pr = findTarget(m, st(), TOOLS.pickaxe, 50, 25.5);
  assert.ok(!pr.assist); assert.deepEqual([pr.x, pr.y], [46, 25]);
});

// ---- hold tools (drill, jackhammer): the assist locks on and the bore is centred on the mineral during continuous hold ----
import { digUpdate } from '../js/mine/model/dig.js';
import { newGame } from '../js/shared/state.js';
const holdWorld = () => { const m = world(); m.digCd = 0; return m; };
/** Hold the trigger aimed at (50, 25.5) (the granite face) for up to `max` ticks; returns the tick at which `cell` was mined out (or -1) and the locks seen. */
function holdUntilMined(m, toolId, cells, max = 400) {
  const s = newGame(1); s.settings.smartAim = true; s.player.upgrades = {};
  const done = [], locks = [];
  for (let n = 1; n <= max; n++) {
    digUpdate(m, s, toolId, { x: 50, y: 25.5 }, true, 1 / 60);
    if (m.aimLock && (!locks.length || locks[locks.length - 1] !== m.aimLock.x + ',' + m.aimLock.y)) locks.push(m.aimLock.x + ',' + m.aimLock.y);
    for (const [x, y] of cells) if (!m.mat[y * W + x] && !done.some(d => d[0] === x && d[1] === y)) done.push([x, y, n]);
    if (done.length === cells.length) break;
  }
  return { done, locks };
}

test('jackhammer held on granite: locks the ore 35 degrees off the aim line and mines it, then the next ore', () => {
  const m = holdWorld();
  for (let y = 15; y <= 35; y++) for (let x = 43; x <= 45; x++) set(m, x, y, 'granite');
  set(m, 43, 22, 'iron'); set(m, 43, 27, 'copper');       // chest (40,25): both ~35 deg off the aim line, beyond the plain 28 deg cone
  const r = holdUntilMined(m, 'jackhammer', [[43, 22], [43, 27]]);
  assert.equal(r.done.length, 2, 'both ores mined: ' + JSON.stringify(r));
  assert.ok(r.done.every(d => d[2] < 200), 'within 200 ticks');
  assert.deepEqual(r.locks.slice(0, 2).sort(), ['43,22', '43,27']);
});

test('drill held on granite: locks an ore beyond its plain reach (10) and mines it, moving on to the next', () => {
  const m = holdWorld();
  for (let y = 15; y <= 35; y++) for (let x = 50; x <= 52; x++) set(m, x, y, 'granite');
  set(m, 50, 22, 'iron'); set(m, 50, 28, 'gold');         // ~10.8 cells from the chest: out of the plain reach, inside the hold-tool assist reach
  assert.ok(TOOLS.drill.reach < 10.5);
  const t = findTarget(m, st(), TOOLS.drill, 50, 25.5);
  assert.ok(t && t.assist, 'a lock appears'); assert.ok(aimPreview(m, st(), 'drill', { x: 50, y: 25.5 }).assist);
  const r = holdUntilMined(m, 'drill', [[50, 22], [50, 28]]);
  assert.equal(r.done.length, 2, JSON.stringify(r));
  assert.ok(r.done.every(d => d[2] < 200));
});

test('hold tools: Shift (precise) and the setting still bypass the assist; the pickaxe is unchanged', () => {
  const m = holdWorld();
  for (let y = 15; y <= 35; y++) for (let x = 43; x <= 45; x++) set(m, x, y, 'granite');
  set(m, 43, 22, 'iron');
  m.precise = true;
  for (const id of ['drill', 'jackhammer']) { const t = findTarget(m, st(), TOOLS[id], 50, 25.5); assert.ok(!t.assist, id); assert.equal(t.y, 25); }
  m.precise = false;
  for (const id of ['drill', 'jackhammer']) { const t = findTarget(m, st({ mineralAim: false }), TOOLS[id], 50, 25.5); assert.ok(!t.assist, id); }
  assert.ok(findTarget(m, st(), TOOLS.jackhammer, 50, 25.5).assist);
});

// ---- wide hold-tool assist: reach 10 / 9, cone ~50 deg, partial cells, whole veins ----
import { exposed, assistReach } from '../js/mine/model/aimassist.js';
import { generate } from '../js/mine/model/gen.js';

test('drill and jackhammer reach: 10 and 9 cells, assist searches 1.5 further', () => {
  assert.equal(TOOLS.drill.reach, 10); assert.equal(TOOLS.jackhammer.reach, 9);
  assert.equal(assistReach(TOOLS.drill), 11.5); assert.equal(assistReach(TOOLS.jackhammer), 10.5);
  assert.equal(TOOLS.drill.power, 3.2); assert.equal(TOOLS.jackhammer.power, 4.0);   // mining power unchanged
});

test('a cursor far beyond the reach still aims in its direction (and digs)', () => {
  for (const id of ['drill', 'jackhammer']) {
    const m = world();
    for (let y = 15; y <= 35; y++) for (let x = 44; x <= 46; x++) set(m, x, y, 'granite');
    set(m, 44, 25, 'iron');
    const t = findTarget(m, st(), TOOLS[id], 40 + 25, 25.5);      // cursor 25 cells away
    assert.ok(t && t.kind === 'cell' && t.x === 44 && t.y === 25, id + ' ' + JSON.stringify(t));
    const s = newGame(1); s.settings.smartAim = true; s.player.upgrades = {};
    for (let n = 0; n < 200; n++) digUpdate(m, s, id, { x: 65, y: 25.5 }, true, 1 / 60);
    assert.equal(m.mat[25 * W + 44], 0, id + ' mined');
  }
});

test('a partly dug mineral cell is a valid target and preferred over a whole one at similar angle', () => {
  const m = world();
  for (let y = 20; y <= 30; y++) set(m, 45, y, 'granite');
  set(m, 45, 22, 'iron'); set(m, 45, 28, 'iron');
  m.den[28 * W + 45] = 40;
  const t = findTarget(m, st(), TOOLS.drill, 50, 25.5);
  assert.deepEqual([t.x, t.y, t.assist], [45, 28, true]);
  // a lone partial cell with density 3 is targeted and removed
  const m2 = world(); for (let y = 20; y <= 30; y++) set(m2, 45, y, 'granite');
  set(m2, 45, 25, 'gold'); m2.den[25 * W + 45] = 3;
  const t2 = findTarget(m2, st(), TOOLS.jackhammer, 50, 25.5);
  assert.deepEqual([t2.x, t2.y], [45, 25]);
  const s = newGame(1); s.settings.smartAim = true; s.player.upgrades = {}; m2.digCd = 0;
  digUpdate(m2, s, 'jackhammer', { x: 50, y: 25.5 }, true, 1 / 60);
  assert.equal(m2.mat[25 * W + 45], 0); assert.equal(m2.den[25 * W + 45], 0);
});

test('a single mineral cell ~48 deg off the aim line is picked up by drill and jackhammer', () => {
  for (const id of ['drill', 'jackhammer']) {
    const m = world(); for (let y = 10; y <= 40; y++) for (let x = 44; x <= 46; x++) set(m, x, y, 'granite');
    set(m, 44, 29, 'copper');                                // from chest (40.5,25.5)... ~48 deg below the aim line
    const t = findTarget(m, st(), TOOLS[id], 50, 25.5);
    assert.ok(t && t.assist && t.x === 44 && t.y === 29, id + JSON.stringify(t));
  }
});

for (const id of ['drill', 'jackhammer']) for (const dist of [8, 25]) test(`${id} held toward a real generated vein from ${dist} cells leaves no mineral within reach and sight`, () => {
  const f = generate({ seed: 3, w: 160, h: 230 }), { w, h } = f;
  const isM = (i) => f.mat[i] && isMineralMat(f.mat[i]);
  // the first mineral blob (>= 14 cells) well below the surface
  const seen = new Uint8Array(w * h); let blob = null;
  for (let i = 0; i < w * h && !blob; i++) if (!seen[i] && isM(i) && (i / w | 0) - f.surface[i % w] > 24) {
    const stack = [i], cells = []; seen[i] = 1;
    while (stack.length) { const j = stack.pop(); cells.push(j); const x = j % w, y = j / w | 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const nx = x + a, ny = y + b; if (nx < 3 || nx >= w - 3 || ny < 0 || ny >= h - 8) continue; const k = ny * w + nx; if (!seen[k] && f.mat[k] === f.mat[i]) { seen[k] = 1; stack.push(k); } } }
    if (cells.length >= 14 && cells.length <= 90) blob = cells;
  }
  assert.ok(blob, 'a vein exists');
  const m = { ...f, mat: f.mat.slice(), den: f.den.slice(), trees: [], player: { x: 0, y: 0 }, digCd: 0 };
  const cx = blob.reduce((a, j) => a + j % w, 0) / blob.length + 0.5, cy = blob.reduce((a, j) => a + (j / w | 0), 0) / blob.length + 0.5;
  const px = Math.round(cx - 8) + 0.5, feet = Math.round(cy + 5); m.player.x = px; m.player.y = feet;
  for (let y = feet - 9; y < feet; y++) for (let x = Math.floor(px) - 1; x <= Math.floor(px) + 1; x++) { m.mat[y * w + x] = 0; m.den[y * w + x] = 0; m.prot[y * w + x] = 0; }
  const dx = cx - px, dy = cy - (feet - 5), L = Math.hypot(dx, dy), aim = { x: px + dx / L * dist, y: feet - 5 + dy / L * dist };
  const s = newGame(1); s.settings.smartAim = true; s.player.upgrades = {};
  for (let n = 0; n < 60 * 30; n++) digUpdate(m, s, id, aim, true, 1 / 60);
  const left = blob.filter(j => { if (!m.mat[j]) return false; const x = j % w, y = j / w | 0, d = Math.hypot(x + 0.5 - px, y + 0.5 - (feet - 5)); return d > 0.5 && d <= assistReach(TOOLS[id]) && exposed(m, px, feet - 5, x, y, d); });
  assert.deepEqual(left.map(j => [j % w, j / w | 0, m.den[j]]), []);
  assert.ok(blob.some(j => !m.mat[j]), 'something was mined');
});
