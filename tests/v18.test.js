// Phase 4.5 chunk 4: new-mine choices, active deposits and the v6 release gate (save v18, GEN_VERSION 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, heightFor, checksum, GEN_VERSION } from '../js/mine/model/gen.js';
import { createMine, canDeepen, deepen } from '../js/mine/model/mine.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { hexAt } from '../js/map/model/mapgen.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations, sanitizeChamber } from '../js/shared/migrate.js';
import { qualityAt, affixesAt, activeDeposits, setActive, depositPlanFor, mythicChoices } from '../js/map/model/quality.js';
import { boostsFor, zonesFor, zoneChoices, toggleZone, rollPipes, planChamber, claim, setUseAncient, ancientOn } from '../js/map/model/claims.js';
import { pinNewMine, giveBackMap } from '../js/map/model/newMine.js';
import { collectionText } from '../js/map/ui/nextMine.js';
import { COLLECTION } from '../js/map/data/quality.js';
import { t } from '../js/shared/i18n.js';
import { CONFIGS, GOLDEN6, PLAN } from './fixtures/gen6-golden.js';

const mi = (id) => MAT_INDEX[id];
const clone = (x) => JSON.parse(JSON.stringify(x));
/** n deposit hexes of a seed, nearest first (any mineral). */
function depositHexes(seed, n, mat = null) {
  const out = [];
  for (let d = 1; d < 40 && out.length < n; d++) for (let q = -d; q <= d && out.length < n; q++) for (let r = -d; r <= d && out.length < n; r++) {
    if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) !== d) continue;
    const h = hexAt(seed, q, r);
    if (h.disc && h.disc.type === 'deposit' && (mat == null || h.disc.mat === mat)) out.push({ q, r, mat: h.disc.mat, w: h.disc.w });
  }
  return out;
}
/** A v17 save the way chunk 3b left it: claims without tier / affixes, a v5 mine with pinned boosts, a nextBiome pick. */
function v17Save(seed = 4321) {
  const s = newGame(seed); s.v = 17;
  const hx = depositHexes(seed, 8);
  s.map.claims = hx.map((h) => ({ q: h.q, r: h.r, mat: h.mat, w: h.w }));
  s.map.biomes = ['bog', 'volcanic']; s.map.nextBiome = 'bog'; delete s.map.zonesOff; delete s.map.useAncient; delete s.map.active; delete s.map.mythic;
  s.mine = { seed: 777, genVersion: 5, built: 3, boosts: boostsFor(s.map.claims, 5), unlocked: [mi('silver')], biome: 'bog', width: 320, elevator: null, features: { geodes: 3, pipes: 1 }, chamber: null };
  return s;
}

// ---------- the v6 release gate ----------
test('SAVE_VERSION 20, GEN_VERSION 7; v6 goldens (home, 2 zone lists, 2 widths, 150 / 400 m, empty and fixed deposit plan, pipe + chamber) never change', () => {
  assert.equal(GEN_VERSION, 7); assert.equal(SAVE_VERSION, 21); assert.equal(migrations.length, 20);
  assert.equal(Object.keys(GOLDEN6).length, Object.keys(CONFIGS).length);
  for (const [k, c] of Object.entries(CONFIGS)) {
    const f = generate({ genVersion: 6, seed: c.seed, w: c.w, h: heightFor(c.m), zones: c.zones, deposits: c.plan ? PLAN : undefined, features: c.features, chamber: c.chamber });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), f.lodes.length, f.treasure ? 1 : 0], GOLDEN6[k], k);
  }
});

test('the dev flag no longer matters for a v6 mine; v2-v5 regenerate exactly as before (old dev6 saves keep loading)', () => {
  const c = CONFIGS['zB|480|150'] || { seed: 61005, w: 480 };
  const a = generate({ genVersion: 6, seed: 5, w: 320, h: heightFor(100), zones: ['karst'] }), b = generate({ genVersion: 6, dev6: true, seed: 5, w: 320, h: heightFor(100), zones: ['karst'] });
  assert.equal(checksum(a.mat), checksum(b.mat));
  assert.notEqual(c, null);
  const v5 = generate({ genVersion: 5, seed: 5, w: 160, h: heightFor(100) }), v5b = generate({ genVersion: 5, dev6: true, seed: 5, w: 160, h: heightFor(100) });
  assert.equal(checksum(v5.mat), checksum(v5b.mat));
});

test('features.pipes pins the number of pipes of a v6 mine; null keeps every pipe (old dev6 saves)', () => {
  const base = { genVersion: 6, seed: 61005, w: 480, h: heightFor(300), zones: ['karst', 'volcanic'] };
  const none = generate({ ...base, features: { geodes: 0, pipes: 0 } }), all = generate(base), one = generate({ ...base, features: { geodes: 0, pipes: 1 } }), two = generate({ ...base, features: { geodes: 0, pipes: 2 } });
  const kimb = (f) => { let n = 0; for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === mi('kimberlite')) n++; return n; };
  assert.equal(kimb(none), 0); assert.ok(kimb(one) > 0); assert.ok(kimb(two) >= kimb(one)); assert.equal(checksum(all.mat), checksum(two.mat));
});

// ---------- migration v18 ----------
test('migration v17 -> v18: new fields, claims appraised, active = best claim per mineral (earliest wins a tie), old mine untouched', () => {
  const s = v17Save(), before = clone(s.mine), seed = s.seed;
  const out = migrate({ v: 17, state: clone(s) });
  assert.equal(out.v, 21);
  assert.deepEqual(out.map.zonesOff, []); assert.equal(out.map.useAncient, false); assert.equal(out.map.mythic, null); assert.equal('nextBiome' in out.map, false);
  assert.deepEqual(out.mine.zones, []); assert.deepEqual(out.mine.deposits, {}); assert.deepEqual(out.mine.lodesSeen, []);
  for (const c of out.map.claims) {   // the appraisal = what the hex card shows
    assert.equal(c.tier, qualityAt(seed, c.q, c.r)); assert.deepEqual(c.affixes, affixesAt(seed, c.q, c.r, c.tier, c.mat));
  }
  for (const mat of new Set(out.map.claims.map((c) => c.mat))) {
    const list = out.map.claims.filter((c) => c.mat === mat), best = list.reduce((b, c) => (c.tier > b.tier ? c : b), list[0]);
    assert.equal(out.map.active[mat], best.q + ',' + best.r, 'mat ' + mat);
  }
  const counts = [0, 0, 0, 0, 0, 0, 0]; for (const c of out.map.claims) counts[c.tier]++;
  assert.deepEqual(out.map.appraisal, counts, 'one-time appraisal toast data');
  for (const k of ['seed', 'genVersion', 'built', 'boosts', 'unlocked', 'biome', 'width', 'features', 'elevator']) assert.deepEqual(out.mine[k], before[k], 'old mine keeps ' + k);
  assert.deepEqual(out.map.biomes, ['bog', 'volcanic']);
});

test('migration: a v5 mine stays byte for byte (same generator input, same pinned boosts); claims that already have a tier keep it; ties go to the earliest claim', () => {
  const s = v17Save(99), out = migrate({ v: 17, state: clone(s) });
  const gen = (m) => generate({ genVersion: m.genVersion, seed: m.seed, w: m.width, h: heightFor(100), boosts: m.boosts, unlocked: m.unlocked, biome: m.biome, features: m.features, chamber: m.chamber });
  const a = gen(s.mine), b = gen(out.mine);
  assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den)); assert.deepEqual(out.mine.boosts, s.mine.boosts);
  const t2 = newGame(5); t2.v = 17; const hx = depositHexes(5, 3, null); const mat = hx[0].mat;
  t2.map.claims = [{ q: 1, r: 1, mat, w: 1, tier: 2, affixes: ['runsas'] }, { q: 2, r: 2, mat, w: 1, tier: 2, affixes: ['puhdas'] }, { q: 3, r: 3, mat, w: 1, tier: 5, affixes: ['kimallus'] }];
  const o2 = migrate({ v: 17, state: clone(t2) });
  assert.equal(o2.map.claims[0].tier, 2); assert.deepEqual(o2.map.claims[1].affixes, ['puhdas']); assert.equal(o2.map.active[mat], '3,3');
  t2.map.claims[2].tier = 2; assert.equal(migrate({ v: 17, state: clone(t2) }).map.active[mat], '1,1', 'a tie: the earliest claim');
  assert.equal(migrate({ v: 17, state: clone({ ...t2, map: { ...t2.map, claims: [] } }) }).map.appraisal, undefined, 'nothing to appraise, no toast');
});

test('migration keeps a v6 dev mine with its pinned zones and lodes seen; a player-chosen active deposit survives', () => {
  const s = v17Save(11); s.mine = { ...s.mine, genVersion: 6, dev6: true, zones: ['karst', 'bog'], lodesSeen: [3, 1004], width: 480 };
  const hx = s.map.claims[1]; s.map.active = { [hx.mat]: hx.q + ',' + hx.r };
  const out = migrate({ v: 17, state: clone(s) });
  assert.deepEqual(out.mine.zones, ['bog', 'karst']); assert.deepEqual(out.mine.lodesSeen, [3, 1004]);
  assert.equal(out.map.active[hx.mat], hx.q + ',' + hx.r);
});

test('chamber tier is kept by the sanitizer (1..6) and dropped when junk', () => {
  assert.equal(sanitizeChamber({ x: 100, y: 120, tier: 4 }, 320, 90).tier, 4);
  assert.equal('tier' in sanitizeChamber({ x: 100, y: 120, tier: 9 }, 320, 90), false); assert.equal('tier' in sanitizeChamber({ x: 100, y: 120 }, 320, 90), false);
});

// ---------- zones ----------
function claimedState(seed = 77) {
  const s = newGame(seed); s.map.biomes = ['bog', 'karst', 'volcanic'];
  s.map.claims = depositHexes(seed, 6).map((h) => { const tier = qualityAt(seed, h.q, h.r); return { q: h.q, r: h.r, mat: h.mat, w: h.w, tier, affixes: affixesAt(seed, h.q, h.r, tier, h.mat) }; });
  return s;
}
test('zone toggles: all claimed zones are on by default; off = the zone is absent from the pinned list and from the mine', () => {
  const s = claimedState(); assert.deepEqual(zoneChoices(s), ['bog', 'karst', 'volcanic']); assert.deepEqual(zonesFor(s), ['bog', 'karst', 'volcanic']);
  assert.equal(toggleZone(s, 'karst'), false); assert.deepEqual(zonesFor(s), ['bog', 'volcanic']);
  assert.equal(toggleZone(s, 'desert'), false, 'an unclaimed zone cannot be toggled'); assert.deepEqual(s.map.zonesOff, ['karst']);
  pinNewMine(s, 12345, {}); assert.deepEqual(s.mine.zones, ['bog', 'volcanic']); assert.equal(s.mine.genVersion, 7); assert.equal(s.mine.biome, 'home');
  const f = generate({ genVersion: 6, seed: 12345, w: 320, h: heightFor(150), zones: s.mine.zones, unlocked: undefined });
  assert.deepEqual(f.zones, ['bog', 'volcanic']);
  const on = generate({ genVersion: 6, seed: 12345, w: 320, h: heightFor(150), zones: ['bog', 'karst', 'volcanic'] });
  assert.notEqual(checksum(f.mat), checksum(on.mat));
  toggleZone(s, 'bog'); toggleZone(s, 'volcanic'); toggleZone(s, 'karst'); toggleZone(s, 'karst');
  pinNewMine(s, 5, {}); assert.deepEqual(s.mine.zones, [], 'no zone on: an all-home mine');
  assert.equal(s.mine.width, 640);
});

// ---------- ancient map ----------
test('ancient map: used only when toggled on, once, then off again; given back if the mine cannot be built', () => {
  const s = newGame(5); s.map.ancientMaps = 2;
  assert.equal(setUseAncient(newGame(5), true), false, 'no map held: the switch stays off');
  let r = pinNewMine(s, 100, {}); assert.equal(r.usedMap, false); assert.equal(s.mine.chamber, null); assert.equal(s.map.ancientMaps, 2);
  assert.equal(setUseAncient(s, true), true); assert.equal(ancientOn(s), true);
  r = pinNewMine(s, 101, {}); assert.equal(r.usedMap, true); assert.ok(s.mine.chamber && s.mine.chamber.opened === false); assert.equal(s.map.ancientMaps, 1); assert.equal(s.map.useAncient, false, 'one use, then off');
  assert.ok(s.mine.chamber.tier >= 1 && s.mine.chamber.tier <= 6, 'chamber tier pinned');
  giveBackMap(s); assert.equal(s.map.ancientMaps, 2); assert.equal(s.map.useAncient, true); assert.equal(s.mine.chamber, null);
  r = pinNewMine(s, 102, {}); assert.equal(r.usedMap, true);
  const g = newGame(5); g.map.ancientMaps = 1; g.map.useAncient = true;
  const spot = planChamber(g); assert.equal(g.map.ancientMaps, 0); assert.ok(spot);
  const f = generate({ genVersion: 6, seed: 100, w: 480, h: heightFor(100), zones: [], chamber: { x: 200, y: 120 } });
  assert.ok(f.treasure, 'a v6 mine places its chamber');
});

// ---------- pipes ----------
test('pipe roll: 35 % per pipe find, deterministic per mine seed, at most 2, needs a volcanic zone and the switch on', () => {
  const s = claimedState(); s.map.special = [{ q: 1, r: 1, kind: 'pipe' }, { q: 2, r: 2, kind: 'pipe' }, { q: 3, r: 3, kind: 'pipe' }, { q: 4, r: 4, kind: 'pipe' }];
  const zl = ['bog', 'volcanic'];
  let total = 0, hist = [0, 0, 0];
  for (let seed = 1; seed <= 2000; seed++) { const n = rollPipes(s, seed, zl); assert.ok(n >= 0 && n <= 2); assert.equal(rollPipes(s, seed, zl), n); hist[n]++; total++; }
  assert.ok(hist[0] > 300 && hist[1] > 300 && hist[2] > 300, JSON.stringify(hist));
  assert.equal(rollPipes(s, 7, ['bog']), 0, 'no volcanic zone, no pipe'); s.map.off = ['pipe']; assert.equal(rollPipes(s, 7, zl), 0);
  const one = claimedState(); one.map.special = [{ q: 1, r: 1, kind: 'pipe' }];
  let hit = 0; for (let seed = 1; seed <= 4000; seed++) hit += rollPipes(one, seed, zl);
  assert.ok(Math.abs(hit / 4000 - 0.35) < 0.03, String(hit / 4000));
  pinNewMine(one, 4242, {}); assert.equal(one.mine.features.pipes, rollPipes(one, 4242, one.mine.zones));
});

// ---------- active deposits and the pins ----------
test('swapping the active deposit changes depositPlanFor but never state.mine.deposits; a new mine pins the new choice', () => {
  const s = claimedState(31); const mat = s.map.claims[0].mat;
  const more = depositHexes(31, 60, mat).filter((h) => !s.map.claims.some((c) => c.q === h.q && c.r === h.r)).slice(0, 3);
  for (const h of more) { s.map.claims.push({ q: h.q, r: h.r, mat, w: h.w, tier: qualityAt(31, h.q, h.r), affixes: affixesAt(31, h.q, h.r, qualityAt(31, h.q, h.r), mat) }); }
  const list = s.map.claims.filter((c) => c.mat === mat); assert.ok(list.length >= 2, 'enough claims of one mineral');
  pinNewMine(s, 9, {}); const pinned = clone(s.mine.deposits), boosts = clone(s.mine.boosts);
  const before = clone(depositPlanFor(s)[mat]);
  const other = list.find((c) => c.q + ',' + c.r !== activeDeposits(s)[mat].k);
  assert.equal(setActive(s, mat, other.q + ',' + other.r), true);
  assert.equal(depositPlanFor(s)[mat].k, other.q + ',' + other.r); assert.notDeepEqual(depositPlanFor(s)[mat].k, before.k);
  assert.deepEqual(s.mine.deposits, pinned, 'the current mine keeps its pin'); assert.deepEqual(s.mine.boosts, boosts);
  pinNewMine(s, 10, {}); assert.equal(s.mine.deposits[mat].k, other.q + ',' + other.r);
  assert.equal(s.mine.deposits[mat].tier, qualityAt(31, other.q, other.r));
});

test('two active Mythic rules: only the chosen one is pinned', () => {
  const s = newGame(1); s.map.biomes = [];
  const a = mi('silver'), b = mi('gold');
  s.map.claims = [{ q: 1, r: 0, mat: a, w: 1, tier: 6, affixes: ['runsas', 'puhdas', 'jattisuonet', 'kimallus', 'malmisade'] }, { q: 0, r: 1, mat: b, w: 1, tier: 6, affixes: ['runsas', 'puhdas', 'emasuoni', 'kevyt', 'kaiku'] }];
  assert.deepEqual(mythicChoices(s).sort(), [a, b].sort());
  s.map.mythic = b; pinNewMine(s, 3, {});
  assert.ok(!s.mine.deposits[a].affixes.includes('malmisade')); assert.ok(s.mine.deposits[b].affixes.includes('kaiku'));
  s.map.mythic = a; pinNewMine(s, 4, {});
  assert.ok(s.mine.deposits[a].affixes.includes('malmisade')); assert.ok(!s.mine.deposits[b].affixes.includes('kaiku'));
});

test('a v6 mine pins the collection bonus (and Puhdas as yield); a later claim changes the panel and the next mine, never the current one; panel text = boostsFor rounded', () => {
  const s = claimedState(21); const mat = s.map.claims[0].mat;
  pinNewMine(s, 77, {});
  const pinned = clone(s.mine.boosts), want = boostsFor(s.map.claims.filter((c) => c.mat === mat), 6, s.seed)[mat].freq;
  assert.ok(Math.abs(pinned[mat].freq - want) < 1e-12, 'the pin is the collection bonus');
  const col = collectionText(s, mat); assert.equal(col.pct, Math.round(want * 100)); assert.ok(col.line.includes('+' + col.pct + ' %'), col.line);
  const dep = s.mine.deposits[mat]; if (dep && dep.affixes.includes('puhdas')) assert.ok(pinned[mat].yield > 0);
  const extra = depositHexes(21, 80, mat).find((h) => !s.map.claims.some((c) => c.q === h.q && c.r === h.r));
  if (extra) {
    s.map.pos = { q: extra.q, r: extra.r }; const res = claim(s, extra.q, extra.r); assert.ok(res.ok);
    assert.deepEqual(s.mine.boosts, pinned, 'the current mine is unchanged');
    const after = boostsFor(s.map.claims.filter((c) => c.mat === mat), 6, s.seed)[mat].freq;
    assert.ok(after > want); assert.equal(collectionText(s, mat).pct, Math.round(after * 100));
    pinNewMine(s, 78, {}); assert.ok(Math.abs(s.mine.boosts[mat].freq - after) < 1e-12);
  }
});

test('collection breakdown text lists the points and the soft cap', () => {
  const s = claimedState(21); const mat = s.map.claims[0].mat, c = collectionText(s, mat);
  assert.ok(/pehmeä katto 25 %/.test(c.detail) && /→ \+\d+ %/.test(c.detail), c.detail); assert.equal(COLLECTION.cap, 0.25);
});

// ---------- the v6 mine in the game ----------
test('a pinned v6 mine deepens in place with its deposits, pipe count and chamber (no dev flag)', async () => {
  const seed = 321, deposits = PLAN, features = { geodes: 0, pipes: 1 }, zones = ['karst', 'volcanic'], chamber = { x: 200, y: 150 };
  const m = await createMine({ seed, w: 480, h: heightFor(100), genVersion: 6, boosts: {}, deposits, features, zones, chamber });
  assert.ok(canDeepen(m)); assert.ok(m.treasure);
  const old = m.mat.slice(0, (m.h - 6) * m.w), oldH = m.h;
  assert.equal(deepen(m, heightFor(220)), true);
  assert.deepEqual(Array.from(m.mat.slice(0, (oldH - 6) * m.w)), Array.from(old), 'rows above the old floor are kept');
  const full = generate({ genVersion: 6, seed, w: 480, h: heightFor(220), boosts: {}, deposits, features, zones, chamber });
  assert.equal(checksum(m.mat), checksum(full.mat), 'deepening equals a full generation');
});

test('texts: what is new card and appraisal toast exist; panel / card strings read right at v6', () => {
  for (let i = 1; i <= 5; i++) assert.ok(t('ui.whatsnew.' + i).length > 10);
  assert.ok(/Kokoelma/.test(t('map.hexCollection', { a: 3, b: 7 })) && t('map.hexCollection', { a: 3, b: 7 }).includes('+3 % → +7 %'));
  assert.ok(/arvioitiin/.test(t('ui.toast.appraised', { list: '2 × harvinainen' })));
  assert.ok(/syvemmälle/.test(t('map.drillMax', { max: 150 })));
});
