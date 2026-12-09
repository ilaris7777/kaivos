// Phase 4 chunk 2: the volcanic biome (mine generator, map overlay, site, deposits, picker data) and the blast loot filler fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, matBiome } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, biomeOf, sanitizeBiome } from '../js/mine/data/biomes.js';
import { generate, heightFor, needsUnlock, SURFACE_ROW } from '../js/mine/model/gen.js';
import { initChunks, sandStep } from '../js/mine/model/sand.js';
import { explode } from '../js/mine/model/blast.js';
import { hexAt, hexAtV2, biomeAt, volcanicSite, allBiomeSites, biomeSites } from '../js/map/model/mapgen.js';
import { hexAt as frozenHexAt, biomeSites as frozenSites } from './fixtures/mapgen-v13.js';
import { within, distance } from '../js/map/model/hex.js';
import { path } from '../js/map/model/travel.js';
import { BIOME_SITE_RANGE, VOLCANIC_MIN_D, DEPOSIT_MATS_BIOME } from '../js/map/data/discoveries.js';
import { unlockedForMine, biomeChoices, setNextBiome, claimBiome, biomePreview, matInBiome, levelSummary } from '../js/map/model/claims.js';
import { MAT_CODE } from '../js/map/data/codes.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { HOT_TOP } from '../js/mine/data/biomes.js';
import { scan } from '../js/mine/model/scanner.js';
import { isMineralMat } from '../js/mine/model/aimassist.js';
import * as Mu from '../js/shop/model/museum.js';
import * as M from '../js/shop/model/market.js';
import t from '../js/shared/text/fi.js';

const idx = (k) => MAT_INDEX[k];
const depthM = (f, i) => ((i / f.w | 0) - f.surface[i % f.w]) / 4;
const SEEDS = [12345, 777, 4242];

test('volcanic biome data: layers, veins, hosts, sideways caves, hot 75, dead trees, Finnish name', () => {
  const b = BIOMES.volcanic;
  assert.deepEqual(BIOME_IDS, ['home', 'bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']);
  assert.equal(biomeOf('volcanic'), b); assert.equal(sanitizeBiome('volcanic'), 'volcanic');
  assert.equal(b.hot, 75); assert.ok(b.hot < HOT_TOP); for (const id of ['home', 'bog', 'karst', 'desert']) assert.equal(BIOMES[id].hot, undefined);
  assert.deepEqual(b.layers.map((l) => l.id), ['soil', 'ash', 'basalt', 'granite']);
  assert.deepEqual(b.veins, { chalcedony: { from: 20 }, obsidian: { from: 40 }, ember: { from: 75 } });
  assert.deepEqual(b.hosts, { chalcedony: ['basalt'], obsidian: ['basalt'] });
  assert.equal(b.caves.from, 16); assert.equal(b.caves.sx, 2); assert.ok(b.stable);
  assert.ok(b.trees[0] >= 1 && b.trees[0] + b.trees[1] - 1 <= 2); assert.deepEqual(b.plants, ['deadtree']);
  assert.equal(t['mine.biome.volcanic'], 'Tulivuori'); assert.ok(t['map.biome.volcanic'] && t['biome.desc.volcanic']);
});

test('volcanic mine: layers by depth, obsidian only here, chalcedony 20 m+, ember 75 m+ (free), nothing leaks into other biomes', () => {
  const tot = {};
  for (const seed of [31, 77, 123, 5151]) {
    const f = generate({ genVersion: 5, seed, w: 160, h: heightFor(150), biome: 'volcanic' });
    assert.equal(f.biome, 'volcanic');
    for (let i = 0; i < f.mat.length; i++) {
      const m = f.mat[i]; if (!m) continue;
      const id = MATERIALS[m].id, d = depthM(f, i); tot[id] = (tot[id] || 0) + 1;
      if (id === 'ash') assert.ok(d < 15.7, 'ash ' + d);
      if (id === 'basalt') assert.ok(d >= 7.4, 'basalt ' + d);
      if (id === 'chalcedony') assert.ok(d >= 19.9, 'chalcedony ' + d);
      if (id === 'obsidian') assert.ok(d >= 39.9, 'obsidian ' + d);
      if (id === 'ember') assert.ok(d >= 74.9, 'ember ' + d);
      if (id === 'granite') assert.ok(d >= 59.4, 'granite ' + d);
      if (['limestone', 'sand', 'clay', 'gravel'].includes(id)) assert.fail(id + ' is not in the volcanic mine ' + d);
    }
  }
  for (const k of ['ash', 'basalt', 'chalcedony', 'obsidian', 'ember', 'granite', 'soil']) assert.ok(tot[k] > 20, k + ' ' + tot[k]);
  // obsidian and chalcedony nowhere else
  for (const biome of ['home', 'bog', 'karst', 'desert']) {
    const f = generate({ genVersion: 5, seed: 77, w: 160, h: heightFor(150), biome });
    for (let i = 0; i < f.mat.length; i++) assert.ok(f.mat[i] !== idx('obsidian') && f.mat[i] !== idx('chalcedony') && f.mat[i] !== idx('ash'), biome);
  }
});

test('obsidian and chalcedony need their unlock; ember does not; older generator versions ignore the biome', () => {
  const none = generate({ genVersion: 5, seed: 77, h: heightFor(150), biome: 'volcanic', unlocked: [] });
  assert.equal(none.mat.includes(idx('obsidian')), false); assert.equal(none.mat.includes(idx('chalcedony')), false);
  assert.ok(none.mat.includes(idx('ember')), 'ember is free');
  assert.ok(none.mat.includes(idx('ash')) && none.mat.includes(idx('basalt')));
  const obs = generate({ genVersion: 5, seed: 77, h: heightFor(150), biome: 'volcanic', unlocked: [idx('obsidian')] });
  assert.ok(obs.mat.includes(idx('obsidian'))); assert.equal(obs.mat.includes(idx('chalcedony')), false);
  assert.equal(needsUnlock(idx('obsidian')), true); assert.equal(needsUnlock(idx('ember')), false);
  for (const gv of [2, 3, 4]) { const f = generate({ genVersion: 5, seed: 77, h: heightFor(100), biome: 'volcanic', genVersion: gv }); assert.equal(f.biome, 'home'); assert.equal(f.mat.some((m) => m >= 34), false); }
});

test('volcanic mine is deterministic and a deeper mine keeps its upper part', () => {
  const a = generate({ genVersion: 5, seed: 9, h: heightFor(110), biome: 'volcanic' }), b = generate({ genVersion: 5, seed: 9, h: heightFor(110), biome: 'volcanic' }), c = generate({ genVersion: 5, seed: 9, h: heightFor(150), biome: 'volcanic' });
  assert.deepEqual([...a.mat], [...b.mat]);
  const lim = SURFACE_ROW + 4 * 100 + 6;
  for (let y = 0; y < lim; y++) for (let x = 0; x < 160; x++) assert.equal(a.mat[y * 160 + x], c.mat[y * 160 + x]);
});

test('volcanic caves are lava tubes: wider than tall (x-scale 2)', () => {
  const run = (biome) => {       // mean length of horizontal vs vertical runs of air below 30 m
    const f = generate({ genVersion: 5, seed: 4, w: 160, h: heightFor(80), biome }); let hr = 0, hn = 0, vr = 0, vn = 0, n = 0;
    const y0 = SURFACE_ROW + 4 * 30, air = (x, y) => !f.mat[y * f.w + x];
    for (let y = y0; y < f.h - 10; y++) for (let x = 3, run = 0; x <= f.w - 3; x++) { if (x < f.w - 3 && air(x, y)) { run++; n++; } else if (run) { hr += run; hn++; run = 0; } }
    for (let x = 3; x < f.w - 3; x++) for (let y = y0, run = 0; y <= f.h - 10; y++) { if (y < f.h - 10 && air(x, y)) run++; else if (run) { vr += run; vn++; run = 0; } }
    return { n, ratio: (hr / hn) / (vr / vn) };
  };
  const v = run('volcanic'), h = run('home');
  assert.ok(v.n > 200, 'caves exist ' + v.n); assert.ok(v.ratio > h.ratio * 1.1, 'stretched ' + v.ratio + ' vs ' + h.ratio);
});

test('the first sand tick does not move volcanic ash (or anything else)', () => {
  for (const seed of [1, 2, 3]) {
    const f = generate({ genVersion: 5, seed, w: 160, h: heightFor(50), biome: 'volcanic' });
    const mine = { ...f, boosts: {}, charges: [] }; initChunks(mine);
    for (let k = 0; k < mine.dirtyChunk.length; k++) { /* all chunks awake */ }
    const before = f.mat.slice();
    for (let n = 0; n < 3; n++) sandStep(mine, 1e9);
    assert.deepEqual([...mine.mat], [...before], 'seed ' + seed);
  }
});

test('trees slot: 1-2 dead trees with the deadtree plant kind', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) { const f = generate({ genVersion: 5, seed, biome: 'volcanic' }); assert.ok(f.trees.length >= 1 && f.trees.length <= 2, 'n=' + f.trees.length); for (const tr of f.trees) assert.equal(tr.kind, 'deadtree'); }
});

// ---------- map ----------
test('FROZEN: every hex the phase-2 map gave keeps its terrain, passability and discovery; bog/karst/desert tints never change (3 seeds x ~20k hexes)', () => {
  let n = 0, vol = 0, newDisc = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 58)) {
    const o = frozenHexAt(seed, h.q, h.r), x = hexAt(seed, h.q, h.r); n++;
    assert.equal(x.terrain, o.terrain); assert.equal(x.passable, o.passable);
    if (o.disc) assert.deepEqual(x.disc, o.disc, `find moved at ${seed} ${h.q},${h.r}`);
    else if (x.disc) { newDisc++; assert.equal(x.biome, 'volcanic', 'new finds only in volcanic regions'); }
    if (o.biome !== 'home') assert.equal(x.biome, o.biome, 'tint moved');
    else { assert.ok(x.biome === 'home' || x.biome === 'volcanic'); if (x.biome === 'volcanic') { vol++; assert.ok(distance(h, { q: 0, r: 0 }) >= VOLCANIC_MIN_D); } }
    assert.deepEqual(hexAtV2(seed, h.q, h.r), o, 'hexAtV2 is the frozen phase-2 hex');
  }
  assert.ok(n > 20000 && vol > 400 && newDisc > 20, `n=${n} volcanic=${vol} new finds=${newDisc}`);
  for (const seed of [1, 2, 3, 4, 5]) assert.deepEqual(biomeSites(seed), frozenSites(seed), 'the shared (desert) site did not move');
});

test('the guaranteed volcanic site: distance 18-24, reachable, no earlier find, its own region, only home-tinted hexes carved', () => {
  const [lo, hi] = BIOME_SITE_RANGE.volcanic;
  for (let seed = 1; seed <= 60; seed++) {
    const s = volcanicSite(seed); assert.ok(s, 'seed ' + seed);
    const d = distance(s, { q: 0, r: 0 }); assert.ok(d >= lo && d <= hi, 'd=' + d);
    assert.equal(frozenHexAt(seed, s.q, s.r).disc, null, 'no earlier find on the site');
    assert.deepEqual(hexAt(seed, s.q, s.r).disc, { type: 'biome', biome: 'volcanic' });
    assert.equal(biomeAt(seed, s.q, s.r), 'volcanic'); assert.equal(frozenHexAt(seed, s.q, s.r).biome, 'home', 'site sits on an untinted hex');
    assert.ok(path(seed, { q: 0, r: 0 }, s).length >= d, 'reachable via travel.path seed ' + seed);
    assert.equal(allBiomeSites(seed).volcanic.q, s.q);
    for (const h of within(s.q, s.r, 2)) if (frozenHexAt(seed, h.q, h.r).biome === 'home') assert.equal(biomeAt(seed, h.q, h.r), 'volcanic');
  }
});

test('volcanic deposits: chalcedony (minD 14) and obsidian (minD 18) only inside volcanic regions, on hexes that had no find', () => {
  const seen = {}; let inside = 0, total = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 60)) {
    const x = hexAt(seed, h.q, h.r), o = frozenHexAt(seed, h.q, h.r), d = distance(h, { q: 0, r: 0 });
    if (x.biome !== 'volcanic' || o.disc || !x.disc || x.disc.type !== 'deposit') continue;
    const name = MATERIALS[x.disc.mat].id; seen[name] = (seen[name] || 0) + 1;
    assert.ok(name === 'chalcedony' || name === 'obsidian', name);
    assert.ok(d >= DEPOSIT_MATS_BIOME.volcanic.find((e) => e.mat === name).minD, name + ' at d=' + d);
    assert.ok(x.passable);
  }
  assert.ok(seen.chalcedony > 10 && seen.obsidian > 2, JSON.stringify(seen));
  // elsewhere obsidian / chalcedony never appear as map deposits
  for (const seed of SEEDS) for (const h of within(0, 0, 40)) { const x = hexAt(seed, h.q, h.r); if (x.biome !== 'volcanic' && x.disc && x.disc.type === 'deposit') assert.ok(![idx('obsidian'), idx('chalcedony')].includes(x.disc.mat)); }
  void inside; void total;
});

test('claims: obsidian / chalcedony unlock only for volcanic mines; the biome appears in the picker after claiming the site', () => {
  const s = newGame(5); const claims = [{ q: 1, r: 1, mat: idx('obsidian'), w: 2.5 }, { q: 2, r: 1, mat: idx('chalcedony'), w: 2.5 }, { q: 3, r: 1, mat: idx('silver'), w: 1 }];
  assert.deepEqual(unlockedForMine(claims, 'volcanic'), [idx('silver'), idx('chalcedony'), idx('obsidian')].sort((a, b) => a - b));
  assert.deepEqual(unlockedForMine(claims, 'home'), [idx('silver')]);
  assert.equal(matBiome(MATERIALS[idx('chalcedony')]), 'volcanic'); assert.equal(matInBiome(idx('chalcedony'), 'bog'), false); assert.equal(matInBiome(idx('ember'), 'home'), true);
  assert.deepEqual(biomeChoices(s), ['home']); assert.equal(setNextBiome(s, 'volcanic'), false);
  const site = volcanicSite(5); s.map.pos = { ...site };
  assert.deepEqual(claimBiome(s, site.q, site.r), { ok: true, biome: 'volcanic' });
  assert.deepEqual(biomeChoices(s), ['home', 'volcanic']); assert.equal(setNextBiome(s, 'volcanic'), true);
  const pv = biomePreview(s, 'volcanic'); assert.equal(pv.total, 2); assert.equal(pv.locked, 2);   // obsidian + chalcedony still locked
  s.map.claims.push(...claims.slice(0, 2)); const pv2 = biomePreview(s, 'volcanic'); assert.equal(pv2.locked, 0); assert.equal(pv2.mats.length, 2);
  assert.deepEqual(levelSummary(s).map((r) => [r.mat === idx('obsidian'), r.inMine]).every(([, im]) => im === false), true);
  // a saved game with the volcanic biome claimed keeps it (migration sanitizer accepts it)
  s.mine.biome = 'volcanic';
  const back = migrate(JSON.parse(JSON.stringify(s))); assert.equal(back.mine.biome, 'volcanic'); assert.deepEqual(back.map.biomes, ['volcanic']); assert.equal(back.map.nextBiome, undefined);
});

test('new minerals are picked up by the generic systems: codes, museum, market, scanner, aim assist', () => {
  for (const k of ['chalcedony', 'obsidian', 'ember', 'ash', 'basalt']) assert.ok(MAT_CODE[k], k);
  for (const k of ['chalcedony', 'obsidian', 'ember']) { assert.ok(Mu.SPECIMENS.includes(idx(k)), 'museum ' + k); assert.ok(M.SELLABLE.includes(idx(k)), 'market ' + k); assert.ok(isMineralMat(idx(k)), 'aim ' + k); }
  assert.equal(isMineralMat(idx('ash')), false); assert.equal(isMineralMat(idx('basalt')), false);
  // obsidian is a museum specimen of a volcanic mine and "known" once the biome was visited
  const s = newGame(3); assert.equal(Mu.isKnown(s, idx('obsidian')), false);
  s.map.claims.push({ q: 1, r: 1, mat: idx('obsidian'), w: 2.5 }); assert.equal(Mu.isKnown(s, idx('obsidian')), true);
  assert.equal(Mu.isKnown(newGame(3), idx('ash')), false); const sv = newGame(3); sv.mine.biome = 'volcanic'; assert.equal(Mu.isKnown(sv, idx('ash')), false, 'phase 4: unknown until seen'); Mu.markSeen(sv, idx('ash')); assert.equal(Mu.isKnown(sv, idx('ash')), true);
  // the scanner marks obsidian / ember in a volcanic mine and never basalt or ash
  const f = generate({ genVersion: 5, seed: 31, w: 160, h: heightFor(110), biome: 'volcanic' }); const mine = { ...f, boosts: {} };
  const found = new Set();
  for (let y = SURFACE_ROW + 100; y < f.h - 20; y += 20) for (let x = 20; x < f.w - 20; x += 40) for (const mk of scan(mine, x, y)) found.add(MATERIALS[mk.mat].id);
  for (const id of found) assert.ok(!['basalt', 'ash'].includes(id), id);
  assert.ok(found.has('ember') || found.has('obsidian') || found.has('chalcedony'), [...found].join());
});

// ---------- blast loot excludes filler ----------
test('blast: kimberlite (filler 5 $) is never loot; ore still is', () => {
  const w = 200, h = 240, surf = 20, base = surf + 4 * 40 + 6, G = idx('granite');
  const mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
  for (let y = base - 14; y < base; y++) for (let x = 0; x < 60; x++) mat[y * w + x] = 0;
  for (let y = base - 14; y < base; y++) for (let x = 60; x < 66; x++) mat[y * w + x] = y % 2 ? idx('kimberlite') : idx('gold');
  const mine = { w, h, seed: 5, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(surf), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: 56, y: base, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, base };
  initChunks(mine);
  const s = newGame(1); s.player.owned = ['dynamite']; s.storage.items.dynamite = 5;
  explode(mine, s, { x: 58, y: base - 5, fuse: 1 });
  assert.equal(s.backpack.items[idx('kimberlite')] || 0, 0, 'kimberlite is not loot');
  assert.ok((s.backpack.items[idx('gold')] || 0) > 0, 'gold is loot');
});

test('the volcanic site exists, is reachable and sits on an untinted hex for many seeds (200)', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const s = volcanicSite(seed); assert.ok(s, 'seed ' + seed);
    assert.equal(frozenHexAt(seed, s.q, s.r).biome, 'home', 'untinted site seed ' + seed);
    assert.ok(path(seed, { q: 0, r: 0 }, s).length >= 1);
  }
});

import { BIOMES as ALLB } from '../js/mine/data/biomes.js';
import uiText from '../js/shared/text/fi-ui.js';
test('every plant kind in biomes has a Finnish ui.hover.* name', () => {
  const kinds = new Set(['tree']);
  for (const b of Object.values(ALLB)) for (const k of b.plants || []) kinds.add(k);
  assert.ok(kinds.has('deadtree'));
  for (const k of kinds) assert.ok(uiText['ui.hover.' + k], 'ui.hover.' + k);
  assert.equal(uiText['ui.hover.deadtree'], 'Kuollut puu');
});
