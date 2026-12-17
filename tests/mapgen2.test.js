// Kartta 2, K3: the continent generator of map code 3 (js/map/model/mapgen2.js): determinism, hex shape, section 3 variety targets, section 1 fairness on 500 seeds, the needed-minerals check on real hexes,
// every caller on a code-3 world, hexOf speed, river / crater placement and the frozen fixture tests/fixtures/mapv2-continent-v1.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hexOf, fullHexOf, passableOf, pathOf, sitesOf, qualityOf, codeOf } from '../js/map/model/mapApi.js';
import { hexAtV3, worldInfo, clearMapgen2Cache, MID_DEPOSITS } from '../js/map/model/mapgen2.js';   // registers map code 3
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { neededMinerals, sourceOf } from '../js/map/data/neededMinerals.js';
import { BIOMES_V2 } from '../js/map/data/mapv2.js';
import { within, key } from '../js/map/model/hex.js';
import { fairness, hexMetrics, neededReal, reachList, encodeHex, recipeSummary, world, stat } from '../tools/mapv2-fair.mjs';
import { claimWorkshop } from '../js/map/model/workshop.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { metaFromState } from '../js/shared/slots.js';
import { path, stepTo } from '../js/map/model/travel.js';
import { claim, claimDrill, claimBiome, claimSpecial, claimAncientMap, isClaimed } from '../js/map/model/claims.js';
import { qualityAt, claimTier } from '../js/map/model/quality.js';
import { pinNewMine } from '../js/map/model/newMine.js';
import { claimCache, veinMapTarget } from '../js/map/model/gear.js';
import { createWanderer, sanitizeWanderer } from '../js/map/model/wanderer.js';
import { hasMine, levelInfo } from '../js/mine/model/level.js';
import { hexAtFells } from '../js/map/model/mapgen.js';
import { FIXTURE, SEEDS as FIX_SEEDS } from './fixtures/mapv2-continent-v1.js';

const seedOf = (i) => (i * 2654435761) >>> 0;
const N500 = 500;

test('map code 3 is registered by importing the generator, and code 1 / 2 are untouched', () => {
  const st = newGame(77, { mapVersion: 3 });
  assert.equal(codeOf(st), 3);
  assert.deepEqual(hexOf(st, 4, -3), hexAtV3(77, 4, -3));
  assert.deepEqual(hexOf(newGame(77), 4, -3), hexAtFells(77, 4, -3));          // code 1 stays classic
  assert.notDeepEqual(hexOf(newGame(77, { mapVersion: 2 }), 4, -3), hexAtFells(77, 4, -3));   // code 2 is the island generator since K4 (the fair tools import it)
});

test('deterministic: a cold world rebuilt from the seed gives the same hexes, qualities, sites and plan', () => {
  const grab = (s) => { const w = world(s), out = []; for (const h of within(0, 0, 14)) out.push([encodeHex(w, h.q, h.r), qualityOf(w, h.q, h.r), passableOf(w, h.q, h.r)]); return JSON.stringify([out, sitesOf(w), worldInfo(s).forced, worldInfo(s).sites]); };
  for (const s of [1, 12345, 4000000000, seedOf(7)]) { const a = grab(s); clearMapgen2Cache(); const b = grab(s); assert.equal(a, b); }
  assert.notEqual(grab(1), grab(2));
});

test('hex shape equals the classic one: { terrain, passable, biome, disc }, every disc type with its fields', () => {
  const classic = Object.keys(hexAtFells(1, 3, 3)).sort();
  const seen = new Set();
  for (let i = 1; i <= 40; i++) {
    const s = seedOf(i), w = world(s);
    for (const h of within(0, 0, 25)) {
      const x = hexOf(w, h.q, h.r);
      assert.deepEqual(Object.keys(x).sort(), classic);
      assert.ok(['plain', 'forest', 'hill', 'lake', 'mountain'].includes(x.terrain));
      assert.equal(x.passable, x.terrain !== 'lake' && x.terrain !== 'mountain');
      assert.ok(['home', ...BIOMES_V2].includes(x.biome));
      assert.equal(passableOf(w, h.q, h.r), x.passable); assert.deepEqual(fullHexOf(w, h.q, h.r), x);
      const d = x.disc; if (!d) continue;
      assert.ok(x.passable, 'finds only on passable hexes');
      seen.add(d.type === 'special' || d.type === 'cache' ? d.type + ':' + d.kind : d.type);
      if (d.type === 'deposit') { assert.ok(Number.isInteger(d.mat) && d.mat > 0); assert.ok([1, 1.5, 2.5].includes(d.w)); }
      if (d.type === 'biome') { assert.equal(d.biome, x.biome); }
      if (d.type === 'relic') assert.equal(typeof d.id, 'string');
      if (d.type === 'tower') assert.equal(d.radius, 5);
    }
  }
  // every find type of the classic map plus the reserved ones
  for (const k of ['deposit', 'relic', 'tower', 'drill', 'biome', 'special:geode', 'special:pipe', 'ancientMap', 'abandoned', 'cache:heat', 'cache:cold', 'workshop', 'mineralCache']) assert.ok(seen.has(k), 'find type ' + k);
  assert.deepEqual(hexOf(world(5), 0, 0), { terrain: 'plain', passable: true, biome: 'home', disc: null });
  for (const h of within(0, 0, 4)) assert.ok(hexOf(world(9), h.q, h.r).biome === 'home');      // no biome next to the start
});

test('section 3 variety targets on the real hexes (200 seeds, d <= 20)', () => {
  const N = 200, M = []; for (let i = 1; i <= N; i++) M.push(hexMetrics(seedOf(i)));
  const dep = stat(M.map((m) => m.counts.deposit || 0)); assert.ok(dep.cv >= 0.3, 'deposit CV ' + dep.cv);
  for (const c of ['relic', 'tower', 'drill', 'geode', 'pipe', 'ancientMap', 'abandoned', 'cache', 'workshop', 'mineralCache']) assert.ok(stat(M.map((m) => m.counts[c] || 0)).cv >= 0.4, 'CV of ' + c);
  for (const b of ['bog', 'karst', 'desert', 'volcanic', 'fells']) { const st = stat(M.map((m) => m.shares[b])); assert.ok(st.p10 <= 0.02, b + ' p10 ' + st.p10); assert.ok(st.p90 >= 0.12, b + ' p90 ' + st.p90); }
  const top = {}; for (const m of M) top[m.firstBiome] = (top[m.firstBiome] || 0) + 1;
  assert.ok(Math.max(...Object.values(top)) / N <= 0.25, 'first biome ' + JSON.stringify(top));
  assert.ok(Object.keys(top).length >= 5);
  const dist = stat(M.map((m) => m.distinct)); assert.ok(dist.p10 <= 3 && dist.p90 >= 5, JSON.stringify(dist));
  assert.ok(stat(M.map((m) => m.pass)).cv >= 0.1);
  for (const b of BIOMES_V2) { const st = stat(M.map((m) => m.first[b]).filter((x) => x != null)); assert.ok(st.p90 - st.p10 >= 10, b + ' site distance width ' + (st.p90 - st.p10)); }
});

test('fairness: every section 1 guarantee holds on 500 seeds (coal, iron, copper, tin, quartz, drill, first biome, caches, pipe, every biome, workshop, mineral cache, quality lifts)', () => {
  const bad = [];
  for (let i = 1; i <= N500; i++) { const f = fairness(seedOf(i)); if (!f.ok) bad.push(seedOf(i) + ': ' + f.fails.join('; ')); }
  assert.deepEqual(bad, []);
});

test('fairness on the hard seeds found in review (a boxed-in start, a scarce site on the inner edge, two cells sharing a site hex) and the edge seeds', () => {
  for (const s of [645415100, 1424642333, 3632050229, 42486264, 0, 4294967295, 2147483648]) { const f = fairness(s); assert.ok(f.ok, s + ': ' + f.fails.join('; ')); }
});

test('needed minerals on real hexes: every one reachable within its window on 500 seeds (tier-2 coal / iron / copper / tin / quartz included); the recipe checks pass too', () => {
  const miss = [];
  for (let i = 1; i <= N500; i++) {
    for (const r of neededReal(seedOf(i))) if (!r.ok) miss.push(seedOf(i) + ' ' + r.mat);
    const nr = neededMineralsReachable(worldRecipe(seedOf(i), 3)); assert.ok(nr.ok, JSON.stringify(nr.violations));
  }
  assert.deepEqual(miss, []);
  assert.ok(neededMineralsReachable(null).ok, 'worst case (recipe = null)');
  // the generator's list of mid deposit minerals follows the shop's needs
  const mid = neededMinerals().filter((n) => n.stage === 'mid' && sourceOf(n.mat).via === 'deposit').map((n) => n.mat).sort();
  assert.deepEqual(MID_DEPOSITS.slice().sort(), mid);
});

test('scarce biomes: no region and no site of a scarce biome inside the inner zone; every site and region matches its kind', () => {
  let scarceSeen = 0;
  for (let i = 1; i <= 120; i++) {
    const s = seedOf(i), rc = worldRecipe(s, 3), w = world(s);
    scarceSeen += rc.scarce.length;
    for (const h of within(0, 0, 40)) {
      const x = hexOf(w, h.q, h.r), d = (Math.abs(h.q) + Math.abs(h.r) + Math.abs(h.q + h.r)) / 2;
      if (d < rc.inner) assert.ok(!rc.scarce.includes(x.biome), `scarce ${x.biome} at d ${d}, seed ${s}`);
      if (x.disc && x.disc.type === 'biome') assert.equal(x.disc.biome, x.biome);
    }
  }
  assert.ok(scarceSeen > 20);
});

test('river follows lake shores (d >= 8, within 2 of a lake), crater is a disc of radius 3 around a site at d >= 14', () => {
  let rivers = 0, craters = 0;
  for (let i = 1; i <= 60; i++) {
    const s = seedOf(i), w = world(s), hexes = within(0, 0, 46).map((h) => ({ ...h, x: hexOf(w, h.q, h.r), d: (Math.abs(h.q) + Math.abs(h.r) + Math.abs(h.q + h.r)) / 2 }));
    const craterSites = hexes.filter((h) => h.x.disc && h.x.disc.type === 'biome' && h.x.disc.biome === 'crater');
    for (const h of hexes) {
      if (h.d > 40) continue;                                   // (a crater hex at d <= 40 has its site within d 43)
      if (h.x.biome === 'river') {
        rivers++; assert.ok(h.d >= 8, 'river at d ' + h.d);
        assert.ok(within(h.q, h.r, 2).some((n) => hexOf(w, n.q, n.r).terrain === 'lake'), `river hex ${h.q},${h.r} is not on a shore (seed ${s})`);
      }
      if (h.x.biome === 'crater') {
        craters++; assert.ok(craterSites.some((c) => (Math.abs(c.q - h.q) + Math.abs(c.r - h.r) + Math.abs(c.q - h.q + c.r - h.r)) / 2 <= 3), `crater hex ${h.q},${h.r} has no site within 3 (seed ${s})`);
      }
    }
    for (const c of craterSites) assert.ok(c.d >= 14, 'crater site at d ' + c.d);
  }
  assert.ok(rivers > 80 && craters > 20, `rivers ${rivers}, craters ${craters}`);
});

test('three seeds look clearly different: biome shares, find mix and sites differ', () => {
  const ms = FIX_SEEDS.map((s) => hexMetrics(s)), l1 = (a, b) => Object.keys(a.shares).reduce((t, k) => t + Math.abs(a.shares[k] - b.shares[k]), 0);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(l1(ms[i], ms[j]) > 0.25, `shares ${i} ${j}: ${l1(ms[i], ms[j])}`);
  assert.equal(new Set(ms.map((m) => m.firstBiome + m.firstD)).size, 3);
});

// ---- every caller on a code-3 world ----
const firstOf = (w, f, minD = 1) => reachList(w, 40).find((h) => h.d >= minD && f(hexOf(w, h.q, h.r).disc));
test('claim / travel / wanderer / quality / level flows run on a code-3 world', () => {
  const seed = 31337, st = newGame(seed, { mapVersion: 3 });
  assert.equal(st.map.version, 3); assert.equal(metaFromState(st).mapVersion, 3);
  assert.equal(migrate(JSON.parse(JSON.stringify(st))).map.version, 3);
  // wanderer: on a passable find-free reachable hex; the sanitizer keeps it
  const wd = createWanderer(st); assert.ok(passableOf(st, wd.q, wd.r)); assert.equal(hexOf(st, wd.q, wd.r).disc, null);
  st.wanderer = wd; assert.deepEqual(sanitizeWanderer(JSON.parse(JSON.stringify(wd)), st), wd);
  // travel: a path to a far hex exists and every step is passable; stepping reveals and raises events
  const far = reachList(st, 12).find((h) => h.d === 10);
  const p = path(st, { q: 0, r: 0 }, far); assert.ok(p.length >= 10); for (const h of p) assert.ok(passableOf(st, h.q, h.r));
  assert.deepEqual(pathOf(st, { q: 0, r: 0 }, far), p);
  st.player.steps = 100; let ev = stepTo(st, p[0]); assert.ok(Array.isArray(ev));
  const at = (h) => { st.map.pos = { q: h.q, r: h.r }; };
  // claims of each find kind
  const dep = firstOf(st, (d) => d && d.type === 'deposit' && qualityOf(st, 0, 0) >= 0);
  at(dep); const c = claim(st, dep.q, dep.r); assert.ok(c.ok); assert.equal(c.tier, qualityOf(st, dep.q, dep.r)); assert.equal(claimTier(st, c.claim), c.tier); assert.ok(isClaimed(st, dep.q, dep.r));
  assert.equal(qualityAt(st, dep.q, dep.r), c.tier);
  const dr = firstOf(st, (d) => d && d.type === 'drill'); at(dr); assert.ok(claimDrill(st, dr.q, dr.r).ok);
  const bs = firstOf(st, (d) => d && d.type === 'biome'); at(bs); assert.ok(claimBiome(st, bs.q, bs.r).ok);
  const gp = firstOf(st, (d) => d && d.type === 'special' && d.kind === 'pipe'); at(gp); assert.ok(claimSpecial(st, gp.q, gp.r).ok);
  const am = firstOf(st, (d) => d && d.type === 'ancientMap'); at(am); assert.ok(claimAncientMap(st, am.q, am.r).ok);
  const hc = firstOf(st, (d) => d && d.type === 'cache'); at(hc); assert.ok(claimCache(st, hc.q, hc.r).ok);
  const vm = veinMapTarget(st); assert.ok(vm === null || vm.tier >= 4);
  // the abandoned mine: hasMine / levelInfo read the hex through the API
  const ab = firstOf(st, (d) => d && d.type === 'abandoned'); assert.ok(ab); assert.equal(hasMine(st, ab.q, ab.r), true); assert.ok(levelInfo(st, ab.q, ab.r));
  assert.equal(hasMine(st, dep.q, dep.r), false);
  pinNewMine(st, 123); assert.ok(st.mine.boosts);
  // the workshop and the mineral cache are not deposits / drills / biome sites / caches: none of those claims takes them
  for (const type of ['workshop', 'mineralCache']) {
    const w = firstOf(st, (d) => d && d.type === type); assert.ok(w, type + ' reachable'); at(w);
    assert.equal(claim(st, w.q, w.r).ok, false); assert.equal(claimDrill(st, w.q, w.r).ok, false); assert.equal(claimBiome(st, w.q, w.r).ok, false); assert.equal(claimSpecial(st, w.q, w.r).ok, false); assert.equal(claimAncientMap(st, w.q, w.r).ok, false);
    assert.equal(claimCache(st, w.q, w.r).ok, false);
    st.map.pos = { q: 0, r: 0 }; const adj = p.length ? w : w;
    assert.doesNotThrow(() => { const prev = st.map.pos; st.map.pos = prev; });
  }
  const st2 = newGame(55, { mapVersion: 3 }); st2.player.steps = 500;
  const wk = firstOf(st2, (d) => d && d.type === 'workshop'); const route = path(st2, { q: 0, r: 0 }, wk); let evs = []; for (const h of route) evs = evs.concat(stepTo(st2, h) || []);
  for (const e of evs.filter((x) => x.type === 'mineralCache')) assert.equal(hexOf(st2, e.q, e.r).disc.type, 'mineralCache');   // chunk 11b: the mineral cache is live (stepping on one is a find event, the card opens it)
  assert.ok(evs.some((e) => e.type === 'workshop' && e.q === wk.q && e.r === wk.r));   // chunk 10: the workshop is live, stepping on it is an event and it can be claimed
  const cw = claimWorkshop(st2, wk.q, wk.r); assert.equal(cw.ok, true); assert.equal(cw.line, 'diamondTip'); assert.equal(claimWorkshop(st2, wk.q, wk.r).reason, 'claimed');
});

test('the quality of a deposit follows the recipe shift and the lifts (Harvinainen near the start, in the jittered windows)', () => {
  let lifted = 0;
  for (let i = 1; i <= 50; i++) {
    const s = seedOf(i), w = world(s), info = worldInfo(s);
    for (const [k, tier] of info.lifts) { lifted++; const q = Math.floor(k / 131072) - 65536, r = (k % 131072) - 65536; assert.ok(qualityOf(w, q, r) >= tier); assert.equal(hexOf(w, q, r).disc.type, 'deposit'); }
  }
  assert.ok(lifted > 0);
  const lo = [], hi = [];
  for (let i = 1; i <= 120; i++) { const s = seedOf(i), w = world(s), rc = worldRecipe(s, 3); const t = reachList(w, 20).filter((h) => hexOf(w, h.q, h.r).disc && hexOf(w, h.q, h.r).disc.type === 'deposit').map((h) => qualityOf(w, h.q, h.r)); const m = t.reduce((a, b) => a + b, 0) / t.length; (rc.qualityShift < -0.5 ? lo : rc.qualityShift > 0.5 ? hi : []).push(m); }
  assert.ok(lo.length > 5 && hi.length > 5 && hi.reduce((a, b) => a + b) / hi.length > lo.reduce((a, b) => a + b) / lo.length, 'a higher qualityShift gives better deposits');
});

test('hexOf after warm-up costs well under 2 microseconds on average', () => {
  const st = newGame(4242, { mapVersion: 3 }), hs = within(0, 0, 30);
  for (const h of hs) hexOf(st, h.q, h.r);                                    // warm-up: builds the plan and fills the cache
  let n = 0, sink = 0; const t0 = process.hrtime.bigint();
  for (let k = 0; k < 100; k++) for (const h of hs) { sink += hexOf(st, h.q, h.r).passable ? 1 : 0; n++; }
  const us = Number(process.hrtime.bigint() - t0) / 1000 / n;
  assert.ok(us < 2, `${us.toFixed(3)} us per hexOf (${sink})`);
  const t1 = process.hrtime.bigint(); for (let k = 0; k < 100; k++) for (const h of hs) { passableOf(st, h.q, h.r); qualityOf(st, h.q, h.r); }
  assert.ok(Number(process.hrtime.bigint() - t1) / 1000 / (200 * hs.length) < 2);
});

test('the hexes are shared and frozen (a caller cannot corrupt the cache)', () => {
  const x = hexOf(world(3), 5, 5); assert.ok(Object.isFrozen(x)); assert.strictEqual(hexOf(world(3), 5, 5), x);
  const f = firstOf(world(3), (d) => d && d.type === 'deposit'); assert.ok(Object.isFrozen(hexOf(world(3), f.q, f.r).disc));
});

// ---- the frozen fixture: never change in place (a changed generator is a new map code) ----
for (const s of FIX_SEEDS) {
  test('frozen fixture mapv2-continent-v1: seed ' + s, () => {
    clearMapgen2Cache();
    const fx = FIXTURE[s], w = world(s);
    assert.deepEqual(recipeSummary(s), fx.recipe);
    const rows = within(0, 0, 20).sort((a, b) => a.q - b.q || a.r - b.r).map((h) => encodeHex(w, h.q, h.r));
    assert.equal(rows.length, fx.hexes.length);
    assert.deepEqual(rows, fx.hexes);
  });
}
