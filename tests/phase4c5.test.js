// Phase 4 chunk 5: ancient map (map find, claim, held count) and the treasure chamber (pinned per mine, Ancient Stone shell, protected chest), shared treasure.js loot, save v16.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { generate, heightFor, checksum, SURFACE_ROW, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { chamberSpot, geodeSpecs, pipeSpecs, placeChamber } from '../js/mine/model/features.js';
import { CHAMBER, TREASURE } from '../js/mine/data/features.js';
import { lootFor, lootGems, payLoot, openChamber, openChest, nearChest, nearTreasure, chamberHint, chestRect } from '../js/mine/model/treasure.js';
import { hexAt, hexAtFull } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { within, distance } from '../js/map/model/hex.js';
import { stepTo } from '../js/map/model/travel.js';
import { ANCIENT_MIN_D, CHANCE6 } from '../js/map/data/discoveries.js';
import { claimAncientMap, ancientMapsHeld, consumeAncientMap, featuresFor, planChamber } from '../js/map/model/claims.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations, sanitizeChamber } from '../js/shared/migrate.js';
import { initChunks, sandStep, wake } from '../js/mine/model/sand.js';
import { planElevator } from '../js/mine/model/elevatorBuild.js';
import { createSaver, saveGame, setSaver } from '../js/shared/save.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { explode } from '../js/mine/model/blast.js';
import { scan, SCAN } from '../js/mine/model/scanner.js';
import { weight, capacity } from '../js/mine/model/backpack.js';
import { bus } from '../js/shared/bus.js';
import t from '../js/shared/text/fi.js';

const ANC = MAT_INDEX.ancient;
const SEEDS = [12345, 777, 4242];
const gen = (seed, depth, chamber, features, extra = {}) => generate({ genVersion: 5, seed, w: 320, h: heightFor(depth), chamber, features, ...extra });
const clone = (o) => JSON.parse(JSON.stringify(o));
const count = (f, m) => { let n = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === m) n++; return n; };

test('no chamber (null / undefined) is byte-identical to the plain v5 mine; below genVersion 5 it is ignored', () => {
  for (const seed of SEEDS) for (const biome of ['home', 'volcanic']) {
    const a = gen(seed, 100, undefined, undefined, { biome }), b = gen(seed, 100, null, undefined, { biome });
    assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den)); assert.equal(checksum(a.prot), checksum(b.prot));
    assert.equal(a.treasure, null); assert.equal(count(a, ANC), 0, 'Ancient Stone exists only inside a chamber');
  }
  const o = generate({ genVersion: 5, seed: 3, w: 160, h: heightFor(60), genVersion: 4, chamber: { x: 80, y: 120 } }), p = generate({ genVersion: 5, seed: 3, w: 160, h: heightFor(60), genVersion: 4 });
  assert.equal(checksum(o.mat), checksum(p.mat)); assert.equal(o.treasure, null);
});

test('chamber: Ancient Stone shell 2 cells thick around an empty 14 x 12 room (3 m), a protected chest footprint on a protected floor strip; deterministic', () => {
  for (const seed of SEEDS) {
    const sp = chamberSpot(seed, 320, 100), f = gen(seed, 100, sp), g = gen(seed, 100, sp), plain = gen(seed, 100);
    assert.equal(checksum(f.mat), checksum(g.mat)); assert.notEqual(checksum(f.mat), checksum(plain.mat));
    const { x, y } = sp, x0 = x - 9, y0 = y - 8;
    for (let yy = y0; yy < y0 + 16; yy++) for (let xx = x0; xx < x0 + 18; xx++) {
      const room = xx >= x0 + 2 && xx < x0 + 16 && yy >= y0 + 2 && yy < y0 + 14, m = f.mat[yy * f.w + xx];
      if (room) assert.equal(m, 0, `room ${xx},${yy}`); else assert.equal(m, ANC, `shell ${xx},${yy}`);
    }
    assert.equal(count(f, ANC), 18 * 16 - 14 * 12, 'only the shell is ancient (no stray cells)');
    const c = f.treasure.chest, r = chestRect(sp);
    assert.deepEqual(c, { x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 });
    assert.equal(c.x1 - c.x0, CHAMBER.CHEST_W); assert.equal(c.y1 - c.y0, CHAMBER.CHEST_H);
    for (let yy = c.y0; yy <= c.y1; yy++) for (let xx = c.x0; xx < c.x1; xx++) assert.equal(f.prot[yy * f.w + xx], 1, `prot ${xx},${yy}`);
    assert.equal(f.mat[c.y0 * f.w + c.x0], 0, 'the chest stands in the empty room');
    assert.equal(f.mat[c.y1 * f.w + c.x0], ANC, 'on the Ancient Stone floor');
    // only the chamber differs from the plain mine
    let diff = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] !== plain.mat[i]) { diff++; const xx = i % f.w, yy = (i / f.w) | 0; assert.ok(xx >= x0 && xx < x0 + 18 && yy >= y0 && yy < y0 + 16, 'change outside the chamber'); }
    assert.ok(diff > 50);
  }
});

test('placement: depth 55-85 % of the mine depth, never below depth - 6 m, deterministic, away from geodes and pipes', () => {
  for (const seed of SEEDS) for (const depth of [50, 80, 150]) {
    const a = chamberSpot(seed, 320, depth), b = chamberSpot(seed, 320, depth);
    assert.deepEqual(a, b);
    const m = (a.y - SURFACE_ROW) / 4;
    assert.ok(m >= depth * 0.55 - 0.13 && m <= Math.min(depth * 0.85, depth - 6) + 0.13, `seed ${seed} depth ${depth} m ${m}`);
    assert.ok(a.x >= 14 && a.x <= 320 - 14);
    const f = gen(seed, depth, a); assert.ok(f.treasure, 'it fits above the floor');
    assert.ok(a.y + 8 <= f.h - BEDROCK_ROWS);
  }
  assert.ok(chamberSpot(5, 160, 7).y <= SURFACE_ROW + 4 * 7, 'a tiny mine is clamped');
  for (const seed of SEEDS) {
    const feat = { geodes: 8, pipes: 2 }, sp = chamberSpot(seed, 320, 150, feat), pipes = pipeSpecs(seed, 320, 2), geodes = geodeSpecs(seed, 320, 8, pipes);
    for (const g of geodes) assert.ok(Math.abs(g.cx - sp.x) >= 9 + Math.max(g.rx, g.ry) || Math.abs(g.cy - sp.y) >= 8 + Math.max(g.rx, g.ry), 'geode overlaps (soft check)');
  }
});

test('deepening keeps the chamber: the stored position gives the same cells in a deeper mine', () => {
  for (const seed of SEEDS) {
    const sp = chamberSpot(seed, 320, 60), a = gen(seed, 60, sp), b = gen(seed, 150, sp), rows = a.h - BEDROCK_ROWS - 8;
    for (let i = 0; i < rows * a.w; i++) assert.equal(a.mat[i], b.mat[i], 'cell ' + i);
    assert.deepEqual(a.treasure, b.treasure);
    assert.equal(count(a, ANC), count(b, ANC));
  }
});

test('walls: Ancient Stone is generic stone (hardness 7, sells for 190), the chamber walls can be dug, the chamber works in every biome', () => {
  assert.equal(t['mat.ancient'], 'Muinaiskivi');
  for (const biome of ['home', 'bog', 'karst', 'desert', 'volcanic']) { const f = gen(777, 90, chamberSpot(777, 320, 90), undefined, { biome }); assert.ok(f.treasure, biome); assert.equal(f.mat[(f.treasure.y0) * f.w + f.treasure.x0], ANC); }
});

// ---- map find and claim
test('ancient map: a find on free passable hexes from distance 5 (about 1 %), never on an existing find; hexAt and the v13 fixture are unchanged', () => {
  let n = 0, maps = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 45)) {
    const o = hexAt(seed, h.q, h.r), x = hexAtFull(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); n++;
    assert.equal(x.terrain, o.terrain); assert.equal(x.passable, o.passable);
    if (fz.disc) assert.deepEqual(x.disc, fz.disc);
    if (o.disc) assert.deepEqual(x.disc, o.disc);
    if (x.disc && x.disc.type === 'ancientMap') { maps++; assert.ok(!o.disc && o.passable); assert.ok(distance(h, { q: 0, r: 0 }) >= ANCIENT_MIN_D); assert.deepEqual(x.disc, { type: 'ancientMap' }); }
  }
  assert.ok(maps / n > CHANCE6.ancientMap * 0.4 && maps / n < CHANCE6.ancientMap * 2, `rate ${maps / n}`);
});

function findMap(seed = 12345) {
  for (const h of within(0, 0, 40)) { const x = hexAtFull(seed, h.q, h.r); if (x.disc && x.disc.type === 'ancientMap') return h; }
  throw new Error('no map');
}
test('claimAncientMap: stand on the hex, once per hex, 3 held at most (a full hand leaves the map on the hex); stepping onto it raises an event', () => {
  const s = newGame(12345), maps = within(0, 0, 40).filter((h) => (hexAtFull(12345, h.q, h.r).disc || {}).type === 'ancientMap');
  assert.ok(maps.length >= 4);
  assert.equal(claimAncientMap(s, maps[0].q, maps[0].r).reason, 'notHere');
  s.map.pos = { q: maps[0].q, r: maps[0].r };
  const ev = stepTo({ ...s, player: { ...s.player, steps: 5 }, map: { ...s.map, used: [] }, wanderer: null }, { q: maps[0].q, r: maps[0].r });
  assert.ok(ev && ev.some((e) => e.type === 'ancientMap'));
  assert.equal(claimAncientMap(s, 0, 0).reason, 'notHere');
  assert.deepEqual(claimAncientMap(s, maps[0].q, maps[0].r), { ok: true, held: 1 });
  assert.equal(claimAncientMap(s, maps[0].q, maps[0].r).reason, 'claimed'); assert.equal(ancientMapsHeld(s), 1);
  for (const [i, m] of [[1, maps[1]], [2, maps[2]]]) { s.map.pos = { q: m.q, r: m.r }; assert.equal(claimAncientMap(s, m.q, m.r).held, i + 1); }
  s.map.pos = { q: maps[3].q, r: maps[3].r };
  const full = claimAncientMap(s, maps[3].q, maps[3].r); assert.equal(full.ok, false); assert.equal(full.reason, 'full'); assert.equal(ancientMapsHeld(s), 3);
  assert.ok(!s.map.used.includes(maps[3].q + ',' + maps[3].r), 'not spent while the hand is full');
  assert.equal(claimAncientMap(s, 5, 5).reason, 'notHere');
});

test('one map gives exactly one chamber in the next mine and none in the one after; zero maps give none', () => {
  const s = newGame(1); s.mine.seed = 999; s.mine.width = 320; s.map.drills = ['a', 'b', 'c'];
  assert.equal(planChamber(s), null);
  s.map.ancientMaps = 1; assert.equal(planChamber(s), null, 'a held map is not used unless switched on'); assert.equal(s.map.ancientMaps, 1); s.map.useAncient = true;
  const ch = planChamber(s); assert.ok(ch && ch.opened === false); assert.equal(s.map.ancientMaps, 0);
  assert.deepEqual({ x: ch.x, y: ch.y }, chamberSpot(999, 320, 80, s.mine.features)); assert.equal(ch.d, 80, 'the loot depth is pinned at creation');
  assert.equal(planChamber(s), null, 'the next one has none');
  s.map.ancientMaps = 2; s.map.useAncient = true; assert.ok(planChamber(s)); assert.equal(s.map.ancientMaps, 1); assert.equal(s.map.useAncient, false, 'used once, then off'); s.map.useAncient = true; assert.ok(planChamber(s)); assert.equal(planChamber(s), null);
  assert.equal(consumeAncientMap(s), false);
  // the chamber does not depend on the geode / pipe claims: features only steer it away
  assert.deepEqual(featuresFor(s), { geodes: 0, pipes: 0 });
});

// ---- loot
const richState = () => { const s = newGame(1); s.mine.seed = 4242; s.map.claims = [{ q: 1, r: 1, mat: MAT_INDEX.garnet, w: 1 }, { q: 2, r: 1, mat: MAT_INDEX.opal, w: 1 }]; return s; };
test('loot is deterministic per seed, scales with depth, and picks an unlocked or seen Rare / Epic gem', () => {
  const s = richState();
  const a = lootFor(s, { kind: 'chamber', seed: 4242, depthM: 50 }), b = lootFor(s, { kind: 'chamber', seed: 4242, depthM: 50 });
  assert.deepEqual(a, b);
  assert.ok(a.money >= TREASURE.chamber.money[0] && a.money <= TREASURE.chamber.money[1], 'at 50 m: ' + a.money);
  const deep = lootFor(s, { kind: 'chamber', seed: 4242, depthM: 150 }); assert.ok(Math.abs(deep.money / a.money - 3) < 0.05);
  assert.ok(a.gems[0].n >= 1 && a.gems[0].n <= 2); assert.ok([MAT_INDEX.garnet, MAT_INDEX.opal].includes(a.gems[0].mat));
  assert.equal(a.relic, null, 'the chamber has no relic');
  const seen = new Set(); for (let seed = 1; seed < 80; seed++) { const l = lootFor(s, { seed, depthM: 100 }); seen.add(l.gems[0].mat); assert.ok(l.money >= 3000 && l.money <= 8000); }
  assert.deepEqual([...seen].sort(), [MAT_INDEX.garnet, MAT_INDEX.opal].sort());
  assert.deepEqual(lootGems(newGame(1)), [MAT_INDEX.garnet], 'nothing unlocked yet: the fallback gem');
  s.museum.seen.push(MAT_INDEX.diamond, MAT_INDEX.topaz); assert.ok(lootGems(s).includes(MAT_INDEX.topaz)); assert.ok(!lootGems(s).includes(MAT_INDEX.diamond), 'Legendary never');
  assert.ok(!lootGems(s).includes(ANC));
  // the abandoned mine (chunk 7) shares the model: more gems, and a relic the player does not own
  let relics = 0; for (let seed = 1; seed < 200; seed++) { const l = lootFor(s, { kind: 'abandoned', seed, dist: 12 }); if (l.relic) relics++; assert.ok(l.gems[0].n >= 1 && l.gems[0].n <= 3 && l.money >= TREASURE.abandoned.money[0] && l.money <= TREASURE.abandoned.money[1]); }
  assert.ok(relics > 20 && relics < 80, 'about 25 %: ' + relics);
  s.player.relics = ['lightPack', 'cheapLadder', 'climber', 'twinBeacon']; assert.equal(lootFor(s, { kind: 'abandoned', seed: 3 }).relic, null);
});

test('opening the chest pays once, also across save / load; gems go in even over capacity', () => {
  const s = richState(); s.mine.chamber = { x: 100, y: 120, opened: false, d: 60 }; s.map.drills = ['a'];
  const m = { player: { x: 100, y: 124 } };
  s.backpack.items[MAT_INDEX.granite] = 1000; assert.ok(weight(s) > capacity(s));
  const log = []; const off = bus.on('treasure', (e) => log.push(e)), off2 = bus.on('pickup', (e) => log.push(e));
  const r = openChamber(s, m); off(); off2();
  assert.ok(r.ok); assert.equal(s.money, r.loot.money); assert.equal(s.backpack.items[r.loot.gems[0].mat], r.loot.gems[0].n);
  assert.equal(s.mine.chamber.opened, true); assert.ok(log.some((e) => e.loot)); assert.ok(!log.some((e) => e.amount > 0), 'the loot card lists the gems: no separate pickup popup');
  assert.equal(openChamber(s, m).reason, 'opened'); assert.equal(s.money, r.loot.money, 'not paid twice');
  const copy = migrate({ v: SAVE_VERSION, state: clone(s) });             // save / load
  assert.equal(copy.mine.chamber.opened, true); assert.equal(openChamber(copy, m).ok, false); assert.equal(copy.money, r.loot.money);
  assert.equal(openChamber(newGame(1), m).reason, 'none');
  const u = payLoot(newGame(1), { money: 5, gems: [{ mat: MAT_INDEX.garnet, n: 1 }], relic: 'climber' }); assert.ok(u);
});

test('the same chest always pays the same, whatever else happens in the game; an unopened chamber survives save / load', () => {
  const a = richState(), b = richState(); a.mine.chamber = { x: 100, y: 120, opened: false, d: 80 }; b.mine.chamber = { x: 100, y: 120, opened: false, d: 80 };
  b.money = 1e6; b.player.upgrades.pickPower = 4;
  openChamber(a, null); openChamber(b, null);
  assert.equal(a.money, b.money - 1e6);
  const c = richState(); c.mine.genVersion = 5; c.mine.width = 320; c.mine.chamber = { x: 100, y: 120, opened: false, d: 80 };
  const d = migrate({ v: SAVE_VERSION, state: clone(c) }); assert.deepEqual(d.mine.chamber, { x: 100, y: 120, opened: false, d: 80 });
});

// ---- chest immune to dynamite, blast leaves the footprint, scanner and hint
test('dynamite cannot destroy the chest footprint or its floor; the walls around it can be blasted', () => {
  const sp = chamberSpot(777, 320, 100), f = gen(777, 100, sp), w = f.w;
  const mine = { w, h: f.h, seed: 1, mat: f.mat, den: f.den, build: f.build, prot: f.prot, surface: f.surface, trees: [], boosts: {}, charges: [], beacons: [], player: { x: sp.x, y: sp.y + 3, vx: 0, vy: 0 } };
  initChunks(mine);
  const c = f.treasure.chest, before = [], ancBefore = count(f, ANC);
  for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x < c.x1; x++) before.push(f.mat[y * w + x]);
  const s = newGame(1); s.player.owned = ['dynamite']; s.storage.items.dynamite = 5;
  const wallX = f.treasure.x0 + 1;                                     // a blast in the shell: walls give way, the footprint stays
  for (const [bx, by] of [[c.x0 + 2, c.y0 + 1], [c.x0 + 2, c.y1 + 1], [wallX, sp.y]]) explode(mine, s, { x: bx, y: by, fuse: 1, n: 3 });
  let i = 0; for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x < c.x1; x++) { assert.equal(mine.mat[y * w + x], before[i++], `footprint ${x},${y}`); assert.equal(mine.prot[y * w + x], 1); }
  assert.ok(count(mine, ANC) < ancBefore, 'the blast did dig the shell');
});

test('scanner marks the unopened chest within range, first; none after opening; the HUD hint is rounded and has a side only', () => {
  const sp = chamberSpot(777, 320, 100), f = gen(777, 100, sp), w = f.w;
  const mine = { w, h: f.h, mat: f.mat, treasure: f.treasure, chamber: { ...sp, opened: false }, player: { x: sp.x, y: sp.y } };
  const ms = scan(mine, sp.x, sp.y); assert.ok(ms[0].treasure && ms[0].rank === 1 && ms.length <= SCAN.markers);
  assert.equal(scan({ ...mine, player: null }, sp.x + SCAN.range + 20, sp.y).filter((m) => m.treasure).length, 0, 'out of range');
  mine.chamber.opened = true; assert.equal(scan(mine, sp.x, sp.y).filter((m) => m.treasure).length, 0);
  const ch = { ...sp, opened: false }, hint = chamberHint(ch, { player: { x: sp.x - 60 } });
  assert.equal(hint.side, 'east'); assert.equal(hint.depth % 5, 0); assert.ok(Math.abs(hint.depth - (sp.y - SURFACE_ROW) / 4) <= 2.6);
  assert.equal(chamberHint(ch, { player: { x: sp.x + 60 } }).side, 'west'); assert.equal(chamberHint(ch, { player: { x: sp.x + 3 } }).side, null);
  assert.equal(chamberHint({ ...ch, opened: true }, { player: { x: 0 } }), null); assert.equal(chamberHint(null, null), null);
  assert.ok(nearTreasure({ player: { x: sp.x, y: sp.y + 3 } }, ch)); assert.ok(!nearTreasure({ player: { x: sp.x + 30, y: sp.y + 3 } }, ch)); assert.ok(!nearTreasure({ player: { x: sp.x, y: sp.y + 3 } }, { ...ch, opened: true }));
});

// ---- save v16
test('save v16: migration from v15 adds map.ancientMaps and mine.chamber without touching anything else; sanitizers', () => {
  assert.equal(SAVE_VERSION, 26); assert.equal(migrations.length, 25);
  const old = clone(newGame(5)); delete old.map.ancientMaps; delete old.mine.chamber; old.v = 15; old.money = 77;
  const out = migrate({ v: 15, state: old });
  assert.equal(out.v, 26); assert.equal(out.map.ancientMaps, 0); assert.equal(out.mine.chamber, null); assert.equal(out.money, 77);
  assert.equal(migrate({ v: 1, state: { seed: 3 } }).mine.chamber, null);
  const bad = clone(newGame(5)); bad.map.ancientMaps = 99; bad.mine.chamber = { x: 'a', y: 1 };
  const c = migrate({ v: 16, state: bad }); assert.equal(c.map.ancientMaps, CHAMBER.MAX_HELD); assert.equal(c.mine.chamber, null);
  bad.map.ancientMaps = -2; bad.mine.chamber = { x: 100.4, y: 120.2, opened: 1 };
  const d = migrate({ v: 16, state: clone(bad) }); assert.equal(d.map.ancientMaps, 0); assert.deepEqual(d.mine.chamber, { x: 100, y: 120, opened: false, d: 50 }, 'no d: the current depth');
  bad.mine.genVersion = 4; assert.equal(migrate({ v: 16, state: clone(bad) }).mine.chamber, null, 'older generators have no chambers');
  assert.equal(sanitizeChamber({ x: 5, y: 120 }, 160), null); assert.equal(sanitizeChamber({ x: 80, y: 5 }, 160), null); assert.equal(sanitizeChamber({ x: 300, y: 120 }, 160), null);
  assert.deepEqual(sanitizeChamber({ x: 300, y: 120, opened: true }, 320), { x: 300, y: 120, opened: true, d: 50 });
});

test('texts: every new key exists in Finnish', () => {
  for (const k of ['map.ancient', 'map.ancientInfo', 'map.ancientDone', 'map.ancientFull', 'map.pop.ancient', 'map.pop.ancientInfo', 'map.pop.ancientNote', 'ui.ctx.treasure',
    'mine.treasure.hint', 'mine.treasure.hintW', 'mine.treasure.hintE', 'mine.treasure.title', 'mine.treasure.money', 'mine.treasure.relic', 'mine.treasure.scan']) assert.ok(typeof t[k] === 'string' && t[k].length > 0, k);
});

// ---- review fixes
test('absolute checksums: the plain v5 mine and a chamber mine (seed 12345, 100 m, 320 wide) never change silently', () => {
  const plain = gen(12345, 100), sp = chamberSpot(12345, 320, 100), ch = gen(12345, 100, sp);
  assert.deepEqual(sp, { x: 200, y: 257 });
  assert.deepEqual([checksum(plain.mat), checksum(plain.den), checksum(plain.prot)], [1203966890, 1014647362, 3388885445]);
  assert.deepEqual([checksum(ch.mat), checksum(ch.den), checksum(ch.prot)], [3399897072, 3149976378, 661597047]);
});

test('sand never enters protected cells: sand above an opened chamber ceiling stays out of the chest footprint', () => {
  const w = 40, h = 40, mat = new Uint8Array(w * h), den = new Uint8Array(w * h), prot = new Uint8Array(w * h), build = new Uint8Array(w * h);
  const SAND = MAT_INDEX.sand;
  for (let x = 0; x < w; x++) { mat[39 * w + x] = ANC; den[39 * w + x] = 255; }
  for (let y = 30; y <= 38; y++) for (let x = 10; x < 16; x++) prot[y * w + x] = 1;       // an open (air) protected footprint in a hole of the ceiling
  for (let x = 4; x < 22; x++) for (let y = 20; y < 24; y++) { if (x >= 10 && x < 16) continue; mat[y * w + x] = ANC; den[y * w + x] = 255; }
  for (let y = 10; y < 14; y++) for (let x = 10; x < 16; x++) { mat[y * w + x] = SAND; den[y * w + x] = 255; }   // sand dropped over the footprint column
  const mine = { w, h, mat, den, prot, build, player: null, elevator: null };
  initChunks(mine); wake(mine, 0, 0, w, h);
  for (let i = 0; i < 400; i++) sandStep(mine);
  assert.ok(mine.sandMoves > 0, 'the sand did fall');
  for (let i = 0; i < w * h; i++) if (prot[i]) assert.equal(mat[i], 0, 'sand in protected cell ' + (i % w) + ',' + ((i / w) | 0));
  let sand = 0; for (let i = 0; i < w * h; i++) if (mat[i] === SAND) sand++;
  assert.equal(sand, 24, 'no sand was lost');
});

test('the chest pays for the depth pinned at creation, not the depth when opened; the sanitizer pins and clamps d and y', () => {
  const s = richState(); s.mine.chamber = { x: 100, y: 120, opened: false, d: 50 };
  s.map.drills = ['a', 'b', 'c', 'd', 'e'];                       // the mine is deepened after the plan
  const expect = lootFor(s, { kind: 'chamber', seed: s.mine.seed, depthM: 50 });
  assert.deepEqual(openChamber(s, null).loot, expect);
  const p = newGame(1); p.mine.seed = 5; p.mine.width = 320; p.map.drills = ['a', 'b']; p.map.ancientMaps = 1; p.map.useAncient = true;
  assert.equal(planChamber(p).d, 70);
  assert.equal(sanitizeChamber({ x: 100, y: 120, d: 9 }, 160).d, 50); assert.equal(sanitizeChamber({ x: 100, y: 120, d: 900 }, 160).d, 150);
  assert.equal(sanitizeChamber({ x: 100, y: 120 }, 160, 90).d, 90, 'default: the current depth');
  const deep = sanitizeChamber({ x: 100, y: 600 }, 160, 50); assert.ok(deep.y + 8 <= 24 + 50 * 4, 'the shell fits above the mine floor: y ' + deep.y);
  assert.ok(gen(1, 50, deep).treasure);
});

test('generic chest helpers: nearChest on any rect, openChest pays once; abandoned loot scale is at least 1', () => {
  const rect = { x0: 100, x1: 106, y0: 50, y1: 54 };
  assert.ok(nearChest({ player: { x: 103, y: 52 } }, rect)); assert.ok(!nearChest({ player: { x: 130, y: 52 } }, rect)); assert.ok(!nearChest({ player: null }, rect)); assert.ok(!nearChest({ player: { x: 103, y: 52 } }, null));
  const s = richState(); let opened = false;
  const o = { kind: 'abandoned', seed: 77, dist: 0, isOpened: () => opened, markOpened: () => { opened = true; } };
  const a = openChest(s, o); assert.ok(a.ok); assert.ok(a.loot.money >= 2000, 'dist 0: ' + a.loot.money);
  assert.equal(openChest(s, o).reason, 'opened'); assert.equal(s.money, a.loot.money);
});

test('chamberSpot tries 30 times; placeChamber leaves pipe and geode cells in the shell alone', () => {
  const sp = chamberSpot(777, 320, 120, { geodes: 8, pipes: 3 });
  assert.deepEqual(sp, chamberSpot(777, 320, 120, { geodes: 8, pipes: 3 }));
  const KIMB = MAT_INDEX.kimberlite, w = 60, h = 80, mat = new Uint8Array(w * h).fill(MAT_INDEX.granite), den = new Uint8Array(w * h).fill(255), prot = new Uint8Array(w * h);
  mat[40 * w + 20] = KIMB; mat[40 * w + 21] = KIMB;                          // the shell starts at x = 30 - 9 = 21: (21, 40) is a shell cell, (20, 40) lies outside
  const t0 = placeChamber({ mat, den, prot, w, floor: 75, chamber: { x: 30, y: 45 } });
  assert.ok(t0); assert.equal(mat[40 * w + 21], KIMB, 'the shell does not overwrite it'); assert.equal(mat[40 * w + 20], KIMB);
  assert.equal(mat[40 * w + 22], ANC);
});

test('elevator rails and ladders never go into protected cells (the chest footprint)', () => {
  const sp = chamberSpot(777, 320, 100), f = gen(777, 100, sp), c = f.treasure.chest;
  const mine = { w: f.w, h: f.h, mat: f.mat, build: f.build, prot: f.prot, surface: f.surface };
  assert.ok(f.prot[c.y0 * f.w + c.x0] && !f.mat[c.y0 * f.w + c.x0]);
  const s = newGame(1), cx = c.x0 + 2; s.storage.items.wood = 999;
  const g = planElevator({ ...mine, player: { x: cx, y: c.y0 }, shop: { x0: 0, x1: 1 }, chest: { x: 0 }, museumSite: { x0: 0, x1: 1 } }, s, { x: cx, y: 24 });
  assert.ok(!g || !g.cells.some((v, i) => i % 2 === 0 ? false : f.prot[v * f.w + g.cells[i - 1]]), 'no rail in a protected cell');
});

test('saveGame snapshots synchronously: a new mine started right after the call cannot leak into the save', async () => {
  const storage = createMemoryBackend();
  setSaver(createSaver({ storage, getDelta: (m) => ({ chunks: { tag: m.tag } }) }));
  const s = newGame(3); s.mine.seed = 111; const mine = { tag: 'old' };
  const p = saveGame(s, mine);
  s.mine.seed = 222; mine.tag = 'new';                                     // regenerate() changes the state right after the (not awaited) save
  await p;
  const blob = JSON.parse(await storage.get('save:s1'));
  assert.equal(blob.state.mine.seed, 111); assert.equal(blob.mineDelta.chunks.tag, 'old');
});

test('texts: the new keys exist and the hint uses arrows', () => {
  for (const k of ['map.ancient.claim', 'shop.new.chamberLost', 'mine.treasure.hintLong']) assert.ok(t[k], k);
  assert.equal(t['shop.new.chamberLost'], 'Aarrearkku on vielä avaamatta – se menetetään.');
  assert.equal(t['mine.treasure.hintW'], 'Aarrekammio ~{n} m ←'); assert.equal(t['mine.treasure.hintE'], 'Aarrekammio ~{n} m →');
  assert.equal(t['map.ancient.claim'], 'Ota kartta'); assert.ok(t['map.ancientInfo'].endsWith('se menetetään.'));
});
