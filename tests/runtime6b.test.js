// Phase 4.5 chunk 6b: Legendary and Mythic runtime effects (Kimallus, Kevyt, Viileä suoni, Malmisade, Kaiku, Alkemia, Lähde). No save change (SAVE 19).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { initChunks } from '../js/mine/model/sand.js';
import { createFog, isSeen, revealCircle, seenCount } from '../js/mine/model/fog.js';
import { createMine, deepen, getDelta, applyDelta, updateMine } from '../js/mine/model/mine.js';
import { heightFor } from '../js/mine/model/gen.js';
import { generate6 } from '../js/mine/model/gen6.js';
import { linesOf } from '../js/mine/model/runtime6.js';
import { glintCells } from '../js/mine/model/glint.js';
import { explode } from '../js/mine/model/blast.js';
import { sandStep, touch } from '../js/mine/model/sand.js';
import { hash32 } from '../js/shared/rng.js';
import { exposureTick, climateHere } from '../js/mine/model/climate.js';
import { hitCell, malmisadeChance } from '../js/mine/model/dig.js';
import { tryScan, scan, scanVeins, SCAN } from '../js/mine/model/scanner.js';
import { weight, stackWeight, setClock } from '../js/mine/model/backpack.js';
import { attachMine, growVein, veinCells, lahdeCentre } from '../js/mine/model/lahde.js';
import { affixValues, RULES } from '../js/map/data/quality.js';
import { runtimeOf } from '../js/map/model/quality.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { bus } from '../js/shared/bus.js';

const mi = (id) => MAT_INDEX[id];
const climateHereFor = (m, st, cool) => { m.climCool = cool; return climateHere(m, st); };
const W = 300, H = 300;
/** A synthetic v6 home mine of one material (surface row 20), with a fog (rows below 28 are dark). */
function slab(id = 'granite', { px = 150, py = 100, fog = true, den = 255, h = H } = {}) {
  const mat = new Uint8Array(W * h).fill(mi(id)), d = new Uint8Array(W * h).fill(den);
  const mine = { w: W, h, seed: 4711, genVersion: 6, kind: 'home', mat, den: d, build: new Uint8Array(W * h), prot: new Uint8Array(W * h), surface: new Int32Array(W).fill(20), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: px, y: py, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine); if (fog) createFog(mine);
  return mine;
}
const blob = (m, id, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m.mat[y * m.w + x] = mi(id); };
/** A game state whose current mine pins the given affixes on the given minerals: { amber: ['kimallus'] }. */
function game(pins = {}) {
  const s = newGame(1); s.mine.genVersion = 6; s.mine.deposits = {};
  for (const id of Object.keys(pins)) s.mine.deposits[mi(id)] = { k: '1,0', tier: pins[id].includes('malmisade') || pins[id].some((a) => ['kaiku', 'alkemia', 'lahde'].includes(a)) ? 6 : 5, affixes: pins[id] };
  s.player.gadgets.scanner = true;
  return s;
}

test('save version unchanged and the new lines read from the pinned deposits', () => {
  assert.equal(SAVE_VERSION, 21);
  const s = game({ amber: ['runsas', 'kimallus'], gold: ['kevyt'], silver: ['viilea'], fossil: ['malmisade'] });
  const L = linesOf(s);
  assert.deepEqual([L.glint, L.light, L.cool, L.malmisade], [[mi('amber')], [mi('gold')], [mi('silver')], mi('fossil')]);
  assert.equal(linesOf(newGame(1)).any, false); assert.equal(linesOf(game({ amber: ['runsas'] })).any, false);
  const old = game({ fossil: ['malmisade'] }); old.mine.genVersion = 5; assert.equal(linesOf(old).any, false, 'older mines never have them');
  assert.equal(linesOf(game({ amber: ['alkemia'] })).alkemia, mi('amber'));
});

test('Kevyt: the pinned mineral weighs 35 % less in the backpack, others and mines without the line are unchanged', () => {
  const s = game({ gold: ['kevyt'] }), plain = game({});
  for (const st of [s, plain]) { st.backpack.items[mi('gold')] = 10; st.backpack.items[mi('iron')] = 10; }
  const gw = MATERIALS[mi('gold')].weight, iw = MATERIALS[mi('iron')].weight;
  assert.ok(Math.abs(weight(plain) - (10 * gw + 10 * iw)) < 1e-9);
  assert.ok(Math.abs(weight(s) - (10 * gw * 0.65 + 10 * iw)) < 1e-9);
  assert.ok(Math.abs(stackWeight(s, mi('gold'), 4) - 4 * gw * 0.65) < 1e-9); assert.ok(Math.abs(stackWeight(s, mi('iron'), 4) - 4 * iw) < 1e-9);
  s.player.relics.push('lightPack'); assert.ok(Math.abs(weight(s) - (10 * gw * 0.65 + 10 * iw) * 0.9) < 1e-9, 'stacks with the relic');
});

test('Kimallus: only the pinned mineral glints, only within 8 m (32 cells), and the fog stays', () => {
  const m = slab('granite', { px: 150, py: 100 });
  const amber = mi('amber'), gold = mi('gold');
  m.mat[100 * W + 150 + 31] = amber; m.mat[100 * W + 150 + 33] = amber; m.mat[(100 - 5 + 32) * W + 150] = amber;   // 31 cells right: in; 33: out; straight down 32: edge
  m.mat[100 * W + 150 - 5] = gold;
  const list = glintCells(m, [amber], 150, 95);
  const cells = []; for (let k = 0; k < list.length; k += 3) cells.push(list[k] + ',' + list[k + 1] + ',' + list[k + 2]);
  assert.ok(cells.includes((150 + 31) + ',100,' + amber), 'at 31 cells');
  assert.ok(!cells.includes((150 + 33) + ',100,' + amber), 'at 33 cells: out');
  assert.ok(cells.every((c) => Number(c.split(',')[2]) === amber), 'never another mineral');
  assert.deepEqual(glintCells(m, [], 150, 95), []);
  // a whole-mine check: nothing farther than 32 cells
  const big = slab('granite'); for (let i = 0; i < 400; i++) big.mat[(40 + (i * 7) % 200) * W + 5 + (i * 13) % 290] = amber;
  const l2 = glintCells(big, [amber], 150, 95); for (let k = 0; k < l2.length; k += 3) assert.ok(Math.hypot(l2[k] + 0.5 - 150, l2[k + 1] + 0.5 - 95) <= 32 + 1e-9);
  // wired through updateMine: refreshes mine.glint, never sets a fog bit, none without the line
  for (let y = 90; y <= 104; y++) for (let x = 140; x <= 160; x++) m.mat[y * W + x] = 0;   // a cave: the body stays where it is
  const st = game({ amber: ['kimallus'] }), seen0 = seenCount(m);
  updateMine(m, st, {}, 1 / 60);
  assert.ok(m.glint && m.glint.length >= 3 && m.glint.every((v, k) => k % 3 !== 2 || v === amber));
  assert.ok(!isSeen(m, 150 + 31, 100), 'glinting does not reveal the cell');
  const m2 = slab(); updateMine(m2, game({}), {}, 1 / 60); assert.ok(!m2.glint, 'no line, no glint');
});

test('Viileä suoni: effective level exactly 1 lower within 3 cells of an exposed cell of the mineral, none farther or buried', () => {
  const lvl = (st, build) => {
    const m = slab('granite', { px: 150, py: 20 + 4 * 150, h: 700 });          // 150 m down: hot level 2 (home rock)
    const cx = Math.floor(m.player.x), cy = Math.floor(m.player.y - 4);
    for (let y = cy - 8; y <= cy + 8; y++) for (let x = cx - 8; x <= cx + 8; x++) m.mat[y * W + x] = 0;   // a cave around the body
    build(m, cx, cy);
    exposureTick(m, st, 1 / 60); return m.player.effHot;
  };
  const st = game({ silver: ['viilea'] }), plain = game({});
  const ore = (dx, dy) => (m, cx, cy) => { m.mat[(cy + dy) * W + cx + dx] = mi('silver'); };
  const base = lvl(plain, () => {});
  assert.ok(base >= 2);
  assert.equal(lvl(st, () => {}), base, 'no silver near: no change');
  assert.equal(lvl(st, ore(3, 0)), base - 1, 'exposed cell at 3 cells');
  assert.equal(lvl(st, ore(0, -3)), base - 1);
  assert.equal(lvl(st, ore(4, 0)), base, 'at 4 cells: no change');
  assert.equal(lvl(st, ore(3, 3)), base, 'diagonal at 4.2 cells: no change');
  assert.equal(lvl(plain, ore(3, 0)), base, 'a mine without the line: no change');
  assert.equal(lvl(st, (m, cx, cy) => { for (let y = cy + 2; y <= cy + 3; y++) for (let x = cx + 1; x <= cx + 4; x++) m.mat[y * W + x] = mi('granite'); m.mat[(cy + 3) * W + cx + 2] = mi('silver'); }), base, 'a buried cell (rock on every side) is not exposed');
  // two cool veins do not stack: exactly 1
  assert.equal(lvl(st, (m, cx, cy) => { ore(2, 0)(m, cx, cy); ore(-2, 0)(m, cx, cy); }), base - 1);
  // cold works too
  const cold = slab('granite', { px: 150, py: 100 }); cold.zoneInfoAt = (x, y) => ({ kind: 'fells', rel: 260 });
  for (let y = 90; y <= 104; y++) for (let x = 140; x <= 160; x++) cold.mat[y * W + x] = 0;
  exposureTick(cold, plain, 1 / 60); const c0 = cold.player.effCold; assert.ok(c0 >= 2);
  cold.mat[96 * W + 153] = mi('silver'); cold.climN = 99; exposureTick(cold, st, 1 / 60); assert.equal(cold.player.effCold, c0 - 1);
  // the sample is the 10-tick one: a vein appearing between samples shows at the next sample
  const lazy = slab('granite', { px: 150, py: 20 + 4 * 150, h: 700 }); const cx = 150, cy = Math.floor(lazy.player.y - 4);
  for (let y = cy - 8; y <= cy + 8; y++) for (let x = cx - 8; x <= cx + 8; x++) lazy.mat[y * W + x] = 0;
  exposureTick(lazy, st, 1 / 60); const e0 = lazy.player.effHot; lazy.mat[cy * W + cx + 2] = mi('silver');
  exposureTick(lazy, st, 1 / 60); assert.equal(lazy.player.effHot, e0, 'held between samples');
  for (let i = 0; i < 10; i++) exposureTick(lazy, st, 1 / 60); assert.equal(lazy.player.effHot, e0 - 1);
});

// ---- Malmisade and Alkemia: digging soil cell by cell
const PICK = TOOLS.pickaxe;
/** Dig every cell of the box (0.. count) with the pickaxe: returns what the backpack saw (it is emptied after each hit so it never fills). */
function digBox(m, st, x0, y0, x1, y1, ids) {
  const got = {}; for (const id of ids) got[id] = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    for (let n = 0; n < 30 && m.mat[y * m.w + x]; n++) { hitCell(m, st, PICK, x, y, 1, 0); for (const id of ids) got[id] += st.backpack.items[id] || 0; st.backpack.items = {}; }
  }
  return got;
}
test('Malmisade: +RULES.malmisadeMoney $ per dug rock cell (10 000 cells, +-10 %), never on air, built or protected cells', () => {
  const st = game({ amber: ['malmisade'] }), amber = mi('amber'), price = MATERIALS[amber].price;
  assert.ok(Math.abs(malmisadeChance(amber) - Math.min(0.02, RULES.malmisadeMoney / price)) < 1e-12 && malmisadeChance(mi('diamond')) < 0.001 && Math.abs(malmisadeChance(mi('fossil')) * MATERIALS[mi('fossil')].price - RULES.malmisadeMoney) < 1e-9);
  const m = slab('soil', { den: 255 });
  const got = digBox(m, st, 100, 40, 199, 139, [amber]);
  let air = 0; for (let y = 40; y <= 139; y++) for (let x = 100; x <= 199; x++) if (!m.mat[y * W + x]) air++;
  assert.equal(air, 10000);
  const perCell = got[amber] * price / 10000;
  assert.ok(perCell > RULES.malmisadeMoney * 0.9 && perCell < RULES.malmisadeMoney * 1.1, 'money per dug cell ' + perCell);
  // the roll is a function of (seed, cell): digging an identical mine again gives the identical count (a re-dig cannot farm it)
  const again = digBox(slab('soil'), game({ amber: ['malmisade'] }), 100, 40, 199, 139, [amber]); assert.equal(again[amber], got[amber]);
  // built cells (placed structures) and protected cells never drop; a mine without the line never drops
  const b = slab('soil'); b.build.fill(1);
  assert.equal(digBox(b, st, 100, 40, 199, 139, [amber])[amber], 0, 'built');
  const p = slab('soil'); p.prot.fill(1); hitCell(p, st, PICK, 150, 60, 1, 0); assert.ok(p.mat[60 * W + 150], 'protected cells are not dug at all'); assert.equal(st.backpack.items[amber] || 0, 0);
  const ore = slab('soil'); blob(ore, 'iron', 90, 30, 209, 149);
  assert.equal(digBox(ore, st, 100, 40, 199, 139, [amber])[amber], 0, 'only rock cells (stone / soil) roll, not ore');
  assert.equal(digBox(slab('soil'), game({}), 100, 40, 199, 139, [amber])[amber], 0, 'no line: nothing');
  // air: hitting an empty cell never adds anything
  const e = slab('soil'); e.mat.fill(0); st.backpack.items = {}; hitCell(e, st, PICK, 150, 60, 1, 0); assert.deepEqual(st.backpack.items, {});
});

test('Alkemia: a halo cell drops 0.25 units once; the halo is generated, kept by deepen and not saved', async () => {
  const amber = mi('amber'), st = game({ amber: ['alkemia'] });
  const m = slab('soil'); m.halo = new Uint8Array(W * H); for (let x = 100; x < 140; x++) m.halo[60 * W + x] = amber;
  const got = digBox(m, st, 100, 60, 139, 60, [amber]);
  assert.ok(Math.abs(got[amber] - 40 * 0.25) < 1e-9, 'got ' + got[amber]);
  assert.equal(m.halo[60 * W + 100], 0, 'spent');
  // a halo of another mineral than the pinned one is ignored; no line, no drop
  const m2 = slab('soil'); m2.halo = new Uint8Array(W * H).fill(mi('gold'));
  assert.equal(digBox(m2, st, 100, 60, 109, 60, [amber, mi('gold')])[amber], 0);
  const m3 = slab('soil'); m3.halo = new Uint8Array(W * H).fill(amber); assert.equal(digBox(m3, game({}), 100, 60, 109, 60, [amber])[amber], 0);
  // generated: a real v6 mine carries the halo, and deepen keeps it identical to a whole generation
  const dep = { [mi('silver')]: { tier: 6, affixes: ['runsas', 'puhdas', 'jattisuonet', 'alkemia'] } };
  const args = { seed: 99, w: 320, boosts: {}, genVersion: 6, biome: 'home', zones: [], deposits: dep };
  const small = await createMine({ ...args, h: heightFor(60) });
  assert.ok(small.halo instanceof Uint8Array && small.halo.length === small.w * small.h);
  const n0 = small.halo.reduce((a, v) => a + (v ? 1 : 0), 0); assert.ok(n0 > 0, 'halo cells exist: ' + n0);
  assert.equal(deepen(small, heightFor(120)), true);
  const whole = generate6({ seed: 99, w: 320, h: heightFor(120), boosts: {}, zones: [], deposits: dep });
  assert.equal(small.halo.length, whole.halo.length);
  assert.deepEqual(Array.from(small.halo), Array.from(whole.halo), 'deepened halo = whole halo');
  assert.deepEqual(Array.from(small.mat), Array.from(whole.mat));
  assert.ok(small.halo.reduce((a, v) => a + (v ? 1 : 0), 0) >= n0, 'it survives deepen');
  const plain = await createMine({ ...args, deposits: {}, h: heightFor(60) }); assert.equal(plain.halo, null, 'a mine without the line has no halo');
});

test('Kaiku: markers for every vein of the mineral within 30 m, markers only (no fog bit); nothing extra without the line', () => {
  const amber = mi('amber'), st = game({ amber: ['kaiku'] });
  const m = slab('granite', { px: 150, py: 100 });
  blob(m, 'amber', 200, 95, 202, 97);    // 50 cells east: beyond the 12 m scan range (48), inside 30 m (120)
  blob(m, 'amber', 150, 200, 151, 201);  // 100 cells down
  blob(m, 'amber', 150, 260, 151, 261);  // 160 cells down: beyond 30 m
  blob(m, 'gold', 120, 100, 123, 103);   // another mineral inside the normal range
  const plain = slab('granite', { px: 150, py: 100 }); plain.mat.set(m.mat);
  const r0 = tryScan(plain, game({}));
  assert.ok(r0.ok); assert.ok(!r0.markers.some((k) => k.mat === amber), 'normal scan range is 12 m');
  const seenBefore = Array.from(plain.fog.m);
  const r = tryScan(m, st);
  assert.ok(r.ok); const echoes = r.markers.filter((k) => k.kaiku);
  assert.equal(echoes.length, 2, 'two veins within 30 m');
  assert.ok(echoes.every((k) => k.mat === amber && Math.hypot(k.x - 150, k.y - 95) <= 120.5));
  assert.ok(!r.markers.some((k) => k.mat === amber && Math.hypot(k.x - 150, k.y - 260) < 5), 'the vein at 40 m is not marked');
  assert.ok(r.markers.some((k) => k.mat === mi('gold')), 'normal markers stay');
  // no fog bit comes from an echo: the scan reveals exactly what the same ping reveals without the line
  const a = slab('granite', { px: 150, py: 100 }); a.mat.set(m.mat); const b = slab('granite', { px: 150, py: 100 }); b.mat.set(m.mat);
  tryScan(a, st); tryScan(b, game({}));
  assert.deepEqual(Array.from(a.fog.m), Array.from(b.fog.m), 'identical fog with and without Kaiku');
  assert.ok(!isSeen(a, 201, 96) && !isSeen(a, 150, 200), 'the echoed veins stay in the dark');
  assert.ok(scanVeins(m, 150, 95, amber, 120).length === 2);
  assert.ok(seenBefore.length > 0);
});

// ---- Lähde
const lahdeGame = (id = 'iron') => { const s = game({ [id]: ['lahde'] }); s.mine.seed = 4711; return s; };
function darkMine(st) {   // a mine whose lit part is a disc around the player
  const m = slab('granite', { px: 150, py: 100 }); revealCircle(m, 150, 95, 14);
  st.player.beacons = { owned: 0, placed: [] }; attachMine(m); return m;
}
test('Lähde: a sale grows a vein in unseen rock within 30 m (<= 60 cells, <= 600 $), 5 min cooldown, only for its mineral', () => {
  let now = 1e9; setClock(() => now);
  const st = lahdeGame('iron'), m = darkMine(st), iron = mi('iron');
  assert.equal(veinCells(iron), 60); assert.equal(veinCells(mi('gold')), Math.floor(600 / (55 * 0.4))); assert.equal(veinCells(mi('diamond')), 1);
  const before = Uint8Array.from(m.mat), fog0 = Array.from(m.fog.m);
  st.backpack.items[mi('gold')] = 2; E.sellAll(st, 'backpack'); assert.ok(!st.mine.lahde, 'selling another mineral grows nothing');
  st.backpack.items[iron] = 3; st.storage.items[iron] = 3; E.sell(st, 'storage', iron); assert.ok(!st.mine.lahde, 'storage sales do not count');
  E.sellAll(st, 'backpack');
  assert.deepEqual(st.mine.lahde, { n: 1, t: now });
  const added = []; for (let i = 0; i < m.mat.length; i++) if (m.mat[i] !== before[i]) added.push(i);
  assert.ok(added.length >= 8 && added.length <= 60, 'cells ' + added.length);
  const R = 120; const c = lahdeCentre(m, st);
  for (const i of added) { const x = i % W, y = (i / W) | 0; assert.equal(m.mat[i], iron); assert.equal(isSeen(m, x, y), false, 'unseen rock only'); assert.equal(before[i], mi('granite')); assert.ok(Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) <= R + 1e-9); assert.equal(m.den[i], 255); }
  assert.ok(added.length * MATERIALS[iron].price * MATERIALS[iron].yield <= 600 + 1e-9);
  assert.deepEqual(Array.from(m.fog.m), fog0, 'the fog is untouched');
  assert.ok(m.changed.some(Boolean), 'recorded as a change (delta)');
  // cooldown: a sale 4 min 59 s later grows nothing, at 5 min it does
  now += 299000; st.backpack.items[iron] = 3; const snap = Uint8Array.from(m.mat); E.sellAll(st, 'backpack');
  assert.deepEqual(Array.from(m.mat), Array.from(snap)); assert.equal(st.mine.lahde.n, 1);
  now += 1500; st.backpack.items[iron] = 3; E.sellAll(st, 'backpack'); assert.equal(st.mine.lahde.n, 2); assert.notDeepEqual(Array.from(m.mat), Array.from(snap));
  // value cap with a pricier mineral: gold stops at the 600 $ cap, not at 60 cells
  const g = lahdeGame('gold'), mg = darkMine(g); now += 1e6; g.backpack.items[mi('gold')] = 1; E.sell(g, 'backpack', mi('gold'));
  let ng = 0; for (let i = 0; i < mg.mat.length; i++) if (mg.mat[i] === mi('gold')) ng++;
  assert.ok(ng > 0 && ng <= 27, 'gold cells ' + ng);
  // no unseen rock near: nothing grows and the cooldown is not spent
  const bright = lahdeGame('iron'), mb = slab('granite', { px: 150, py: 100 }); revealCircle(mb, 150, 95, 200); bright.player.beacons = { owned: 0, placed: [] }; attachMine(mb);
  bright.backpack.items[iron] = 1; E.sellAll(bright, 'backpack'); assert.ok(!bright.mine.lahde);
  // no line: no growth
  const nl = game({}), mn = darkMine(nl), s2 = Uint8Array.from(mn.mat); nl.backpack.items[iron] = 1; E.sellAll(nl, 'backpack'); assert.deepEqual(Array.from(mn.mat), Array.from(s2));
  setClock(() => Date.now()); attachMine(null);
});
test('Lähde: grows near the deepest beacon when there is one', () => {
  let now = 2e9; setClock(() => now);
  const st = lahdeGame('iron'), m = darkMine(st);
  st.player.beacons = { owned: 2, placed: [{ x: 40, y: 60 }, { x: 250, y: 220 }] };
  const before = Uint8Array.from(m.mat); st.backpack.items[mi('iron')] = 1; E.sellAll(st, 'backpack');
  let n = 0; for (let i = 0; i < m.mat.length; i++) if (m.mat[i] !== before[i]) { n++; const x = i % W, y = (i / W) | 0; assert.ok(Math.hypot(x + 0.5 - 250, y + 0.5 - 220) <= 120 + 1e-9, 'near the deepest beacon'); }
  assert.ok(n > 0); setClock(() => Date.now()); attachMine(null);
});
test('Lähde: identical after save and load, and the next vein continues the same way', () => {
  let now = 3e9; setClock(() => now);
  const st = lahdeGame('iron'), A = darkMine(st), iron = mi('iron');
  st.backpack.items[iron] = 1; E.sellAll(st, 'backpack');
  const delta = JSON.parse(JSON.stringify(getDelta(A))), saved = JSON.parse(JSON.stringify(st));
  const st2 = migrate(saved); assert.deepEqual(st2.mine.lahde, st.mine.lahde, 'the counter and clock survive migrate');
  const B = slab('granite', { px: 150, py: 100 }); applyDelta(B, delta);
  assert.deepEqual(Array.from(B.mat), Array.from(A.mat), 'terrain after load = terrain before');
  // the second vein, after a load, equals the second vein without one
  now += 400000;
  st.backpack.items[iron] = 1; E.sellAll(st, 'backpack');
  attachMine(B); st2.backpack.items[iron] = 1; st2.mine.seed = st.mine.seed; E.sellAll(st2, 'backpack');
  assert.equal(st2.mine.lahde.n, 2); assert.deepEqual(Array.from(B.mat), Array.from(A.mat), 'the next vein is the same');
  // the pure growth is a function of (seed, n)
  const C = slab('granite', { px: 150, py: 100 }); revealCircle(C, 150, 95, 14);
  const v1 = growVein(C, st, iron, 5); const D = slab('granite', { px: 150, py: 100 }); revealCircle(D, 150, 95, 14); const v2 = growVein(D, st, iron, 5);
  assert.deepEqual(v1.cells, v2.cells); assert.notDeepEqual(growVein(slab('granite'), st, iron, 6) && 1, null);
  setClock(() => Date.now()); attachMine(null);
});

test('a mine without these lines behaves exactly as before: same dig yield, same scan, same weight, no halo, no glint', () => {
  const st = game({ amber: ['runsas', 'puhdas'] }), plain = newGame(1);
  const a = slab('soil'), b = slab('soil');
  const ga = digBox(a, st, 100, 40, 119, 59, [mi('soil'), mi('amber')]), gb = digBox(b, plain, 100, 40, 119, 59, [mi('soil'), mi('amber')]);
  assert.deepEqual(ga, gb); assert.deepEqual(Array.from(a.mat), Array.from(b.mat)); assert.deepEqual(Array.from(a.den), Array.from(b.den));
  const s1 = slab('granite'), s2 = slab('granite'); blob(s1, 'gold', 120, 100, 123, 103); blob(s2, 'gold', 120, 100, 123, 103);
  assert.deepEqual(tryScan(s1, st).markers, tryScan(s2, game({})).markers);
  assert.deepEqual(Array.from(s1.fog.m), Array.from(s2.fog.m));
  st.backpack.items[mi('gold')] = 7; plain.backpack.items[mi('gold')] = 7; assert.equal(weight(st), weight(plain));
  updateMine(s1, st, {}, 1 / 60); assert.ok(!s1.glint);
  assert.deepEqual(linesOf(st), linesOf(plain));
});

test('runtimeOf (map side) still lists the same lines the runtime reads', () => {
  const plan = { [mi('amber')]: { tier: 6, affixes: ['kimallus', 'alkemia'] }, [mi('gold')]: { tier: 5, affixes: ['kevyt'] } };
  const rt = runtimeOf(plan), s = newGame(1); s.mine.genVersion = 6; s.mine.deposits = plan;
  const L = linesOf(s); assert.deepEqual(L.glint, rt.glint); assert.deepEqual(L.light, rt.light); assert.equal(L.malmisade, rt.malmisade || 0);
  assert.ok(affixValues(6, ['alkemia']).rule === 'alkemia');
});

// ---- review fixes (6b follow-up)
test('Malmisade: a sand column refilling a winning cell pays at most once (granular cells never roll)', () => {
  const st = game({ gold: ['malmisade'] }), gold = mi('gold'), p = malmisadeChance(gold);
  const m = slab('granite', { fog: false });
  let wx = -1; for (let x = 100; x < 200; x++) if (hash32(4711, x * 7 + 0x3a1c, 150) / 4294967296 < p) { wx = x; break; }
  assert.ok(wx > 0);
  for (let y = 90; y <= 150; y++) m.mat[y * W + wx] = mi('sand');
  let units = 0;
  for (let k = 0; k < 30; k++) {
    for (let n = 0; n < 30 && m.mat[150 * W + wx]; n++) hitCell(m, st, PICK, wx, 150, 1, 0);
    units += st.backpack.items[gold] || 0; st.backpack.items = {};
    touch(m, wx, 80, wx, 151); for (let t = 0; t < 10; t++) sandStep(m);
  }
  assert.equal(units, 0, 'sand never pays');
  const r = slab('granite', { fog: false }); r.mat[150 * W + wx] = mi('granite');
  for (let n = 0; n < 30 && r.mat[150 * W + wx]; n++) hitCell(r, st, PICK, wx, 150, 1, 0);
  assert.equal(st.backpack.items[gold] || 0, 1, 'a rock winner pays once');
});

test('Alkemia: halo is not generated on granular cells', () => {
  const g = generate6({ seed: 4711, w: W, h: 400, deposits: { [mi('iron')]: { k: '1,0', tier: 6, affixes: ['alkemia'] } } });
  assert.ok(g.halo, 'halo generated'); let n = 0;
  for (let i = 0; i < g.mat.length; i++) if (g.halo[i]) { n++; assert.ok(!MATERIALS[g.mat[i]].granular); }
  assert.ok(n > 0, 'some halo cells');
});

test('Blast: cleared rock cells roll Malmisade with the same per-cell hash (no double pay with digging)', () => {
  const gold = mi('gold'), p = malmisadeChance(gold);
  // find a winning cell and blast around it: exactly that cell pays
  let wx = -1, wy = 100; for (let x = 100; x < 200 && wx < 0; x++) if (hash32(4711, x * 7 + 0x3a1c, wy) / 4294967296 < p) wx = x;
  assert.ok(wx > 0);
  const m2 = slab('soil', { fog: false, py: 60 }), st2 = game({ gold: ['malmisade'] });
  explode(m2, st2, { x: wx, y: wy, fuse: 0, n: 1 });
  assert.ok((st2.backpack.items[gold] || 0) >= 1, 'a winning cell in the crater pays');
  const m3 = slab('sand', { fog: false, py: 60 }), st3 = game({ gold: ['malmisade'] }); explode(m3, st3, { x: wx, y: wy, fuse: 0, n: 1 });
  assert.equal(st3.backpack.items[gold] || 0, 0, 'sand cells never pay');
});

test('Lähde: never overwrites ancient / ember / bog oak / sand, bails without spending the cooldown on another mine, cap counts the yield boost', () => {
  let now = 1e9; setClock(() => now);
  for (const id of ['ancient', 'ember', 'bogoak', 'kimberlite', 'sand']) {
    const st = lahdeGame('iron'), m = slab(id, { px: 150, py: 100 }); revealCircle(m, 150, 95, 14); st.player.beacons = { owned: 0, placed: [] };
    assert.equal(growVein(m, st, mi('iron'), 0), null, id);
  }
  const st = lahdeGame('iron'), m = darkMine(st); m.seed = 999;   // the live mine is not the one the state describes
  st.backpack.items[mi('iron')] = 3; E.sellAll(st, 'backpack'); assert.ok(!st.mine.lahde, 'no cooldown spent');
  m.seed = 4711; st.backpack.items[mi('iron')] = 3; E.sellAll(st, 'backpack'); assert.equal(st.mine.lahde.n, 1);
  assert.equal(veinCells(mi('gold'), { [mi('gold')]: { yield: 1 } }), Math.floor(600 / (55 * 0.4 * 2)));
  setClock(() => Date.now()); attachMine(null);
});

test('Viileä suoni: the warning uses the raw gear tier, not the vein bonus', () => {
  const m = slab('granite'); const st = game({});
  m.surface.fill(20); m.player.y = 20 * 1; m.climCool = 1;
  const a = climateHereFor(m, st, 0), b = climateHereFor(m, st, 1);
  assert.equal(a.warn, b.warn);
});
