import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { hexAt, hexAtBase, biomeAt, biomeSites } from '../js/map/model/mapgen.js';
import { hexAt as oldHexAt } from './fixtures/mapgen-v6.js';
import { within, distance, key } from '../js/map/model/hex.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { BIOME_SITE_RANGE, DEPOSIT_MATS_BIOME } from '../js/map/data/discoveries.js';
import { claim, claimBiome, biomeChoices, setNextBiome, nextBiomeOf, biomePreview, unlockedFor, activeClaims } from '../js/map/model/claims.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { generate } from '../js/mine/model/gen.js';

const SEEDS = [12345, 777, 4242];
const R = 36;   // ~3 900 hexes per seed

test('phase 2 keeps every existing terrain and discovery (3 seeds, ~11 700 hexes)', () => {
  let n = 0, hadDisc = 0, added = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, R)) {
    const o = oldHexAt(seed, h.q, h.r), b = hexAtBase(seed, h.q, h.r), nw = hexAt(seed, h.q, h.r);
    assert.deepEqual(b, o);
    assert.equal(nw.terrain, o.terrain); assert.equal(nw.passable, o.passable);
    if (o.disc) { assert.deepEqual(nw.disc, o.disc); hadDisc++; } else if (nw.disc) { added++; assert.ok(o.passable); }
    n++;
  }
  assert.ok(n > 11000 && hadDisc > 500 && added > 100);
});

test('biome overlay: home inside distance 6, all three biomes appear, deterministic', () => {
  const seen = {};
  for (const seed of SEEDS) for (const h of within(0, 0, 30)) {
    const b = biomeAt(seed, h.q, h.r);
    assert.equal(b, biomeAt(seed, h.q, h.r));
    if (distance(h, { q: 0, r: 0 }) < 6) assert.equal(b, 'home');
    seen[b] = (seen[b] || 0) + 1;
  }
  for (const id of ['home', 'bog', 'karst', 'desert']) assert.ok(seen[id] > 100, id);
});

test('every biome site is guaranteed: right distance, empty before, reachable, inside its biome', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = biomeSites(seed);
    for (const id of ['bog', 'karst', 'desert']) {
      assert.ok(s[id], 'seed ' + seed + ' ' + id);
      const d = distance(s[id], { q: 0, r: 0 }), [lo, hi] = BIOME_SITE_RANGE[id];
      assert.ok(d >= lo && d <= hi, id + ' d=' + d);
      assert.equal(oldHexAt(seed, s[id].q, s[id].r).disc, null);
      assert.deepEqual(hexAt(seed, s[id].q, s[id].r).disc, { type: 'biome', biome: id });
      assert.equal(biomeAt(seed, s[id].q, s[id].r), id);
      assert.ok(path(seed, { q: 0, r: 0 }, s[id]).length >= d, 'reachable ' + id + ' seed ' + seed);
    }
  }
});

test('biome deposits only in their biome and ring; lead/zinc anywhere on empty hexes', () => {
  const seen = new Set(); let lz = 0, lzHome = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, R)) {
    const x = hexAt(seed, h.q, h.r), o = oldHexAt(seed, h.q, h.r), d = distance(h, { q: 0, r: 0 });
    if (o.disc || !x.disc || x.disc.type !== 'deposit') continue;
    const name = MATERIALS[x.disc.mat].id;
    if (name === 'lead' || name === 'zinc') { lz++; if (x.biome === 'home') lzHome++; assert.ok(d >= 3); continue; }
    const e = DEPOSIT_MATS_BIOME[x.biome].find((v) => v.mat === name);
    assert.ok(e && d >= e.minD, name + ' in ' + x.biome + ' d=' + d);
    seen.add(name);
  }
  assert.ok(lz > 30 && lzHome > 10);
  for (const m of ['amber', 'marble', 'fossil']) assert.ok(seen.has(m), m);
  for (const m of ['bogoak', 'opal']) for (const seed of SEEDS) for (const h of within(0, 0, R)) {
    const x = hexAt(seed, h.q, h.r);
    if (x.disc && x.disc.type === 'deposit' && MATERIALS[x.disc.mat].id === m) assert.ok(distance(h, { q: 0, r: 0 }) > 12);
  }
});

const mk = (seed) => { const s = newGame(seed); s.player.steps = 500; return s; };

test('claimBiome: must stand on the site, no double claim, unlocks the selector', () => {
  const s = mk(12345), site = biomeSites(12345).bog;
  assert.deepEqual(claimBiome(s, site.q, site.r), { ok: false, reason: 'notHere' });
  s.map.pos = { ...site };
  assert.deepEqual(claimBiome(s, site.q, site.r), { ok: true, biome: 'bog' });
  assert.deepEqual(s.map.biomes, ['bog']);
  assert.equal(claimBiome(s, site.q, site.r).reason, 'claimed');
  s.map.pos = { q: 0, r: 0 };
  assert.equal(claimBiome(s, site.q, site.r).reason, 'notHere');
  const k = biomeSites(12345).karst; s.map.pos = { ...k };
  assert.equal(claimBiome(s, k.q, k.r).biome, 'karst');
  assert.deepEqual(biomeChoices(s), ['home', 'bog', 'karst']);
});

test('walking onto a biome site emits one event until it is claimed', () => {
  const s = mk(12345), site = biomeSites(12345).bog;
  const p = path(12345, { q: 0, r: 0 }, site);
  let ev = [];
  for (const h of p) ev = stepTo(s, h);
  assert.deepEqual(ev.map((e) => e.type), ['biome']);
  assert.equal(ev[0].biome, 'bog');
  claimBiome(s, site.q, site.r);
  s.map.pos = { q: 0, r: 0 };
  const back = path(12345, { q: 0, r: 0 }, site); let ev2 = [];
  for (const h of back) ev2 = stepTo(s, h);
  assert.deepEqual(ev2, []);
});

test('selector only offers claimed biomes and keeps the pick in state.map.nextBiome', () => {
  const s = mk(5);
  assert.deepEqual(biomeChoices(s), ['home']);
  assert.equal(setNextBiome(s, 'desert'), false);
  assert.equal(setNextBiome(s, 'constructor'), false);
  assert.equal(nextBiomeOf(s), 'home');
  s.map.biomes = ['desert'];
  assert.equal(setNextBiome(s, 'desert'), true);
  assert.equal(s.map.nextBiome, 'desert');
  s.map.biomes = []; s.map.nextBiome = 'desert';       // a pick that is no longer claimed falls back to home
  assert.equal(nextBiomeOf(s), 'home');
});

test('preview: only claimed, switched-on minerals that fit the biome; biome mats gate on claims', () => {
  const s = mk(5);
  s.map.biomes = ['bog', 'karst'];
  s.map.claims = [{ q: 1, r: 1, mat: MAT_INDEX.amber, w: 1 }, { q: 2, r: 2, mat: MAT_INDEX.marble, w: 1 }, { q: 3, r: 3, mat: MAT_INDEX.lead, w: 1 }];
  const bog = biomePreview(s, 'bog'), karst = biomePreview(s, 'karst'), home = biomePreview(s, 'home');
  assert.deepEqual(bog.mats, [MAT_INDEX.amber, MAT_INDEX.lead].sort((a, b) => a - b));
  assert.deepEqual(karst.mats, [MAT_INDEX.marble, MAT_INDEX.lead].sort((a, b) => a - b));
  assert.deepEqual(home.mats, [MAT_INDEX.lead]);
  assert.equal(bog.locked, 1); assert.equal(bog.total, 2);
  s.map.off = [MAT_INDEX.amber];
  assert.deepEqual(biomePreview(s, 'bog').mats, [MAT_INDEX.lead]);
});

test('amber appears in a bog mine only after an amber deposit is claimed (map claim -> unlocked -> generator)', () => {
  const s = mk(9);
  const count = (unlocked, biome) => { const g = generate({ seed: 31, w: 160, h: 240, unlocked, biome, genVersion: 4 }); let n = 0; for (const m of g.mat) if (m === MAT_INDEX.amber) n++; return n; };
  assert.equal(count(unlockedFor(activeClaims(s)), 'bog'), 0);
  s.map.claims.push({ q: 1, r: 1, mat: MAT_INDEX.amber, w: 1 });
  assert.ok(count(unlockedFor(activeClaims(s)), 'bog') > 0);
  assert.equal(count(unlockedFor(activeClaims(s)), 'home'), 0);
});

test('claiming a biome deposit works like any deposit', () => {
  const seed = 12345;
  for (const h of within(0, 0, 30)) {
    const x = hexAt(seed, h.q, h.r);
    if (x.disc && x.disc.type === 'deposit' && MATERIALS[x.disc.mat].id === 'amber') {
      const s = mk(seed); s.map.pos = { q: h.q, r: h.r };
      assert.equal(claim(s, h.q, h.r).ok, true);
      assert.ok(unlockedFor(s.map.claims).includes(MAT_INDEX.amber));
      return;
    }
  }
  assert.fail('no amber deposit within 30');
});

test('save v8: new games have biomes, v7 saves migrate, bad data is sanitised', () => {
  assert.equal(SAVE_VERSION, 21);
  assert.deepEqual(newGame(1).map.biomes, []);
  const old = newGame(3); old.v = 7; delete old.map.biomes; old.map.nextBiome = 'bog';
  const m = migrate({ v: 7, state: old });
  assert.deepEqual(m.map.biomes, []); assert.equal(m.map.nextBiome, undefined); assert.equal(m.v, 21);
  const bad = newGame(3); bad.map.biomes = ['bog', 'bog', 'home', 'constructor', 7, 'karst']; bad.map.nextBiome = 'karst';
  const o = migrate({ v: 8, state: bad });
  assert.deepEqual(o.map.biomes, ['bog', 'karst']); assert.equal(o.map.nextBiome, undefined);
  const bad2 = newGame(3); bad2.map.biomes = 'x'; bad2.map.nextBiome = 'desert';
  const o2 = migrate({ v: 8, state: bad2 });
  assert.deepEqual(o2.map.biomes, []); assert.equal(o2.map.nextBiome, undefined);
});
