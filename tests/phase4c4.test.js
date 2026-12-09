// Phase 4 chunk 4: geodes and kimberlite pipes (pinned per-mine features), the special map finds (geode field, kimberlite pipe), claims and save v15.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { generate, heightFor, checksum, SURFACE_ROW, BEDROCK_ROWS } from '../js/mine/model/gen.js';
import { geodeSpecs, pipeSpecs } from '../js/mine/model/features.js';
import { FEATURES } from '../js/mine/data/features.js';
import { hexAt, hexAtFull, specialSites, volcanicSite, biomeAt } from '../js/map/model/mapgen.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { hexAt as frozenV6 } from './fixtures/mapgen-v6.js';
import { within, distance } from '../js/map/model/hex.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { SPECIAL_MIN_D, SPECIAL_GEODE_GUARANTEE, SPECIAL_PIPE_NEAR } from '../js/map/data/discoveries.js';
import { claimSpecial, featuresFor, geodesFor, pipesFor, toggleSpecial, toggleMat, isMatOn, activeClaims, specialSummary, isSpecialOn } from '../js/map/model/claims.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { SPECIAL_CODE } from '../js/map/data/codes.js';
import t from '../js/shared/text/fi.js';

const idx = (k) => MAT_INDEX[k];
const SEEDS = [12345, 777, 4242];
const gen = (seed, depth, features, extra = {}) => generate({ genVersion: 5, seed, w: 320, h: heightFor(depth), features, ...extra });
const cells = (f, id) => { const out = []; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === idx(id)) out.push(i); return out; };
const depthOf = (f, i) => ((i / f.w | 0) - f.surface[i % f.w]) / 4;

test('no features (or zero counts) is byte-identical to the plain v5 mine', () => {
  for (const seed of SEEDS) for (const biome of ['home', 'volcanic']) {
    const a = gen(seed, 100, undefined, { biome }), b = gen(seed, 100, { geodes: 0, pipes: 0 }, { biome }), c = gen(seed, 100, null, { biome });
    assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.mat), checksum(c.mat)); assert.equal(checksum(a.den), checksum(b.den));
    assert.equal(cells(a, 'kimberlite').length, 0, 'kimberlite only exists inside pipes');
    assert.equal(cells(a, 'diamond').length, 0);
  }
  // the features are ignored below genVersion 5
  const o = generate({ genVersion: 5, seed: 3, w: 160, h: heightFor(60), genVersion: 4, features: { geodes: 5, pipes: 2 } }), p = generate({ genVersion: 5, seed: 3, w: 160, h: heightFor(60), genVersion: 4 });
  assert.equal(checksum(o.mat), checksum(p.mat));
});

test('determinism: same seed and features give the same field; features only change cells near the structures', () => {
  const f = { geodes: 5, pipes: 2 };
  const a = gen(4242, 150, f), b = gen(4242, 150, f), plain = gen(4242, 150);
  assert.equal(checksum(a.mat), checksum(b.mat));
  assert.notEqual(checksum(a.mat), checksum(plain.mat));
  let changed = 0; for (let i = 0; i < a.mat.length; i++) if (a.mat[i] !== plain.mat[i]) changed++;
  assert.ok(changed > 500 && changed < a.mat.length * 0.2, 'changed ' + changed);
  assert.equal(checksum(gen(4242, 150, { geodes: 5, pipes: 2 }).mat), checksum(a.mat), 'a fresh copy of the pinned counts reproduces it');
});

test('deepening stability: a 60 m mine and the same mine deepened to 150 m share every upper cell; the structures sit over the full range', () => {
  for (const seed of SEEDS) {
    const f = { geodes: 8, pipes: 2 }, a = gen(seed, 60, f), b = gen(seed, 150, f), w = a.w;
    const rows = a.h - BEDROCK_ROWS - 8;       // granular settling right above the floor may differ
    for (let i = 0; i < rows * w; i++) { assert.equal(a.mat[i], b.mat[i], 'cell ' + i); assert.equal(a.den[i], b.den[i]); }
    // placement lists do not depend on h
    assert.deepEqual(geodeSpecs(seed, w, 8, pipeSpecs(seed, w, 2)), geodeSpecs(seed, w, 8, pipeSpecs(seed, w, 2)));
    // a deeper mine reveals more of them
    assert.ok(cells(b, 'kimberlite').length > cells(a, 'kimberlite').length);
    assert.ok(cells(b, 'diamond').length >= cells(a, 'diamond').length);
  }
});

test('geode: hollow chalcedony shell with a crystal lining that matches the depth range; caps at 8; first geodes are shallow', () => {
  for (const seed of SEEDS) {
    const specs = geodeSpecs(seed, 320, 8, []);
    assert.equal(specs.length, 8);
    for (const g of specs) {
      const l = FEATURES.LINING.find((x) => x.id === g.lining);
      assert.ok(g.depthM >= l.from && g.depthM <= l.to, `${g.lining} at ${g.depthM}`);
      assert.ok(g.depthM >= 16 && g.depthM <= 125);
      assert.ok(g.cx - g.rx >= 8 && g.cx + g.rx <= 320 - 8, 'edge clearance');
    }
    assert.ok(specs.slice(0, 3).filter((g) => g.depthM < 50).length >= 1, 'a 50 m mine shows at least one of the first three');
    for (let i = 0; i < specs.length; i++) for (let j = i + 1; j < specs.length; j++) assert.ok(Math.hypot(specs[i].cx - specs[j].cx, specs[i].cy - specs[j].cy) > 8, 'geodes do not overlap');
    const f = gen(seed, 150, { geodes: 20, pipes: 0 });                     // more than the cap asked for
    const sh = cells(f, 'chalcedony');
    assert.ok(sh.length > 0);
    const f8 = gen(seed, 150, { geodes: 8, pipes: 0 });
    assert.equal(checksum(f.mat), checksum(f8.mat), 'counts are capped at 8');
    // every geode: a hollow with a closed shell and lining of its mineral
    for (const g of specs) {
      const cx = Math.round(g.cx), cy = Math.round(g.cy);
      assert.equal(f.mat[cy * f.w + cx], 0, 'hollow centre');
      let lin = 0, shell = 0;
      for (let y = cy - 9; y <= cy + 9; y++) for (let x = cx - 9; x <= cx + 9; x++) { const m = f.mat[y * f.w + x]; if (m === idx(g.lining)) lin++; else if (m === idx('chalcedony')) shell++; }
      assert.ok(lin >= 12 && shell >= 20, `${g.lining} ${lin} shell ${shell}`);
      // flood fill of the hollow stays inside (the shell is closed, 4-connected)
      const seen = new Set([cy * f.w + cx]), q = [cy * f.w + cx]; let leak = false;
      while (q.length) { const c = q.pop(); for (const n of [c + 1, c - 1, c + f.w, c - f.w]) { if (f.mat[n] || seen.has(n)) continue; seen.add(n); if (Math.abs((n % f.w) - cx) > 9 || Math.abs((n / f.w | 0) - cy) > 9) { leak = true; break; } q.push(n); } if (leak) break; }
      assert.ok(!leak && seen.size > 12, 'sealed hollow of ' + seen.size + ' cells');
    }
  }
});

test('geode lining mineral only in its depth range (amethyst 25-100 m, topaz 70-125 m, quartz lining 16-55 m)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const f = gen(seed, 150, { geodes: 8, pipes: 0 }), specs = geodeSpecs(seed, 320, 8, []);
    for (const g of specs) {
      const r = FEATURES.LINING.find((x) => x.id === g.lining);
      const cy = Math.round(g.cy);
      for (let y = cy - 9; y <= cy + 9; y++) for (let x = Math.round(g.cx) - 9; x <= Math.round(g.cx) + 9; x++) {
        const m = f.mat[y * f.w + x];
        if (m === idx('amethyst') || m === idx('topaz')) assert.ok(MATERIALS[m].id === g.lining, 'wrong crystal at ' + g.depthM);
      }
      assert.ok(g.depthM >= r.from && g.depthM <= r.to);
    }
    for (const id of ['amethyst', 'topaz']) for (const i of cells(f, id)) { const d = depthOf(f, i), r = FEATURES.LINING.find((x) => x.id === id); assert.ok(d >= r.from - 8 && d <= r.to + 8, id + ' at ' + d); }
  }
});

test('kimberlite pipes: 8-12 cells wide, top at 55-65 m, run to the floor; diamonds only inside kimberlite at 58 m or deeper; caps at 2', () => {
  for (const seed of SEEDS) {
    const specs = pipeSpecs(seed, 320, 2);
    assert.equal(specs.length, 2); assert.ok(Math.abs(specs[0].cx - specs[1].cx) > 28);
    for (const p of specs) { assert.ok(p.wid >= 8 && p.wid <= 12); assert.ok(p.topM >= 55 && p.topM <= 65); }
    const f = gen(seed, 150, { geodes: 0, pipes: 5 }), g2 = gen(seed, 150, { geodes: 0, pipes: 2 });
    assert.equal(checksum(f.mat), checksum(g2.mat), 'capped at 2');
    const kim = cells(f, 'kimberlite'), dia = cells(f, 'diamond');
    assert.ok(kim.length > 1500 && dia.length >= 20, `kimberlite ${kim.length} diamonds ${dia.length}`);
    let minK = 999; for (const i of kim) minK = Math.min(minK, depthOf(f, i));
    assert.ok(minK >= 54, 'pipe top ' + minK);
    for (const i of dia) {
      assert.ok(depthOf(f, i) >= 58, 'diamond at ' + depthOf(f, i));
      const x = i % f.w, y = i / f.w | 0; let kn = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (f.mat[(y + dy) * f.w + x + dx] === idx('kimberlite')) kn++;
      assert.ok(kn >= 2, 'a diamond cell sits inside the kimberlite');
    }
    // pockets are 2-3 cells, increasing with depth: more in the lower half
    const mid = dia.filter((i) => depthOf(f, i) < 104).length; assert.ok(dia.length - mid >= mid * 0.6, 'deeper has at least as many');
    // the pipe reaches the floor
    const lastRow = f.h - BEDROCK_ROWS - 1; let reach = false; for (let x = 0; x < f.w; x++) if (f.mat[lastRow * f.w + x] === idx('kimberlite')) reach = true;
    assert.ok(reach, 'runs down to the floor');
  }
});

test('a pipe is solid rock enough to dig diamonds out: diamond hardness and filler flags', () => {
  assert.ok(MATERIALS[idx('kimberlite')].filler); assert.equal(MATERIALS[idx('diamond')].rarity, 'Legendary');
});

// ---------- map ----------
test('FROZEN: hexAt and the phase-1/2 fixtures are untouched; hexAtFull only adds finds on passable hexes that had none', () => {
  let added = 0, geo = 0, pipe = 0, n = 0;
  for (const seed of SEEDS) for (const h of within(0, 0, 58)) {
    const o = hexAt(seed, h.q, h.r), x = hexAtFull(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r); n++;
    assert.equal(x.terrain, o.terrain); assert.equal(x.passable, o.passable); assert.equal(x.biome, o.biome);
    assert.deepEqual(o.terrain, fz.terrain);
    if (fz.disc) assert.deepEqual(x.disc, fz.disc, 'find moved');
    if (o.disc) assert.deepEqual(x.disc, o.disc);
    else if (x.disc) {
      if (x.disc.type === 'ancientMap' || x.disc.type === 'abandoned' || x.disc.type === 'cache') continue;       // chunk 5's / chunk 6-7's own layers (tests/phase4c5.test.js, tests/phase4c67.test.js)
      added++; assert.ok(o.passable && x.disc.type === 'special');
      assert.ok(distance(h, { q: 0, r: 0 }) >= SPECIAL_MIN_D);
      if (x.disc.kind === 'geode') geo++; else { pipe++; assert.equal(x.biome, 'volcanic', 'pipes only in volcanic regions'); }
    }
  }
  assert.ok(n > 20000 && geo > 30 && pipe > 5, `n=${n} geodes=${geo} pipes=${pipe} added=${added}`);
  // phase-1 fixture (frozen v6 generator): every find it knew is still there
  for (const seed of [5, 7]) for (const h of within(0, 0, 30)) { const o = frozenV6(seed, h.q, h.r), x = hexAtFull(seed, h.q, h.r); if (o.disc) assert.deepEqual(x.disc, o.disc); assert.equal(x.terrain, o.terrain); }
});

test('guaranteed sites: a geode field at distance 12-16 and a pipe within 3 of the volcanic site; reachable, on empty hexes, deterministic', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = specialSites(seed), v = volcanicSite(seed);
    assert.ok(s.geode, 'geode seed ' + seed);
    const d = distance(s.geode, { q: 0, r: 0 }); assert.ok(d >= SPECIAL_GEODE_GUARANTEE[0] && d <= SPECIAL_GEODE_GUARANTEE[1], 'd=' + d);
    assert.equal(hexAt(seed, s.geode.q, s.geode.r).disc, null, 'empty before');
    assert.deepEqual(hexAtFull(seed, s.geode.q, s.geode.r).disc, { type: 'special', kind: 'geode' });
    assert.ok(path(seed, { q: 0, r: 0 }, s.geode).length >= d, 'reachable');
    if (v) {
      assert.ok(s.pipe, 'pipe seed ' + seed);
      assert.ok(distance(s.pipe, v) <= SPECIAL_PIPE_NEAR); assert.equal(hexAt(seed, s.pipe.q, s.pipe.r).disc, null); assert.equal(biomeAt(seed, s.pipe.q, s.pipe.r), 'volcanic');
      assert.deepEqual(hexAtFull(seed, s.pipe.q, s.pipe.r).disc, { type: 'special', kind: 'pipe' });
      assert.ok(path(seed, { q: 0, r: 0 }, s.pipe).length > 0, 'pipe reachable');
    }
    assert.deepEqual(specialSites(seed), s);
  }
});

test('stepping onto a special find raises an event until it is claimed; claimSpecial counts and caps', () => {
  const seed = 12345, s = newGame(seed), site = specialSites(seed);
  s.map.pos = { ...site.geode };
  assert.equal(claimSpecial(s, site.geode.q + 1, site.geode.r).reason, 'notHere');
  const r1 = claimSpecial(s, site.geode.q, site.geode.r);
  assert.deepEqual([r1.ok, r1.kind, r1.geodes, r1.pipes], [true, 'geode', 3, 0]);
  assert.equal(claimSpecial(s, site.geode.q, site.geode.r).reason, 'claimed');
  assert.equal(s.map.special.length, 1);
  // other claims at made-up hexes: use the pure counts
  assert.deepEqual([0, 1, 2, 3, 6, 7, 8, 20].map(geodesFor), [0, 3, 4, 5, 8, 8, 8, 8]);
  assert.deepEqual([0, 1, 2, 3].map(pipesFor), [0, 1, 2, 2]);
  s.state = null;
  // walking onto the hex gives an event while unclaimed
  const u = newGame(seed); u.player.steps = 5; const nb = [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: 0, r: 1 }, { q: 0, r: -1 }, { q: 1, r: -1 }, { q: -1, r: 1 }].map((d) => ({ q: site.geode.q + d.q, r: site.geode.r + d.r })).find((h) => hexAt(seed, h.q, h.r).passable);
  u.map.pos = nb; const ev = stepTo(u, site.geode);
  assert.ok(ev.some((e) => e.type === 'special' && e.kind === 'geode'));
  claimSpecial(u, site.geode.q, site.geode.r); u.map.pos = nb; assert.ok(!stepTo(u, site.geode).some((e) => e.type === 'special'));
});

test('features follow the claims (with caps) and the Päällä / Pois switches; toggles keep the mineral switches', () => {
  const s = newGame(5);
  const mk = (kind, n) => { for (let i = 0; i < n; i++) s.map.special.push({ q: 100 + s.map.special.length, r: 0, kind }); };
  assert.deepEqual(featuresFor(s), { geodes: 0, pipes: 0 });
  mk('geode', 1); mk('pipe', 1); assert.deepEqual(featuresFor(s), { geodes: 3, pipes: 1 });
  mk('geode', 9); mk('pipe', 4); assert.deepEqual(featuresFor(s), { geodes: 8, pipes: 2 });
  assert.equal(toggleSpecial(s, 'geode'), false); assert.deepEqual(featuresFor(s), { geodes: 0, pipes: 2 }); assert.deepEqual(s.map.off, ['geode']);
  assert.equal(toggleMat(s, idx('coal')), false); assert.deepEqual(s.map.off, ['geode', idx('coal')]); assert.equal(isMatOn(s, idx('coal')), false);
  s.map.claims.push({ q: 1, r: 1, mat: idx('coal'), w: 1 }, { q: 2, r: 1, mat: idx('iron'), w: 1 });
  assert.deepEqual(activeClaims(s).map((c) => c.mat), [idx('iron')]);
  assert.equal(toggleMat(s, idx('coal')), true); assert.deepEqual(s.map.off, ['geode']);
  assert.equal(toggleSpecial(s, 'geode'), true); assert.equal(toggleSpecial(s, 'pipe'), false); assert.deepEqual(featuresFor(s), { geodes: 8, pipes: 0 });
  assert.equal(isSpecialOn(s, 'geode'), true);
  const rows = specialSummary(s); assert.deepEqual(rows.map((r) => [r.kind, r.next, r.on]), [['geode', 8, true], ['pipe', 0, false]]);
});

test('a toggled-off special is absent from the next mine (pinned counts of featuresFor feed the generator)', () => {
  const s = newGame(5); s.map.special.push({ q: 100, r: 0, kind: 'geode' }, { q: 101, r: 0, kind: 'pipe' }); toggleSpecial(s, 'pipe');
  const f = featuresFor(s), m = generate({ genVersion: 5, seed: 9, w: 320, h: heightFor(100), features: f });
  assert.ok(cells(m, 'chalcedony').length > 0); assert.equal(cells(m, 'kimberlite').length, 0); assert.equal(cells(m, 'diamond').length, 0);
});

test('save v15: migration from v14 adds map.special and mine.features without touching the mine; sanitizers', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  const old = newGame(8); delete old.map.special; delete old.mine.features; old.v = 14; old.money = 77; old.map.off = [3, 'geode', 'bogus', null, 99.5];
  const out = migrate({ v: 14, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.deepEqual(out.map.special, []); assert.deepEqual(out.mine.features, { geodes: 0, pipes: 0 }); assert.equal(out.money, 77);
  assert.deepEqual(out.map.off, [3, 'geode', 99.5]);
  const v1 = migrate({ v: 1, state: { seed: 3 } }); assert.equal(v1.v, 21); assert.deepEqual(v1.mine.features, { geodes: 0, pipes: 0 }); assert.deepEqual(v1.map.special, []);
  const bad = newGame(9); bad.mine.features = { geodes: 99, pipes: -3 }; bad.map.special = [{ q: 1, r: 2, kind: 'geode' }, { q: 1, r: 2, kind: 'pipe' }, { q: 1.5, r: 2, kind: 'geode' }, { q: 3, r: 3, kind: 'wat' }, null, { q: 4, r: 4, kind: 'pipe', x: 1 }];
  const c = migrate({ v: 15, state: bad });
  assert.deepEqual(c.mine.features, { geodes: 8, pipes: 0 }); assert.deepEqual(c.map.special, [{ q: 1, r: 2, kind: 'geode' }, { q: 4, r: 4, kind: 'pipe' }]);
  const ok = newGame(10); ok.mine.features = { geodes: 4, pipes: 2 }; ok.map.special = [{ q: 5, r: 5, kind: 'pipe' }];
  const d = migrate({ v: 15, state: JSON.parse(JSON.stringify(ok)) }); assert.deepEqual(d.mine.features, { geodes: 4, pipes: 2 }); assert.deepEqual(d.map.special, ok.map.special);
});

test('texts and codes: Finnish names, legend entry, two-letter codes', () => {
  for (const k of ['map.special.geode', 'map.special.pipe', 'map.special.geodeInfo', 'map.special.pipeInfo', 'map.special.claim', 'map.pop.special']) assert.ok(t[k] && typeof t[k] === 'string', k);
  assert.ok(t['map.legend'].includes('geodikenttä') && t['map.legend'].includes('piippu'));
  assert.deepEqual(SPECIAL_CODE, { geode: 'Ge', pipe: 'Pi' });
});
