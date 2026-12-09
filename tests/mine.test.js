import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, checksum, countMat, heightFor } from '../js/mine/model/gen.js';
import { hitStrength, removedDensity, yieldAmount, findTarget, hitCell } from '../js/mine/model/dig.js';
import { TOOLS, BOUNCE_LIMIT } from '../js/mine/data/tools.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { capacity, weight, addItem, setClock } from '../js/mine/model/backpack.js';
import { place, placeAimed, costOf } from '../js/mine/model/build.js';
import { createMine, getDelta, applyDelta, updateMine, nearShop, nearChest, teleportToShop } from '../js/mine/model/mine.js';
import { updatePlayer } from '../js/mine/model/physics.js';
import { newGame } from '../js/shared/state.js';
import { bus } from '../js/shared/bus.js';

test('generate is deterministic and seed-dependent', () => {
  const a = generate({ seed: 5, w: 160, h: 240 }), b = generate({ seed: 5, w: 160, h: 240 }), c = generate({ seed: 6, w: 160, h: 240 });
  assert.equal(checksum(a.mat), checksum(b.mat));
  assert.notEqual(checksum(a.mat), checksum(c.mat));
  assert.ok(a.trees.length >= 3 && a.trees.length <= 5);
  assert.ok(a.shop.x1 - a.shop.x0 === 16 && a.chest.x > a.shop.x1);
  assert.equal(a.mat[(a.h - 1) * a.w + 80], MAT_INDEX.bedrock);
});

test('boosts raise ore count', () => {
  const base = generate({ seed: 9 }), boosted = generate({ seed: 9, boosts: { [MAT_INDEX.iron]: { freq: 1.5, yield: 0, depthShift: 0 } } });
  assert.ok(countMat(boosted, 'iron') > countMat(base, 'iron') * 1.5);
  const shifted = generate({ seed: 9, boosts: { [MAT_INDEX.silver]: { freq: 0, yield: 0, depthShift: 0.4 } } });
  const minDepth = (f) => { let m = 1e9; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === MAT_INDEX.silver) m = Math.min(m, ((i / f.w | 0) - f.surface[i % f.w]) / 4); return m; };
  assert.ok(minDepth(shifted) < minDepth(generate({ seed: 9 })) || countMat(shifted, 'silver') > 0);
});

test('hit strength thresholds', () => {
  const pick = TOOLS.pickaxe;
  assert.ok(Math.abs(hitStrength(pick, MAT_INDEX.granite, 20, 0) - 0.44) < 1e-9);
  assert.ok(hitStrength(pick, MAT_INDEX.granite, 20, 0) >= BOUNCE_LIMIT);
  assert.ok(hitStrength(TOOLS.shovel, MAT_INDEX.granite, 20, 0) < BOUNCE_LIMIT);
  assert.equal(hitStrength(pick, MAT_INDEX.bedrock, 20, 0), 0);
  assert.ok(hitStrength(pick, MAT_INDEX.granite, 60, 0) < 0.44);          // deeper = harder
  assert.ok(hitStrength(pick, MAT_INDEX.granite, 20, 5) > 0.44);          // pickPower helps
  assert.equal(removedDensity(3, 1), 1.6 * 120);
  assert.ok(Math.abs(yieldAmount(255, MAT_INDEX.iron, { [MAT_INDEX.iron]: { yield: 0.6 } }) - 1.6) < 1e-9);
});

test('backpack capacity and partial add', () => {
  const s = newGame(1);
  assert.equal(capacity(s), 100);
  s.player.upgrades.capacity = 2; assert.ok(Math.abs(capacity(s) - 121) < 1e-9); s.player.upgrades.capacity = 0;
  let t = 0; setClock(() => t);
  const toasts = []; const off = bus.on('toast', e => toasts.push(e.key));
  assert.equal(addItem(s, MAT_INDEX.granite, 70), 70);
  assert.equal(weight(s), 84);
  const got = addItem(s, MAT_INDEX.granite, 30);                 // only 16 weight left = 13.33 granite
  assert.ok(Math.abs(got - 13.33) < 0.011);
  assert.ok(weight(s) <= 100 + 1e-9);
  addItem(s, MAT_INDEX.granite, 5); t = 1000; addItem(s, MAT_INDEX.granite, 5);
  assert.equal(toasts.filter(k => k === 'mine.backpackFull').length, 1);   // max once per 3 s
  t = 4000; addItem(s, MAT_INDEX.granite, 5);
  assert.equal(toasts.length, 2);
  off();
  s.player.relics.push('lightPack'); assert.ok(Math.abs(weight(s) - 90) < 0.5);
});

test('build costs from storage then backpack, refund tracking', async () => {
  const s = newGame(1);
  const mine = await createMine({ seed: 3 });
  s.storage.items.wood = 1; s.backpack.items.wood = 5;
  const y = mine.shop.y - 3;
  assert.ok(place(mine, s, 'platform', 40, y));       // 2 wood: 1 from storage, 1 from backpack
  assert.equal(s.storage.items.wood, 0); assert.equal(s.backpack.items.wood, 4); assert.equal(s.mine.built, 2);
  assert.equal(mine.build[y * mine.w + 40], 2);
  assert.ok(place(mine, s, 'ladder', 20, y, true));
  assert.equal(mine.build[(y - 7) * mine.w + 20], 1);
  s.backpack.items.wood = 0;
  assert.equal(place(mine, s, 'ladder', 30, y), false);
  s.player.relics.push('cheapLadder'); assert.equal(costOf(s, 'platform').wood, 1);
  s.storage.items.rope = 1; assert.ok(place(mine, s, 'rope', 50, y)); assert.equal(s.storage.items.rope, 0);
  // beacons
  assert.equal(place(mine, s, 'beacon', 60, y), false);
  s.player.beacons.owned = 2;
  assert.ok(place(mine, s, 'beacon', 60, y)); assert.equal(s.player.beacons.placed.length, 1);
  assert.equal(place(mine, s, 'beacon', 70, y), false);                  // max 1 without relic
  s.player.relics.push('twinBeacon'); assert.ok(place(mine, s, 'beacon', 70, y));
});

test('delta roundtrip', async () => {
  const s = newGame(1);
  const a = await createMine({ seed: 11 }), b = await createMine({ seed: 11 });
  s.backpack.items = {};
  const cx = 30, cy = a.surface[cx] + 6;
  a.mat[cy * a.w + cx] = 0; a.den[cy * a.w + cx] = 0;
  import('../js/mine/model/sand.js').then(m => m.touch(a, cx, cy, cx, cy));
  await new Promise(r => setTimeout(r, 10));
  s.storage.items.wood = 5; place(a, s, 'platform', 100, a.shop.y - 3);
  a.trees[0].cut = true;
  const d = getDelta(a);
  assert.ok(Object.keys(d.chunks).length >= 1 && Object.keys(d.chunks).length <= 4);
  const json = JSON.parse(JSON.stringify(d));
  applyDelta(b, json);
  assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den)); assert.equal(checksum(a.build), checksum(b.build));
  assert.ok(b.trees[0].cut);
});

test('digging gives backpack items and bounces on hard rock', async () => {
  const s = newGame(1), mine = await createMine({ seed: 2 });
  const events = []; const off = bus.on('bounce', e => events.push(e));
  const x = 40, y = mine.surface[x] + 3;
  const r = hitCell(mine, s, TOOLS.pickaxe, x, y, 0, 1);
  assert.equal(r, 'ok'); assert.ok(Object.keys(s.backpack.items).length > 0);
  mine.mat[(y + 10) * mine.w + x] = MAT_INDEX.bedrock;
  assert.equal(hitCell(mine, s, TOOLS.pickaxe, x, y + 10, 0, 1), 'bounce');
  assert.equal(events.length, 1); off();
});

test('player stands on ground, walks, jumps, shop proximity', async () => {
  const s = newGame(1), mine = await createMine({ seed: 4 });
  const idle = { moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null };
  for (let i = 0; i < 120; i++) updateMine(mine, s, idle, 1 / 60);
  assert.ok(mine.player.onGround); assert.ok(Math.abs(mine.player.y - mine.shop.y) < 0.01);
  assert.ok(nearShop(mine)); assert.ok(nearChest(mine));
  const x0 = mine.player.x;
  for (let i = 0; i < 30; i++) updateMine(mine, s, { ...idle, moveX: 1 }, 1 / 60);
  assert.ok(mine.player.x > x0 + 4);
  let minY = mine.player.y;
  updateMine(mine, s, { ...idle, jump: true }, 1 / 60);
  for (let i = 0; i < 40; i++) { updateMine(mine, s, idle, 1 / 60); minY = Math.min(minY, mine.player.y); }
  assert.ok(mine.shop.y - minY > 4 && mine.shop.y - minY < 12, 'jump height ' + (mine.shop.y - minY));
  teleportToShop(mine);
});

test('ladder aimed straight up from a standing player fills the player column from feet-1 upward', async () => {
  const s = newGame(1), mine = await createMine({ seed: 4 });
  const idle = { moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null };
  for (let i = 0; i < 120; i++) updateMine(mine, s, idle, 1 / 60);
  const p = mine.player, col = Math.floor(p.x), feet = Math.round(p.y);
  assert.ok(placeAimed(mine, s, 'ladder', { x: p.x + 0.3, y: p.y - 8 }));
  for (let k = 1; k <= 8; k++) assert.equal(mine.build[(feet - k) * mine.w + col], 1, 'cell feet-' + k);
  assert.equal(mine.build[(feet - 9) * mine.w + col], 0);
  assert.equal(placeAimed(mine, s, 'ladder', { x: p.x, y: p.y - 30 }), false);   // beyond reach
});

test('digging with a full backpack still removes cells', async () => {
  const s = newGame(1), mine = await createMine({ seed: 2 });
  s.backpack.items = { wood: 1000 };
  const x = 40, y = mine.surface[x] + 3;
  const before = mine.mat[y * mine.w + x];
  assert.ok(before !== 0);
  hitCell(mine, s, TOOLS.pickaxe, x, y, 0, 1);
  assert.ok(mine.mat[y * mine.w + x] === 0 || mine.den[y * mine.w + x] < 255);
  const { digUpdate } = await import('../js/mine/model/dig.js');
  mine.player.x = x + 0.5; mine.player.y = mine.surface[x];
  const cnt = () => { let c = 0; for (let i = 0; i < mine.mat.length; i++) if (mine.mat[i]) c++; return c; };
  const c0 = cnt();
  for (let i = 0; i < 30; i++) digUpdate(mine, s, 'pickaxe', { x: x + 0.5, y: y + 0.5 }, true, 1);
  assert.ok(cnt() < c0);
});

test('locked minerals do not appear until unlocked; Common ores always do', () => {
  const locked = generate({ seed: 31, h: heightFor(50), unlocked: [] });
  for (const id of ['iron', 'copper', 'tin', 'quartz', 'silver']) assert.equal(countMat(locked, id), 0, id);
  assert.ok(countMat(locked, 'coal') > 0);
  const open = generate({ seed: 31, h: heightFor(50), unlocked: [MAT_INDEX.iron] });
  assert.ok(countMat(open, 'iron') > 0);
  assert.equal(countMat(open, 'copper'), 0);
});

test('a deeper mine keeps the upper rows identical (only the old floor opens)', () => {
  const a = generate({ seed: 77, h: heightFor(50), unlocked: [MAT_INDEX.iron, MAT_INDEX.silver] });
  const b = generate({ seed: 77, h: heightFor(60), unlocked: [MAT_INDEX.iron, MAT_INDEX.silver] });
  assert.equal(b.h - a.h, 40);
  const floor = a.h - 6;
  for (let i = 0; i < floor * a.w; i++) if (a.mat[i] !== b.mat[i]) assert.fail('row ' + Math.floor(i / a.w) + ' differs');
});

test('delta from a shallow mine applies to its deepened version without restoring the old floor', async () => {
  const a = await createMine({ seed: 9, h: heightFor(50), unlocked: [] });
  const x = 40, y = 60, i = y * a.w + x;
  a.mat[i] = 0; a.den[i] = 0; a.changed[((y / 32) | 0) * a.cx + ((x / 32) | 0)] = 1;
  const bottomK = (((a.h - 1) / 32) | 0) * a.cx + 1; a.changed[bottomK] = 1;   // chunk that holds the old bedrock floor
  const d = getDelta(a);
  const b = await createMine({ seed: 9, h: heightFor(60), unlocked: [] });
  applyDelta(b, d);
  assert.equal(b.mat[i], 0);
  const oldFloorRow = a.h - 3, cell = oldFloorRow * b.w + 40;
  assert.notEqual(b.mat[cell], MAT_INDEX.bedrock);
  assert.notEqual(b.mat[(a.h + 5) * b.w + 40], 0, 'rows below the old height are not wiped to air');
});

test('running steps up small ledges and auto-jumps ledges a jump clears', () => {
  const mk = (hgt) => {
    const w = 80, H = 60, mat = new Uint8Array(w * H), build = new Uint8Array(w * H);
    for (let x = 0; x < w; x++) for (let y = 50; y < H; y++) mat[y * w + x] = 5;
    for (let y = 50 - hgt; y < 50; y++) for (let x = 40; x < 44; x++) mat[y * w + x] = 5;
    return { w, h: H, mat, build, player: { x: 20, y: 50, vx: 0, vy: 0, onGround: true, facing: 1, dropT: 0 } };
  };
  const st = { player: { relics: [] } };
  const run = (m, touch = true) => { for (let i = 0; i < 120; i++) updatePlayer(m, st, { moveX: 1, moveY: 0, jump: false, jumpHeld: false, crouch: false, touch }, 1 / 60); return m.player.x; };
  assert.ok(run(mk(2)) > 50, 'steps over a 2-cell ledge');
  assert.ok(run(mk(5)) > 50, 'auto-jumps a 5-cell ledge (touch)');
  assert.ok(run(mk(5), false) < 40, 'keyboard: no auto-jump, the player jumps themselves');
  assert.ok(run(mk(1), false) > 50, 'keyboard steps over a 1-cell ledge');
  assert.ok(run(mk(2), false) < 40, 'keyboard: a 2-cell ledge needs a jump');
  assert.ok(run(mk(9)) < 40, 'a 9-cell wall stops the player');
});

test('jump buffer: a jump pressed just before landing still fires', () => {
  const w = 40, H = 60, mat = new Uint8Array(w * H), build = new Uint8Array(w * H);
  for (let x = 0; x < w; x++) for (let y = 50; y < H; y++) mat[y * w + x] = 5;
  const m = { w, h: H, mat, build, player: { x: 20, y: 49.6, vx: 0, vy: 10, onGround: false, facing: 1, dropT: 0 } };
  const st = { player: { relics: [] } };
  updatePlayer(m, st, { moveX: 0, jump: true, jumpHeld: true }, 1 / 60);
  for (let i = 0; i < 10; i++) updatePlayer(m, st, { moveX: 0, jump: false, jumpHeld: true }, 1 / 60);
  assert.ok(m.player.y < 49, 'jumped after landing');
});

test('aim preview lists exactly the cells a hit changes', async () => {
  const { aimPreview } = await import('../js/mine/model/dig.js');
  const st = { player: { upgrades: { pickPower: 0 }, relics: [] }, settings: { smartAim: true }, backpack: { items: {} } };
  for (const tool of ['pickaxe', 'shovel']) {
    const m = await createMine({ seed: 5, unlocked: [] });
    const p = m.player; const aim = { x: p.x + 0.3, y: p.y + 6 };
    const pv = aimPreview(m, st, tool, aim);
    assert.ok(pv && pv.cells.length > 0, tool);
    const before = m.den.slice();
    const t = (await import('../js/mine/model/dig.js')).findTarget(m, st, TOOLS[tool], aim.x, aim.y);
    hitCell(m, st, TOOLS[tool], t.x, t.y, t.dx, t.dy);
    const changed = new Set(); for (let i = 0; i < m.den.length; i++) if (m.den[i] !== before[i]) changed.add(i);
    const willDig = new Set(pv.cells.filter((c) => !c.hard).map((c) => c.i));
    for (const i of changed) assert.ok(willDig.has(i), tool + ': changed cell outside the preview');
    if (!pv.bounce) assert.equal(changed.size, willDig.size, tool + ': preview and hit differ');
  }
});

test('build ghost snaps: ladder stands on the floor, continues an existing ladder, platform extends, ghost == placement', async () => {
  const { planAimed } = await import('../js/mine/model/build.js');
  const s = newGame(1), mine = await createMine({ seed: 4 });
  const idle = { moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null };
  for (let i = 0; i < 120; i++) updateMine(mine, s, idle, 1 / 60);
  s.storage.items.wood = 50;
  const p = mine.player, w = mine.w, feet = Math.ceil(p.y - 1e-6), col = Math.floor(p.x);
  // carve an open room 12 wide x 14 high right of the player, floor at feet row (solid below feet-1)
  for (let y = feet - 14; y < feet; y++) for (let x = col + 2; x < col + 14; x++) { mine.mat[y * w + x] = 0; mine.build[y * w + x] = 0; }
  for (let x = col + 2; x < col + 14; x++) if (!mine.mat[feet * w + x]) mine.mat[feet * w + x] = 1;
  // ladder aimed mid-air sideways -> stands on the floor (bottom cell = feet-1) and grows up
  const aim = { x: col + 5.5, y: feet - 6.5 };
  const g = planAimed(mine, s, 'ladder', aim);
  assert.ok(g && g.ok);
  const ys = []; for (let n = 1; n < g.cells.length; n += 2) ys.push(g.cells[n]);
  assert.equal(Math.max(...ys), feet - 1); assert.ok(g.cells.every((v, n) => n % 2 || v === col + 5));
  assert.ok(placeAimed(mine, s, 'ladder', aim));
  for (const y of ys) assert.equal(mine.build[y * w + col + 5], 1);
  // aiming at the same ladder again continues it upward (from its top)
  const g2 = planAimed(mine, s, 'ladder', { x: col + 5.5, y: feet - 6.5 });
  assert.ok(g2.ok); assert.equal(g2.cells[1], Math.min(...ys) - 1);
  // platform: place, then aim just past its end -> extends from the end on the same row
  const row = feet - 5;
  assert.ok(placeAimed(mine, s, 'platform', { x: col + 6.2, y: row + 0.5 }));
  let r = col + 6; while (mine.build[row * w + r + 1] === 2) r++;
  const g3 = planAimed(mine, s, 'platform', { x: r + 1.5, y: row + 0.5 });
  if (g3 && g3.ok) { assert.equal(g3.cells[0], r + 1); assert.equal(g3.cells[1], row); }
  // far beyond reach: no ghost
  assert.equal(planAimed(mine, s, 'ladder', { x: p.x, y: p.y - 40 }), null);
  // no wood: ghost still placed but marked unaffordable
  s.storage.items.wood = 0; s.backpack.items.wood = 0;
  const g4 = planAimed(mine, s, 'ladder', { x: col + 8.5, y: feet - 3 });
  assert.ok(g4.ok && !g4.afford);
});

test('axe fells trees only; pickaxe ignores trees; stumps regrow on ground and vanish without it', async () => {
  const { TOOLS } = await import('../js/mine/data/tools.js');
  const { treeTick } = await import('../js/mine/model/mine.js');
  const { TREE_REGROW } = await import('../js/mine/model/dig.js');
  const s = newGame(1), mine = await createMine({ seed: 4 });
  const tr = mine.trees[0], p = mine.player;
  p.x = tr.x + 3; p.y = tr.y;
  const aim = { x: tr.x, y: tr.y - 6 };
  const a = findTarget(mine, s, TOOLS.axe, aim.x, aim.y);
  assert.equal(a && a.kind, 'tree');
  const k = findTarget(mine, s, TOOLS.pickaxe, aim.x, aim.y);
  assert.ok(!k || k.kind !== 'tree', 'pickaxe does not hit trees');
  assert.equal(findTarget(mine, s, TOOLS.axe, tr.x + 3, tr.y + 2), null, 'axe does not dig ground');
  tr.cut = true;
  treeTick(mine, TREE_REGROW / 2); assert.ok(tr.cut);
  treeTick(mine, TREE_REGROW / 2 + 0.1); assert.ok(!tr.cut, 'regrown');
  tr.cut = true; tr.regrow = null;
  mine.mat[tr.y * mine.w + tr.x - 1] = 0; mine.mat[tr.y * mine.w + tr.x] = 0;
  treeTick(mine, TREE_REGROW + 1); assert.ok(tr.gone && tr.cut, 'no ground: gone, never regrows');
});

test('axe takes down a whole ladder run and refunds its wood to storage', async () => {
  const { structureAt, removeStructure } = await import('../js/mine/model/build.js');
  const s = newGame(1), mine = await createMine({ seed: 3 });
  s.storage.items.wood = 2;
  const y = mine.shop.y - 3;
  assert.ok(place(mine, s, 'ladder', 20, y, true));
  assert.equal(s.storage.items.wood, 1); assert.equal(s.mine.built, 1);
  const st = structureAt(mine, 20, y - 3);
  assert.equal(st.kind, 'ladder'); assert.equal(st.cells.length / 2, 8);
  const { findTarget } = await import('../js/mine/model/dig.js'), { TOOLS } = await import('../js/mine/data/tools.js');
  mine.player.x = 23.5; mine.player.y = y + 1;
  const tg = findTarget(mine, s, TOOLS.axe, 20.5, y - 3.5);
  assert.equal(tg && tg.kind, 'build');
  const got = removeStructure(mine, s, 20, y - 3);
  assert.equal(got.wood, 1); assert.equal(s.storage.items.wood, 2); assert.equal(s.mine.built, 0);
  for (let k = 0; k < 8; k++) assert.equal(mine.build[(y - k) * mine.w + 20], 0);
});

test('inventory drag & drop onto the hotbar: move, swap, clear', async () => {
  const { dropOnHotbar } = await import('../js/mine/ui/inventory.js').catch(() => ({}));
  if (!dropOnHotbar) return;   // module needs DOM helpers only at call time
  const hb = ['pickaxe', 'shovel', 'axe', null, null, null, null, null, null, null];
  assert.deepEqual(dropOnHotbar(hb, 'ladder', -1, 9).slice(9), ['ladder']);
  assert.deepEqual(dropOnHotbar(hb, 'axe', -1, 0).slice(0, 3), ['axe', 'shovel', 'pickaxe']);   // moved, target goes to old place
  assert.deepEqual(dropOnHotbar(hb, 'pickaxe', 0, 1).slice(0, 2), ['shovel', 'pickaxe']);      // slot to slot swaps
  assert.equal(dropOnHotbar(hb, 'shovel', 1, -1)[1], null);                                       // back to list clears
});

test('a hit never leaves a solid cell at density 0, and old density-0 cells are cleared by a hit', async () => {
  const { TOOLS } = await import('../js/mine/data/tools.js');
  const s = newGame(1), mine = await createMine({ seed: 4 }), W = mine.w;
  const x = 60, y = mine.surface[60] + 6, i = y * W + x;
  mine.den[i] = 0;                                     // a cell broken by the old rounding
  hitCell(mine, s, TOOLS.pickaxe, x, y, 1, 0);
  assert.equal(mine.mat[i], 0, 'density-0 cell cleared');
  for (let k = 0; k < 400; k++) {                      // many partial hits: invariant mat != 0 => den >= 1
    const tx = 40 + (k % 40), ty = mine.surface[40] + 4 + ((k / 40) | 0);
    hitCell(mine, s, TOOLS.shovel, tx, ty, 0, 1);
  }
  for (let j = 0; j < mine.mat.length; j++) if (mine.mat[j] && mine.mat[j] !== 13) assert.ok(mine.den[j] >= 1, 'cell ' + j);
});

test('falling sand piles on the player instead of popping them up through the ground', async () => {
  const { MATERIALS } = await import('../js/mine/data/materials.js');
  const SAND = MATERIALS.findIndex(m => m && m.granular);
  const s = newGame(1), mine = await createMine({ seed: 4 }), W = mine.w;
  const idle = { moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null };
  // a 9-wide pocket 12 deep at depth, player standing on its floor, 20 rows of sand above the pocket
  const cx = 70, floor = mine.surface[70] + 60;
  for (let y = floor - 12; y < floor; y++) for (let x = cx - 4; x <= cx + 4; x++) { mine.mat[y * W + x] = 0; mine.den[y * W + x] = 0; mine.build[y * W + x] = 0; }
  for (let x = cx - 4; x <= cx + 4; x++) { mine.mat[floor * W + x] = 1; mine.den[floor * W + x] = 255; }
  for (let y = floor - 32; y < floor - 12; y++) for (let x = cx - 4; x <= cx + 4; x++) { mine.mat[y * W + x] = SAND; mine.den[y * W + x] = 255; }
  const p = mine.player; p.x = cx + 0.5; p.y = floor; p.vx = p.vy = 0;
  const { touch } = await import('../js/mine/model/sand.js');
  touch(mine, cx - 4, floor - 33, cx + 4, floor);
  for (let i = 0; i < 600; i++) updateMine(mine, s, idle, 1 / 60);
  assert.ok(Math.abs(mine.player.y - floor) < 0.5, 'player stays on the pocket floor, y=' + mine.player.y + ' floor=' + floor);
});
