// Aim line regression (user report: a lone cell floating between the player and the cursor was never dug by the drill / jackhammer).
// Causes: (1) the aim was a thin ray from the chest that passed ~0.4 cells over the cell (the hold tool is drawn a cell below the chest),
// so nothing was targeted; (2) when the ray hit a non-mineral cell the mineral assist jumped to ore farther along the aim; (3) the ray was
// sampled every 0.5 cells and missed cells it crossed only near a corner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findTarget, aimPreview, digUpdate, hitCell, forHitCells, PROBE, ASSIST_SLACK } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { newGame } from '../js/shared/state.js';

const W = 80, H = 60, PX = 40.5, FEET = 30, CX = PX, CY = FEET - 5;      // chest (40.5, 25)
function world() {
  const mat = new Uint8Array(W * H), den = new Uint8Array(W * H).fill(255);
  return { w: W, h: H, mat, den, prot: new Uint8Array(W * H), build: new Uint8Array(W * H), surface: new Int16Array(W), trees: [], player: { x: PX, y: FEET }, digCd: 0 };
}
const set = (m, x, y, id) => { m.mat[y * W + x] = MAT_INDEX[id]; m.den[y * W + x] = 255; };
const st = (extra = {}) => { const s = newGame(1); s.settings = { ...s.settings, smartAim: true, mineralAim: true, ...extra }; s.player.upgrades = {}; return s; };
/** The screenshot: a dug tunnel, a rock face 10.5 cells ahead with exposed ore, one granite cell floating at (lx, ly). */
function tunnel(lone) {
  const m = world();
  for (let y = 10; y <= 40; y++) for (let x = 51; x <= 60; x++) set(m, x, y, 'granite');
  for (let y = 30; y <= 40; y++) for (let x = 25; x <= 50; x++) set(m, x, y, 'granite');            // floor
  for (const [x, y] of [[51, 27], [51, 28], [52, 27], [52, 29], [53, 28], [51, 22]]) set(m, x, y, 'copper');
  if (lone) set(m, lone[0], lone[1], 'granite');
  return m;
}
const SHOT = { lone: [45, 26], cursor: { x: 51.3, y: 26.17 } };          // the cell is 1..2 rows below the chest line, the cursor beyond it
const has = (pv, x, y) => !!pv && pv.cells.some(c => c.i === y * W + x);
/** Hold the trigger on `aim` for up to `max` ticks; tick at which (x,y) is cleared, or -1. */
function holdUntil(m, id, aim, [x, y], max = 300) {
  const s = st();
  for (let n = 1; n <= max; n++) { digUpdate(m, s, id, aim, true, 1 / 60); if (!m.mat[y * W + x]) return n; }
  return -1;
}

test('screenshot: drill and jackhammer target the lone cell under the aim line, preview shows it, holding digs it', () => {
  for (const id of ['drill', 'jackhammer']) {
    const m = tunnel(SHOT.lone);
    const t = findTarget(m, st(), TOOLS[id], SHOT.cursor.x, SHOT.cursor.y);
    assert.ok(t && t.x === 45 && t.y === 26 && !t.assist, id + ' ' + JSON.stringify(t));
    const pv = aimPreview(m, st(), id, SHOT.cursor);
    assert.ok(has(pv, 45, 26), id + ' preview includes the lone cell');
    assert.ok(holdUntil(m, id, SHOT.cursor, SHOT.lone, 120) > 0, id + ' digs it within 2 s');
  }
});

test('the assist never jumps over a solid cell on the aim line to a farther mineral (drill, jackhammer, pickaxe)', () => {
  for (const id of ['drill', 'jackhammer', 'pickaxe']) for (const [lone, cursor] of [
    [[45, 25], { x: 51.3, y: 25.5 }],         // lone cell on the chest line, cursor beyond it near the ore
    [[45, 26], { x: 45.6, y: 26.5 }],         // cursor exactly on the lone cell
    [[45, 26], { x: 48.5, y: 26.5 }],         // cursor in the air beyond it
  ]) {
    const m = tunnel(lone);
    const t = findTarget(m, st(), TOOLS[id], cursor.x, cursor.y);
    assert.ok(t && t.x === lone[0] && t.y === lone[1] && !t.assist, `${id} ${lone} ${JSON.stringify(t)}`);
    assert.ok(has(aimPreview(m, st(), id, cursor), lone[0], lone[1]), `${id} preview ${lone}`);
    assert.ok(holdUntil(m, id, cursor, lone, 400) > 0, `${id} digs ${lone}`);
  }
});

test('hold tools: a lone cell one row above or below the chest line, ahead of the drill, is dug first', () => {
  for (const id of ['drill', 'jackhammer']) for (const dy of [-1, 1]) {
    const lone = [45, 25 + dy], m = tunnel(lone), cursor = { x: 51.3, y: 25.5 };
    const t = findTarget(m, st(), TOOLS[id], cursor.x, cursor.y);
    assert.ok(t && t.x === lone[0] && t.y === lone[1], `${id} dy ${dy} ${JSON.stringify(t)}`);
    assert.ok(holdUntil(m, id, cursor, lone, 120) > 0, `${id} dy ${dy}`);
  }
  // the corridor is limited: a cell 3 rows off the line is not in the way (the far face / ore is the target)
  const m = tunnel([45, 28]);
  const t = findTarget(m, st(), TOOLS.drill, 51.3, 25.5);
  assert.ok(!t || t.x !== 45, JSON.stringify(t));
  assert.ok(PROBE.hold > 0 && PROBE.swing === 0 && ASSIST_SLACK === 1);
});

test('a mineral beside the direct hit (not farther along the aim) is still picked by the assist', () => {
  const m = world();
  for (let y = 15; y <= 35; y++) for (let x = 46; x <= 48; x++) set(m, x, y, 'granite');
  set(m, 46, 22, 'iron');                            // same face, 3 rows up: along the aim it is no farther than the granite hit
  for (const id of ['pickaxe', 'drill', 'jackhammer']) {
    m.aimLock = null;
    const t = findTarget(m, st(), TOOLS[id], 55, 25.5);
    assert.ok(t && t.assist && t.x === 46 && t.y === 22, id + ' ' + JSON.stringify(t));
  }
  // ...but not one behind the face
  const m2 = world();
  for (let y = 15; y <= 35; y++) set(m2, 46, y, 'granite');
  set(m2, 49, 22, 'iron');                           // exposed from above? no: behind the wall seen from the chest, and 3 cells farther along
  for (let x = 47; x <= 52; x++) set(m2, x, 21, 'granite');
  const t2 = findTarget(m2, st(), TOOLS.drill, 55, 25.5);
  assert.ok(t2 && !t2.assist && t2.x === 46, JSON.stringify(t2));
});

/** First cell along the line by fine sampling (reference; dense enough for these tests). */
function sampledFirst(m, dx, dy, reach, diggableOnly = true) {
  for (let t = 0.02; t <= reach; t += 0.0005) {
    const x = Math.floor(CX + dx * t), y = Math.floor(CY + dy * t), i = y * W + x;
    if ((x + 0.5 - CX) * dx + (y + 0.5 - CY) * dy < 0.5) continue;
    if (m.mat[i] && (!diggableOnly || !m.prot[i])) return [x, y];
  }
  return null;
}
test('exact traversal: a cell the aim line crosses only near a corner is hit (Shift / precise and swing tools)', () => {
  // from the chest (40.5,25) toward (41,25.54) the line clips the corner of cell (44,28); 0.5-step sampling skipped it
  const L = Math.hypot(0.5, 0.54), dx = 0.5 / L, dy = 0.54 / L, aim = { x: CX + dx * 12, y: CY + dy * 12 };
  const m = world(); set(m, 44, 28, 'granite'); set(m, 50, 34, 'granite');
  assert.deepEqual(sampledFirst(m, dx, dy, 14), [44, 28]);
  for (const id of ['pickaxe', 'shovel', 'drill', 'jackhammer']) {
    m.precise = true;
    const t = findTarget(m, st(), TOOLS[id], aim.x, aim.y);
    assert.ok(t && t.x === 44 && t.y === 28, id + ' precise ' + JSON.stringify(t));
    m.precise = false;
    const u = findTarget(m, st(), TOOLS[id], aim.x, aim.y);
    assert.ok(u && u.x === 44 && u.y === 28, id + ' ' + JSON.stringify(u));
  }
});

test('property: precise aim = the first cell the exact line crosses; smart aim never targets past it', () => {
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  let checked = 0;
  for (let k = 0; k < 400; k++) {
    const m = world();
    for (let n = 0; n < 40; n++) { const x = 28 + Math.floor(rnd() * 26), y = 13 + Math.floor(rnd() * 24); if (Math.abs(x + 0.5 - CX) > 1.5 || Math.abs(y + 0.5 - CY) > 4) set(m, x, y, rnd() < 0.3 ? 'iron' : 'granite'); }
    const a = rnd() * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a), aim = { x: CX + dx * 20, y: CY + dy * 20 };
    for (const id of ['pickaxe', 'drill', 'jackhammer']) {
      const tool = TOOLS[id], ref = sampledFirst(m, dx, dy, tool.reach - 0.01);
      m.precise = true; m.aimLock = null;
      const p = findTarget(m, st(), tool, aim.x, aim.y);
      if (ref) { assert.ok(p && p.x === ref[0] && p.y === ref[1], `${k} ${id} precise ${JSON.stringify(p)} vs ${ref}`); checked++; }
      m.precise = false; m.aimLock = null;
      const t = findTarget(m, st(), tool, aim.x, aim.y);
      if (ref) {
        assert.ok(t, `${k} ${id} smart finds something`);
        const along = (x, y) => (x + 0.5 - CX) * dx + (y + 0.5 - CY) * dy;
        assert.ok(along(t.x, t.y) <= along(ref[0], ref[1]) + ASSIST_SLACK + 1e-9, `${k} ${id} smart ${JSON.stringify(t)} past ${ref}`);
      }
    }
  }
  assert.ok(checked > 200, 'enough cases: ' + checked);
});

test('the bore follows the aim direction: tall across a horizontal aim, wide across a vertical one, tilted along a diagonal', () => {
  const m = world();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x + 0.5 - CX, y + 0.5 - CY) > 6) set(m, x, y, 'granite');
  const span = (cells) => { const xs = cells.map(c => c.i % W), ys = cells.map(c => (c.i / W) | 0); return [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1]; };
  for (const id of ['drill', 'jackhammer']) {
    const right = aimPreview(m, st(), id, { x: CX + 9, y: CY + 0.01 }), down = aimPreview(m, st(), id, { x: CX + 0.01, y: CY + 9 });
    const [rw, rh] = span(right.cells), [dw, dh] = span(down.cells);
    assert.ok(rh > rw && right.cx > CX, `${id} aim right: ${rw}x${rh}`);
    assert.ok(dw > dh && down.cy > CY, `${id} aim down: ${dw}x${dh}`);
    const t = findTarget(m, st(), TOOLS[id], CX + 9, CY + 9);
    assert.ok(t.dx > 0.69 && t.dy > 0.69 && t.x > CX && t.y > CY, `${id} diagonal ${JSON.stringify(t)}`);
    // every cell of the bore is no more than rx along the aim from the centre (the bore is oriented along the aim)
    const pv = aimPreview(m, st(), id, { x: CX + 9, y: CY + 9 });
    for (const c of pv.cells) { const u = ((c.i % W) - t.x) * t.dx + (((c.i / W) | 0) - t.y) * t.dy; assert.ok(Math.abs(u) <= TOOLS[id].shape.rx + 1e-9, `${id} u ${u}`); }
  }
});

test('the aim preview is exactly the set of cells a hit changes', () => {
  for (const id of ['drill', 'jackhammer', 'pickaxe']) {
    const m = tunnel(SHOT.lone), s = st();
    const pv = aimPreview(m, s, id, SHOT.cursor), t = findTarget(m, s, TOOLS[id], SHOT.cursor.x, SHOT.cursor.y);
    const before = m.den.slice(), mat0 = m.mat.slice();
    hitCell(m, s, TOOLS[id], t.x, t.y, t.dx, t.dy);
    const changed = []; for (let i = 0; i < W * H; i++) if (m.den[i] !== before[i] || m.mat[i] !== mat0[i]) changed.push(i);
    const shown = new Set(pv.cells.filter(c => !c.hard).map(c => c.i));
    assert.ok(changed.length > 0 && changed.every(i => shown.has(i)), id + ' every changed cell was shown');
    let n = 0; forHitCells(m, s, TOOLS[id], t.x, t.y, t.dx, t.dy, () => n++);
    assert.ok(n <= pv.cells.length);
  }
});

test('settings: Shift digs the exact line only; mineral aim off keeps the corridor; smart aim off digs the cursor cell', () => {
  const m = tunnel(SHOT.lone);
  m.precise = true;
  const p = findTarget(m, st(), TOOLS.drill, SHOT.cursor.x, SHOT.cursor.y);
  assert.ok(!p || (p.x !== 45 && !p.assist), 'precise: the line passes over the lone cell ' + JSON.stringify(p));
  m.precise = false;
  const off = findTarget(m, st({ mineralAim: false }), TOOLS.drill, SHOT.cursor.x, SHOT.cursor.y);
  assert.deepEqual([off.x, off.y, !!off.assist], [45, 26, false]);
  const plain = findTarget(m, st({ smartAim: false }), TOOLS.drill, 45.5, 26.5);
  assert.deepEqual([plain.x, plain.y], [45, 26]);
  assert.equal(findTarget(m, st({ smartAim: false }), TOOLS.drill, 47.5, 26.5), null, 'smart aim off: an empty cursor cell is no target');
});
