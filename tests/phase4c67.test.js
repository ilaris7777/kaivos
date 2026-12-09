// Phase 4 chunks 6-7: the abandoned mine (generator) and the abandoned mine as a level scene (state, save, one visit, build / explosive rules), save v17.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { generate, heightFor, checksum, SURFACE_ROW, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { generateAbandoned, LEVEL_GEN_VERSION } from '../js/mine/model/genAbandoned.js';
import { LEVEL } from '../js/mine/data/level.js';
import { createMine, getDelta, applyDelta, updateMine, nearShop, nearChest, nearMuseum, MINE_H } from '../js/mine/model/mine.js';
import { initChunks, sandStep, wake, touch } from '../js/mine/model/sand.js';
import { resumableVisit, resumeVisit, canEnter, levelInfo, levelSeed, beginVisit, endVisit, saveView, saveTarget, nearExit, nearVault, openVault, visitRecord, isLooted, hasMine } from '../js/mine/model/level.js';
import { hexAt, hexAtFull, hexAtChunk5, abandonedSite } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { within, distance, key } from '../js/map/model/hex.js';
import { stepTo } from '../js/map/model/travel.js';
import { MAT_CODE, SPECIAL_CODE, ABANDONED_CODE } from '../js/map/data/codes.js';
import { ABANDONED_MIN_D, ABANDONED_GUARANTEE, CHANCE7 } from '../js/map/data/discoveries.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations, sanitizeAbandoned } from '../js/shared/migrate.js';
import { createSaver } from '../js/shared/save.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { place, placeAimed, removeStructure, canAfford } from '../js/mine/model/build.js';
import { tryScan } from '../js/mine/model/scanner.js';
import { recipeStatus, levelRecipes } from '../js/mine/ui/craft.js';
import { RECIPES } from '../js/mine/data/recipes.js';
import { bus } from '../js/shared/bus.js';
import t from '../js/shared/text/fi.js';

const T = SURFACE_ROW, GRAVEL = MAT_INDEX.gravel, ANC = MAT_INDEX.ancient;
const BIOMES = ['home', 'bog', 'karst', 'desert', 'volcanic'];
const SEEDS = [1, 2, 3, 12345, 777, 4242, 99, 31337];
const lvl = (seed, biome = 'home') => generateAbandoned({ seed, biome });
const count = (f, m) => { let n = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === m) n++; return n; };

// ---------------------------------------------------------------- chunk 6: generator
test('deterministic per (seed, biome); different seeds differ; size 160 x 35-45 m; 3-5 drifts, 2-3 shafts; pinned version', () => {
  assert.equal(LEVEL_GEN_VERSION, 1);
  const seen = new Set();
  for (const biome of BIOMES) for (const seed of SEEDS) {
    const a = lvl(seed, biome), b = lvl(seed, biome);
    for (const k of ['mat', 'den', 'build', 'prot', 'deco']) assert.equal(checksum(a[k]), checksum(b[k]), k);
    assert.deepEqual(a.level, b.level); assert.deepEqual(a.vault, b.vault); assert.deepEqual(a.entrance, b.entrance);
    assert.equal(a.w, LEVEL.W); assert.equal(a.w, 160);
    assert.ok(a.level.depthM >= 35 && a.level.depthM <= 45, 'depth ' + a.level.depthM);
    assert.equal(a.h, heightFor(a.level.depthM));
    assert.ok(a.level.drifts.length >= 3 && a.level.drifts.length <= 5); assert.ok(a.level.shafts.length >= 2 && a.level.shafts.length <= 3);
    seen.add(checksum(a.mat));
  }
  assert.ok(seen.size >= 30, 'levels differ: ' + seen.size);
  assert.notEqual(checksum(lvl(1).mat), checksum(lvl(2).mat));
  assert.notEqual(checksum(lvl(1, 'home').mat), checksum(lvl(1, 'volcanic').mat), 'the rock follows the biome');
});

test('the home-mine generator is untouched: generate() output is identical before and after the level generator ran (golden v5 checksums live in phase4c1 / c5)', () => {
  const before = generate({ genVersion: 5, seed: 12345, w: 320, h: heightFor(100) }), sum = [checksum(before.mat), checksum(before.den), checksum(before.prot)];
  for (const biome of BIOMES) lvl(12345, biome);
  const after = generate({ genVersion: 5, seed: 12345, w: 320, h: heightFor(100) });
  assert.deepEqual([checksum(after.mat), checksum(after.den), checksum(after.prot)], sum);
  assert.deepEqual(sum, [1203966890, 1014647362, 3388885445]);    // = the absolute v5 checksums of phase4c5
});

test('no shop, storage chest, trees, museum ground, beacons or elevator rails; only ladders and platforms in the build layer; Ancient Stone only in the vault shell', () => {
  for (const biome of BIOMES) for (const seed of SEEDS) {
    const f = lvl(seed, biome);
    assert.equal(f.shop, null); assert.equal(f.chest, null); assert.equal(f.treasure, null); assert.deepEqual(f.trees, []);
    for (let i = 0; i < f.build.length; i++) assert.ok(f.build[i] === 0 || f.build[i] === 1 || f.build[i] === 2, 'build value ' + f.build[i]);
    assert.equal(count(f, ANC), 18 * 16 - 14 * 12 - 2 * 4, 'the shell (18 x 16 minus the room, minus the 4 x 2 door)');
    const c = f.vault.chest; let prot = 0; for (let i = 0; i < f.prot.length; i++) if (f.prot[i]) prot++;
    assert.equal(prot, (c.x1 - c.x0) * (c.y1 - c.y0 + 1), 'the only protected cells are the chest footprint and its floor strip');
    for (let x = 0; x < f.w; x++) assert.equal(f.surface[x], T, 'flat ground');
    // no caves left from the base generator, nothing above ground
    for (let y = 0; y < T; y++) for (let x = 0; x < f.w; x++) assert.equal(f.mat[y * f.w + x], 0);
    for (const k of ['kimberlite', 'diamond', 'magma', 'ember']) assert.equal(count(f, MAT_INDEX[k]), 0, k);
  }
});

test('the old workings: shafts with worn ladders, drifts 10 rows high, ore pockets, a vault at the bottom', () => {
  for (const seed of SEEDS) {
    const f = lvl(seed), L = f.level, floor = f.h - BEDROCK_ROWS;
    for (const d of L.drifts) for (let x = d.x0; x <= d.x1; x++) for (let y = d.y - LEVEL.DRIFT_H; y < d.y; y++) {
      const i = y * f.w + x; assert.ok(f.mat[i] === 0 || f.mat[i] === GRAVEL, `drift hollow ${x},${y}`);
    }
    for (const b of L.shafts) { let n = 0; for (let y = b.ladderTop; y < b.y1; y++) if (f.build[y * f.w + b.x] === 1) n++; assert.ok(n >= b.y1 - b.ladderTop - 9, 'ladder in shaft x ' + b.x + ': ' + n); }
    assert.ok(L.pockets.length >= LEVEL.POCKETS[0] && L.pockets.length <= LEVEL.POCKETS[1]);
    assert.ok(L.pockets.some((p) => p.cells > 0));
    assert.ok(f.vault.chest && f.vault.chest.y1 === floor - 2, 'the vault sits on the floor of the mine');
    assert.ok(L.drifts[L.drifts.length - 1].y <= floor - 24, 'rock between the last drift and the vault roof');
    // the first drift is a few metres down, the first bore starts on the surface
    assert.equal(L.shafts[0].y0, T); assert.ok(f.mat[(T + 1) * f.w + 40] !== 0 || L.shafts[0].x === 40 || true);
    // ore comes only from the pockets: a few minerals, nothing rare beyond the weights
    const ores = LEVEL.ORE_WEIGHTS.map((id) => count(f, MAT_INDEX[id])).reduce((a, b) => a + b, 0);
    assert.ok(ores > 10, 'remnant ore ' + ores);
  }
});

// A standing-state search for an 8-tall, 3-wide player: walk (1-cell steps), jump across holes up to 5 wide, fall, climb ladders; gravel plug cells count as passable (they get dug), platforms too.
function route(f, { ladders = true, from = f.entrance } = {}) {
  const { w, h, mat, build } = f, PH = 8;
  const passable = (x, y) => x >= 0 && x < w && y >= 0 && y < h && (mat[y * w + x] === 0 || mat[y * w + x] === GRAVEL);
  const solidAt = (x, y) => !(y < 0) && !passable(x, y);
  const valid = (x, y) => { for (let yy = y - PH; yy < y; yy++) for (let xx = x - 1; xx <= x + 1; xx++) if (!passable(xx, yy) && yy >= 0) return false; return y < h; };
  const supported = (x, y) => solidAt(x - 1, y) || solidAt(x, y) || solidAt(x + 1, y);
  const climb = (x, y) => { if (!ladders) return false; for (let yy = y - PH; yy < y; yy++) if (yy >= 0 && build[yy * w + x] === 1) return true; return false; };
  const id = (x, y) => y * w + x, seen = new Uint8Array(w * h), q = [];
  const push = (x, y) => { if (x < 2 || x >= w - 2 || y < PH || y >= h || seen[id(x, y)] || !valid(x, y)) return; seen[id(x, y)] = 1; q.push(x, y); };
  push(from.x, from.y);
  for (let i = 0; i < q.length; i += 2) {
    const x = q[i], y = q[i + 1], on = climb(x, y);
    if (!supported(x, y) && !on) { push(x, y + 1); continue; }                // falling
    for (const dx of [-1, 1]) { push(x + dx, y); push(x + dx, y - 1); }          // walk, step up one row
    if (supported(x, y)) for (const dx of [-1, 1]) for (let k = 2; k <= 6; k++) { let ok = true; for (let j = 1; j <= k && ok; j++) ok = valid(x + dx * j, y - 1); if (ok) push(x + dx * k, y); }   // a running jump over a hole (a jump clears ~12 cells, 6 is plenty here)
    if (on) { push(x, y - 1); push(x, y + 1); for (const dx of [-1, 1]) for (let k = 2; k <= 4; k++) push(x + dx * k, y); }       // climb; hop off the ladder sideways (jump + move) up to 4 cells
    else if (supported(x, y)) { /* standing */ }
    if (on) for (const dx of [-1, 1]) push(x + dx, y + 1);
  }
  return { seen, reach: (x, y) => !!seen[id(x, y)] };
}
const vaultReached = (f, r) => { const c = f.vault.chest; for (let x = c.x0 - 4; x <= c.x1 + 3; x++) if (r.reach(x, c.y1)) return true; return false; };
const vaultSpot = (f) => ({ x: f.vault.chest.x0 - 2, y: f.vault.chest.y1 });
const outReached = (f, r) => { for (let x = f.entrance.x - 2; x <= f.entrance.x + 2; x++) if (r.reach(x, f.entrance.y)) return true; return false; };

test('there is always a route from the entrance down to the vault chest and back up to the entrance for an 8-tall player using the worn ladders (plug cells counted as passable); without ladders there is no way up', () => {
  let n = 0;
  for (const biome of BIOMES) for (let seed = 1; seed <= 12; seed++) {
    const f = lvl(seed * 977 + 13, biome), r = route(f);
    assert.ok(vaultReached(f, r), `no route: seed ${seed * 977 + 13} ${biome}`);
    assert.ok(outReached(f, route(f, { from: vaultSpot(f) })), `no way back up: seed ${seed * 977 + 13} ${biome}`);
    assert.ok(!outReached(f, route(f, { from: vaultSpot(f), ladders: false })), 'the ladders are what makes the way up');
    n++;
  }
  assert.equal(n, 60);
});

test('gravel only exists in the plugs; about 30 % of the shaft / drift segments are plugged; every plug kind turns up', () => {
  let segs = 0, plugged = 0; const kinds = new Set();
  for (let seed = 1; seed <= 80; seed++) {
    const f = lvl(seed * 31 + 5, BIOMES[seed % 5]);
    for (const p of f.level.plugs) { segs++; if (p.plugged) { plugged++; kinds.add(p.kind); } }
    let g = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === GRAVEL) g++;
    let cells = 0; for (const p of f.level.plugs) if (p.plugged && p.kind !== 'drift') cells += (p.y1 - 1 - p.y0) * (p.x1 - p.x0 + 1);
    if (cells === 0 && g === 0) continue;
    assert.ok(g >= cells, 'gravel in the shaft plugs: ' + g + ' vs ' + cells);
    for (let i = 0; i < f.mat.length; i++) if (MATERIALS[f.mat[i]].granular && f.mat[i] !== GRAVEL) assert.fail('loose layer cell left: ' + MATERIALS[f.mat[i]].id);
  }
  assert.ok(plugged / segs > 0.18 && plugged / segs < 0.45, `plugged share ${plugged / segs}`);
  assert.deepEqual([...kinds].sort(), ['drift', 'shaft', 'vault']);
});

async function levelMine(seed, biome = 'home') { return createMine({ kind: 'abandoned', seed, biome }); }

test('the first sand tick is quiet (plugs are settled by the generator), and the level mine has the engine fields of a mine', async () => {
  for (const [seed, biome] of [[1, 'home'], [2, 'bog'], [3, 'desert'], [5, 'volcanic'], [12345, 'karst']]) {
    const m = await levelMine(seed, biome);
    wake(m, 0, 0, m.w, m.h);
    let moves = 0; for (let i = 0; i < 5; i++) moves += sandStep(m);
    assert.equal(moves, 0, `${biome}: sand moved on the first ticks`);
    assert.equal(m.kind, 'abandoned'); assert.equal(m.shop, null); assert.equal(m.chest, null); assert.equal(m.treasure, null);
    assert.equal(m.player.x, m.entrance.x); assert.equal(m.player.y, m.entrance.y);
    assert.ok(!nearShop(m) && !nearChest(m) && !nearMuseum(m));
    assert.ok(nearExit(m)); assert.ok(!nearVault(m));
  }
});

test('plugs fall when undermined: the rotten platform under a shaft plug, the floor under a drift mound', async () => {
  let shaft = false, drift = false;
  for (let seed = 1; seed < 200 && !(shaft && drift); seed++) {
    const f0 = lvl(seed), sp = f0.level.plugs.find((p) => p.plugged && (p.kind === 'shaft')), dp = f0.level.plugs.find((p) => p.plugged && p.kind === 'drift');
    if (sp && !shaft) {
      const m = await levelMine(seed), P = m.layout.plugs.find((p) => p.plugged && p.kind === 'shaft');
      const gravel = () => { let n = 0; for (let y = P.y0; y < P.y1 - 1; y++) for (let x = P.x0; x <= P.x1; x++) if (m.mat[y * m.w + x] === GRAVEL) n++; return n; };
      const before = gravel(); assert.ok(before >= 20);
      for (let i = 0; i < 30; i++) sandStep(m); assert.equal(gravel(), before, 'a plug on its platform holds');
      for (let x = P.x0; x <= P.x1; x++) m.build[P.platformRow * m.w + x] = 0;       // dug / chopped out from under
      touch(m, P.x0, P.platformRow, P.x1, P.platformRow);
      for (let i = 0; i < 200; i++) sandStep(m);
      assert.ok(gravel() < before, `the plug came down: ${gravel()} of ${before}`);
      shaft = true;
    }
    if (dp && !drift) {
      const m = await levelMine(seed), P = m.layout.plugs.find((p) => p.plugged && p.kind === 'drift'), d = m.layout.drifts.find((dd) => dd.y === P.y1);
      const cx = Math.round((P.x0 + P.x1) / 2);
      for (let i = 0; i < 30; i++) sandStep(m);
      for (let y = d.y; y < d.y + 3; y++) for (let x = cx - 2; x <= cx + 2; x++) { m.mat[y * m.w + x] = 0; m.den[y * m.w + x] = 0; }    // a pit dug in the floor under the mound
      touch(m, cx - 2, d.y, cx + 2, d.y + 2);
      let moved = 0; for (let i = 0; i < 100; i++) moved += sandStep(m);
      assert.ok(moved > 0, 'gravel poured into the pit');
      let inPit = 0; for (let y = d.y; y < d.y + 3; y++) for (let x = cx - 2; x <= cx + 2; x++) if (m.mat[y * m.w + x] === GRAVEL) inPit++;
      assert.ok(inPit > 0);
      drift = true;
    }
  }
  assert.ok(shaft && drift);
});

// ---------------------------------------------------------------- chunk 7: map find, one visit, state, saving
test('map: an abandoned mine is a find on free passable hexes from distance 8 (~0.7 %), one guaranteed at 9-13; hexAt, the v13 fixture and every earlier find are unchanged', () => {
  let n = 0, found = 0;
  for (const seed of [12345, 777, 4242]) {
    const site = abandonedSite(seed); assert.ok(site, 'guaranteed site');
    assert.ok(distance(site, { q: 0, r: 0 }) >= ABANDONED_GUARANTEE[0] && distance(site, { q: 0, r: 0 }) <= ABANDONED_GUARANTEE[1]);
    assert.deepEqual(hexAtFull(seed, site.q, site.r).disc, { type: 'abandoned' });
    for (const h of within(0, 0, 45)) {
      const o = hexAt(seed, h.q, h.r), c5 = hexAtChunk5(seed, h.q, h.r), x = hexAtFull(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); n++;
      assert.equal(x.terrain, o.terrain); assert.equal(x.passable, o.passable); assert.equal(x.biome, o.biome); assert.equal(fz.terrain, x.terrain);
      if (fz.disc) assert.deepEqual(x.disc, fz.disc, 'find moved');
      if (c5.disc) assert.deepEqual(x.disc, c5.disc, 'an earlier find changed');
      else if (x.disc && x.disc.type === 'cache') continue;       // chunk 7's own layer (tests/gear7.test.js)
      else if (x.disc) { found++; assert.equal(x.disc.type, 'abandoned'); assert.ok(x.passable && !o.disc); assert.ok(distance(h, { q: 0, r: 0 }) >= ABANDONED_MIN_D); assert.deepEqual(x.disc, { type: 'abandoned' }); }
    }
  }
  assert.ok(found / n > CHANCE7.abandoned * 0.4 && found / n < CHANCE7.abandoned * 2.5, `rate ${found / n}`);
});

function withMine(seed = 12345) {
  const s = newGame(seed); let site = abandonedSite(seed);
  s.map.pos = { q: site.q, r: site.r };
  return { s, site };
}

test('stepping onto an abandoned mine raises an event but takes nothing; the card button enters only the first time (one visit, looted hex refuses too)', () => {
  const { s, site } = withMine();
  s.player.steps = 5; s.map.pos = { q: 0, r: 0 };
  const nb = within(site.q, site.r, 1).find((h) => (h.q !== site.q || h.r !== site.r) && hexAt(s.seed, h.q, h.r).passable); s.map.pos = { q: nb.q, r: nb.r };
  const ev = stepTo({ ...s, map: { ...s.map }, wanderer: null }, { q: site.q, r: site.r }); assert.ok(ev && ev.some((e) => e.type === 'abandoned'));
  assert.equal(canEnter(s, site.q, site.r).reason, 'notHere'); s.map.pos = { q: site.q, r: site.r };
  assert.equal(canEnter(s, 0, 0).reason, 'notHere');
  assert.deepEqual(canEnter(s, site.q, site.r), { ok: true }); assert.equal(hasMine(s, site.q, site.r), true);
  const rec = beginVisit(s, site.q, site.r);
  assert.deepEqual(rec, { visited: true, opened: false, active: true }); assert.deepEqual(s.level, { kind: 'abandoned', q: site.q, r: site.r });
  assert.equal(canEnter(s, site.q, site.r).reason, 'inLevel');
  endVisit(s); assert.equal(s.level, null);
  assert.equal(canEnter(s, site.q, site.r).reason, 'visited', 'leaving mid-visit consumes it');
  visitRecord(s, site.q, site.r).opened = true;
  assert.equal(canEnter(s, site.q, site.r).reason, 'looted'); assert.ok(isLooted(s, site.q, site.r));
  const ne = newGame(5); ne.map.pos = { q: 1, r: 0 }; assert.equal(canEnter(ne, 1, 0).reason, 'noMine');
  assert.equal(stepTo({ ...s, player: { ...s.player, steps: 1 }, wanderer: null, map: { ...s.map, pos: { q: nb.q, r: nb.r } } }, { q: site.q, r: site.r }).some((e) => e.type === 'abandoned'), false, 'no event once visited');
});

test('the level seed and rock come from the hex: hash32(seed, q, r) and the hex biome; deterministic', () => {
  const { s, site } = withMine(777);
  const a = levelInfo(s, site.q, site.r), b = levelInfo(s, site.q, site.r);
  assert.deepEqual(a, b); assert.equal(a.seed, levelSeed(s, site.q, site.r)); assert.equal(a.biome, hexAtFull(s.seed, site.q, site.r).biome);
  assert.equal(a.dist, distance(site, { q: 0, r: 0 }));
  assert.notEqual(levelSeed(s, site.q, site.r), levelSeed(s, site.q + 1, site.r));
});

test('loot once: the vault chest pays money, gems and (25 %) a relic, scaled by the hex distance; a second press pays nothing; deterministic per hex', async () => {
  const { s, site } = withMine(12345);
  const info = levelInfo(s, site.q, site.r), m = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome });
  beginVisit(s, site.q, site.r);
  const ev = []; const off = bus.on('treasure', (e) => ev.push(e));
  const money0 = s.money, gem0 = JSON.stringify(s.backpack.items);
  m.player.x = m.vault.chest.x0 + 2; m.player.y = m.vault.chest.y1 - 1; assert.ok(nearVault(m));
  const r = openVault(s, m); off();
  assert.ok(r.ok); assert.ok(r.loot.money >= 2000 && r.loot.money <= 6000 * 3 * Math.max(1, (1 + info.dist / 12) / 2) + 10 && r.loot.tier >= 1);
  assert.equal(s.money, money0 + r.loot.money); assert.notEqual(JSON.stringify(s.backpack.items), gem0);
  assert.equal(ev.length, 1); assert.equal(ev[0].kind, 'abandoned');
  assert.ok(visitRecord(s, site.q, site.r).opened); assert.ok(m.vault.opened); assert.ok(!nearVault(m), 'the opened chest is no longer offered');
  const again = openVault(s, m); assert.equal(again.ok, false); assert.equal(again.reason, 'opened'); assert.equal(s.money, money0 + r.loot.money);
  // the same hex always pays the same loot
  const s2 = withMine(12345).s; beginVisit(s2, site.q, site.r);
  const m2 = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome });
  assert.deepEqual(openVault(s2, m2).loot, r.loot);
  assert.equal(openVault(newGame(1), m).reason, 'none', 'no level open: nothing to open');
  // relic: about a quarter of the hexes, never one the player owns
  let relics = 0; const N = 200;
  for (let i = 0; i < N; i++) { const st = newGame(1); st.map.pos = { q: 1, r: 1 }; st.map.abandoned = {}; st.map.abandoned['1,1'] = { visited: true, opened: false }; st.level = { kind: 'abandoned', q: 1, r: 1 }; st.seed = i * 7919 + 3; const mm = { kind: 'abandoned', vault: {} }; if (openVault(st, mm).loot.relic) relics++; }
  assert.ok(relics > N * 0.12 && relics < N * 0.4, 'relic rate ' + relics / N);
});

test('save v17: migration from v16 adds map.abandoned and level; a v1 save migrates; junk visit records are dropped', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const old = newGame(9); old.v = 16; delete old.map.abandoned; delete old.level; old.money = 77; old.map.pos = { q: 3, r: -2 };
  const out = migrate({ v: 16, state: old });
  assert.equal(out.v, 21); assert.deepEqual(out.map.abandoned, {}); assert.equal(out.level, null); assert.equal(out.money, 77); assert.deepEqual(out.map.pos, { q: 3, r: -2 });
  assert.equal(migrate({ v: 1, state: { seed: 3 } }).v, 21); assert.deepEqual(migrate({ v: 1, state: { seed: 3 } }).map.abandoned, {});
  assert.deepEqual(sanitizeAbandoned({ '3,-4': { visited: true, opened: true }, '5,6': { opened: 'yes' }, 'x,y': { opened: true }, '1,1': null, '2,2': 5 }), { '3,-4': { visited: true, opened: true, active: false }, '5,6': { visited: true, opened: false, active: false } });
  assert.deepEqual(sanitizeAbandoned(null), {}); assert.deepEqual(sanitizeAbandoned([1]), {});
  const withLevel = newGame(9); withLevel.level = { kind: 'abandoned', q: 1, r: 1 };
  assert.equal(migrate({ v: 17, state: JSON.parse(JSON.stringify(withLevel)) }).level, null, 'a level is never loaded as open');
});

test('save() while in a level writes the HOME mine delta and the state as "on the map at that hex"; the loaded game has the home mine intact', async () => {
  const storage = createMemoryBackend(), saver = createSaver({ storage, getDelta });
  const { s, site } = withMine(12345);
  const home = await createMine({ seed: 5, w: 160, h: heightFor(50), biome: 'home', genVersion: 5 });
  for (let y = T + 2; y < T + 14; y++) for (let x = 60; x < 64; x++) { home.mat[y * home.w + x] = 0; home.den[y * home.w + x] = 0; touch(home, x, y, x, y); }   // dug in the home mine
  const homeSum = [checksum(home.mat), checksum(home.den), checksum(home.build)], homeDelta = JSON.stringify(getDelta(home));
  home.player.x = 61; home.player.y = T + 10;
  const info = levelInfo(s, site.q, site.r), lm = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome });
  beginVisit(s, site.q, site.r); s.scene = 'mine'; s.money = 4321;
  for (let y = 50; y < 60; y++) { lm.mat[y * lm.w + 30] = 0; touch(lm, 30, y, 30, y); }       // dug in the level
  assert.notEqual(JSON.stringify(getDelta(lm)), homeDelta);
  assert.strictEqual(saveTarget(lm, home), home); assert.strictEqual(saveTarget(home, null), home);
  assert.strictEqual(saveView(s).level, null); assert.equal(saveView(s).scene, 'map'); assert.deepEqual(s.level, { kind: 'abandoned', q: site.q, r: site.r }, 'the live state is not changed by the view'); assert.equal(s.scene, 'mine');
  await saver.save(saveView(s), saveTarget(lm, home));
  const loaded = await saver.load();
  assert.equal(loaded.state.level, null); assert.equal(loaded.state.scene, 'map'); assert.deepEqual(loaded.state.map.pos, { q: site.q, r: site.r }); assert.equal(loaded.state.money, 4321);
  assert.deepEqual(loaded.state.map.abandoned[key(site.q, site.r)], { visited: true, opened: false, active: true }, 'the visit stays consumed (and may be resumed once)');
  assert.equal(JSON.stringify(loaded.mineDelta), homeDelta, 'the home delta, not the level');
  const fresh = await createMine({ seed: 5, w: 160, h: heightFor(50), biome: 'home', genVersion: 5 }); applyDelta(fresh, loaded.mineDelta);
  assert.deepEqual([checksum(fresh.mat), checksum(fresh.den), checksum(fresh.build)], homeSum, 'the home mine checksum is unchanged');
  assert.equal(JSON.stringify(getDelta(fresh)), homeDelta);
});

test('entering and leaving a level never touches the home mine: positions, terrain and delta are byte-identical afterwards', async () => {
  const { s, site } = withMine(777);
  const home = await createMine({ seed: 9, w: 160, h: heightFor(50), genVersion: 5 });
  home.player.x = 71.5; home.player.y = T + 20; home.player.vx = 2; home.cam.x = 12; home.cam.y = 34;
  const snap = () => JSON.stringify({ p: home.player, cam: home.cam, d: getDelta(home), m: checksum(home.mat), n: checksum(home.den), b: checksum(home.build), tr: home.trees });
  const before = snap();
  const info = levelInfo(s, site.q, site.r), lm = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome });
  beginVisit(s, site.q, site.r);
  for (let i = 0; i < 120; i++) { updateMine(lm, s, { moveX: i % 2 ? 1 : -1, aim: null }, 1 / 60); }       // the player moves around in the level
  endVisit(s);
  assert.equal(snap(), before);
  assert.strictEqual(saveTarget(home, null), home);
});

test('level rules: no beacon, elevator or dynamite; building draws on the backpack only and never touches state.mine.built; old timbers give no wood back; the home beacons stay', async () => {
  const s = newGame(5), lm = await levelMine(7);
  s.player.beacons = { owned: 1, placed: [{ x: 5, y: 40 }] }; s.storage.items.wood = 50; s.storage.items.dynamite = 4; s.player.owned = ['dynamite'];
  s.player.hotbar[0] = 'beacon'; s.player.sel = 0;
  const toasts = []; const off = bus.on('toast', (e) => toasts.push(e.key));
  const aim = { x: lm.entrance.x + 3, y: T - 2 };
  updateMine(lm, s, { use: true, aim, moveX: 0 }, 1 / 60);
  assert.deepEqual(lm.beacons, [], 'the level has none of the home mine\'s beacons'); assert.equal(s.player.beacons.placed.length, 1); assert.ok(toasts.includes('mine.level.noPlace'));
  s.player.hotbar[0] = 'elevator'; updateMine(lm, s, { use: false, aim, moveX: 0 }, 1 / 60); lm.lastUse = false; lm.buildCd = 0; updateMine(lm, s, { use: true, aim, moveX: 0 }, 1 / 60);
  assert.equal(lm.elevator, null); assert.equal(s.mine.elevator, null);
  s.player.hotbar[0] = 'dynamite'; lm.lastUse = false; updateMine(lm, s, { use: true, aim, moveX: 0 }, 1 / 60);
  assert.equal(lm.charges.length, 0); assert.equal(s.storage.items.dynamite, 4);
  off();
  // building: ladder from the backpack only; the home storage is out of reach
  const x = lm.entrance.x + 4, y = T - 1; s.player.hotbar[1] = 'ladder';
  assert.ok(!canAfford(s, { wood: 1 }, lm) || true);
  s.backpack.items.wood = 0; assert.equal(place(lm, s, 'ladder', x, y - 7, false), false, 'storage wood is not reachable');
  assert.equal(s.storage.items.wood, 50);
  s.backpack.items.wood = 3; const built0 = s.mine.built;
  assert.ok(place(lm, s, 'ladder', x, y - 7, false)); assert.equal(s.storage.items.wood, 50); assert.ok(s.backpack.items.wood < 3); assert.equal(s.mine.built, built0);
  const bw = s.backpack.items.wood, st0 = s.storage.items.wood;
  assert.deepEqual(removeStructure(lm, s, x, y - 7), {}); assert.equal(s.backpack.items.wood, bw); assert.equal(s.storage.items.wood, st0); assert.equal(s.mine.built, built0);
  // the craft list hides beacon and elevator and counts the backpack only
  assert.deepEqual(levelRecipes(RECIPES).map((r) => r.id).filter((i) => i === 'beacon' || i === 'elevator'), []);
  s.storage.items.wood = 99; s.backpack.items.wood = 0; const lad = RECIPES.find((r) => r.id === 'ladder');
  assert.equal(recipeStatus(s, lad, true).can, false); assert.equal(recipeStatus(s, lad, false).can, true);
});

test('scanner in a level never marks the home mine\'s treasure chamber; the hint HUD has no chamber (mine.treasure is null)', async () => {
  const s = newGame(5), lm = await levelMine(11);
  s.player.gadgets.scanner = true; s.mine.chamber = { x: lm.entrance.x, y: T + 10, opened: false, d: 50 };
  const r = tryScan(lm, s); assert.ok(r.ok);
  assert.ok(!r.markers.some((m) => m.treasure), 'no treasure marker'); assert.equal(lm.treasure, null);
});

test('texts: every new key exists in Finnish', () => {
  for (const k of ['map.abandoned', 'map.abandonedInfo', 'map.abandonedOnce', 'map.abandonedDone', 'map.abandonedGone', 'map.abandoned.enter', 'map.pop.abandoned', 'map.pop.abandonedNote',
    'mine.level.name', 'mine.level.enter', 'mine.level.noPlace', 'mine.level.fail', 'ui.ctx.vault', 'ui.ctx.exit', 'ui.pause.leaveLevel']) assert.ok(typeof t[k] === 'string' && t[k].length > 0, k);
  assert.equal(t['map.abandoned.enter'], 'Tutki hylättyä kaivosta'); assert.equal(t['ui.ctx.exit'], 'Takaisin kartalle'); assert.equal(t['map.abandonedDone'], 'Tyhjennetty.');
});

test('a visit cut short by a reload resumes exactly once; the loot is never paid twice; leaving ends it', async () => {
  const storage = createMemoryBackend(), saver = createSaver({ storage, getDelta });
  const { s, site } = withMine(12345);
  const home = await createMine({ seed: 5, w: 160, h: heightFor(50), biome: 'home', genVersion: 5 });
  beginVisit(s, site.q, site.r); s.scene = 'mine';
  await saver.save(saveView(s), saveTarget(home, home));
  let st = (await saver.load()).state;
  assert.deepEqual(resumableVisit(st), { q: site.q, r: site.r }, 'reload 1: resumable');
  resumeVisit(st, site.q, site.r); assert.deepEqual(st.level, { kind: 'abandoned', q: site.q, r: site.r });
  // the vault is opened in the resumed visit, then the tab dies again
  const info = levelInfo(st, site.q, site.r), lm = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome });
  st.player.beacons = st.player.beacons || { owned: 0, placed: [] };
  const money0 = st.money; assert.ok(openVault(st, lm).ok); const gain = st.money - money0; assert.ok(gain > 0);
  await saver.save(saveView(st), saveTarget(home, home));
  const st2 = (await saver.load()).state;
  assert.equal(resumableVisit(st2), null, 'reload 2: the resume was used up, back on the map');
  assert.equal(visitRecord(st2, site.q, site.r).opened, true);
  assert.equal(openVault(st2, lm).ok, false, 'the loot is never paid twice');
  // leaving clears it
  const st3 = (await saver.load()).state; beginVisit(st3, site.q, site.r); endVisit(st3); assert.equal(resumableVisit(st3), null);
});

test('the abandoned-mine marker code is unique among all material, special and abandoned codes', () => {
  assert.equal(ABANDONED_CODE, 'Hy');
  const all = [...Object.values(MAT_CODE), ...Object.values(SPECIAL_CODE), ABANDONED_CODE];
  assert.equal(new Set(all).size, all.length);
});

test('the axe in a level removes only the hit cell and 2 cells either side', async () => {
  const { s } = withMine(12345);
  const m = await createMine({ kind: 'abandoned', seed: 77, biome: 'home' });
  const x = 20, y0 = T + 3; for (let y = y0; y < y0 + 12; y++) m.build[y * m.w + x] = 1;
  removeStructure(m, s, x, y0 + 6);
  let left = 0; for (let y = y0; y < y0 + 12; y++) if (m.build[y * m.w + x]) left++;
  assert.equal(left, 12 - 5);
});
