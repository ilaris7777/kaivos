// Kartta 2 variety harness: node tools/mapv2-sim.mjs [seeds=200] [--hex]
// Prints the plan's section 3 table for the recipe-level metrics (theme rate, scarce biomes, density spreads, style mix, terrain) of both map types, plus the needed-minerals verdict.
// `--hex` adds the hex level of every map type whose generator is registered (K3: code 3, js/map/model/mapgen2.js; K4 adds code 2 the same way in HEX_SETUP): the section 3 targets measured on the real
// hexes (find CVs, biome shares, first biome, site distances, passable CV), the fairness of the section 1 guarantees (every seed must pass) and the needed-minerals check on the real hexes
// (tools/mapv2-fair.mjs). Code 3: 200 seeds take ~15 s with --hex.
import { worldRecipe } from '../js/map/model/recipe.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { neededMinerals } from '../js/map/data/neededMinerals.js';
import { BIOMES_V2, DENSITY_CATS, THEMES } from '../js/map/data/mapv2.js';
import { hexOf } from '../js/map/model/mapApi.js';
import { within } from '../js/map/model/hex.js';
import { fairness, hexMetrics, neededReal, stat as hstat, islandStats, tierShares, ISLAND_WINDOW } from './mapv2-fair.mjs';
import { TIER_TABLE } from '../js/map/data/islands.js';
// HEX_SETUP: K3 / K4 add their generator imports here (each registers itself with registerMapGenerator at module load).
import '../js/map/model/mapgen2.js';                 // K3: map code 3
import '../js/map/model/islandgen.js';               // K4: map code 2
const HEX_READY = { 3: true, 2: true };

const N = +process.argv.find((a) => /^\d+$/.test(a)) || 200, HEX = process.argv.includes('--hex');
const seedOf = (i) => (i * 2654435761) >>> 0;
const stat = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length), s = [...v].sort((a, b) => a - b);
  return { mean: +m.toFixed(3), cv: +(sd / (m || 1)).toFixed(2), p10: +s[Math.floor(v.length * 0.1)].toFixed(3), p90: +s[Math.floor(v.length * 0.9)].toFixed(3) }; };
const t0 = Date.now();
let failed = false;

for (const code of [3, 2]) {
  const recs = []; for (let i = 1; i <= N; i++) recs.push(worldRecipe(seedOf(i), code));
  const type = code === 2 ? 'Saaristo (2)' : 'Manner (3)';
  console.log(`\n=== ${type}: ${N} seeds, recipe level ===`);
  const themed = recs.filter((r) => r.theme).length;
  console.log(`theme rate ${(100 * themed / N).toFixed(1)} % (target 20); per theme:`, Object.fromEntries(THEMES.map((t) => [t.id, recs.filter((r) => r.theme && r.theme.id === t.id).length])));
  console.log('scarce biomes per map:', Object.fromEntries([0, 1, 2, 3, 4].map((k) => [k, recs.filter((r) => r.scarce.length === k).length])), '| min non-scarce', Math.min(...recs.map((r) => BIOMES_V2.length - r.scarce.length)));
  const rows = {};
  for (const c of DENSITY_CATS) rows['density ' + c] = stat(recs.map((r) => r.density[c]));
  rows['home share'] = stat(recs.map((r) => r.homeShare));
  rows['lake threshold'] = stat(recs.map((r) => r.terrain.lake));
  rows['mountain threshold'] = stat(recs.map((r) => r.terrain.mountain));
  rows['quality shift'] = stat(recs.map((r) => r.qualityShift));
  rows[code === 2 ? 'island spacing' : 'region cell'] = stat(recs.map((r) => (code === 2 ? r.spacing : r.cell)));
  console.table(rows);
  // §3 rows that the recipe alone answers: the identity of the strongest non-scarce biome (the first biome's identity is bounded by it) must not exceed 25 %
  const top = {}; for (const r of recs) { const b = BIOMES_V2.reduce((x, y) => (r.biomeW[y] > r.biomeW[x] ? y : x)); top[b] = (top[b] || 0) + 1; }
  const topMax = Math.max(...Object.values(top)) / N;
  console.log('strongest biome identity:', Object.fromEntries(Object.entries(top).map(([k, v]) => [k, +(100 * v / N).toFixed(0) + '%'])), topMax <= 0.3 ? 'ok (<= 30 %: themes tilt it)' : 'TOO PEAKED');
  if (topMax > 0.3) failed = true;
  console.log('styles deposit:', ['scatter', 'cluster', 'veins'].map((s) => s + ' ' + recs.filter((r) => r.style.deposit === s).length).join(', '));
  const vi = recs.map((r) => neededMineralsReachable(r)).filter((x) => !x.ok);
  console.log(`needed minerals (per recipe): ${vi.length ? 'FAIL on ' + vi.length + ' seeds' : 'pass on all ' + N + ' seeds'}`);
  if (vi.length) failed = true;
  if (HEX && HEX_READY[code]) {
    const M = []; for (let i = 1; i <= N; i++) M.push(hexMetrics(seedOf(i), code));
    const rows = {}, ok = (c) => (c ? 'ok' : 'MISS');
    const dep = hstat(M.map((m) => m.counts.deposit || 0));
    rows['deposits d<=20: CV (p10-p90)'] = { value: `${dep.cv} (${dep.p10}-${dep.p90})`, target: 'CV >= 0.30', verdict: ok(dep.cv >= 0.3) };
    const cats = ['relic', 'tower', 'drill', 'geode', 'pipe', 'ancientMap', 'abandoned', 'cache', 'workshop', 'mineralCache'], cvs = cats.map((c) => [c, hstat(M.map((m) => m.counts[c] || 0)).cv]);
    rows['other finds: lowest CV'] = { value: cvs.reduce((a, b) => (b[1] < a[1] ? b : a)).join(' '), target: 'CV >= 0.40 each', verdict: ok(cvs.every(([, v]) => v >= 0.4)) };
    const reg = ['bog', 'karst', 'desert', 'volcanic', 'fells'], sh = reg.map((b) => [b, hstat(M.map((m) => m.shares[b]))]);
    rows['biome share p10 (5 region biomes)'] = { value: sh.map(([b, x]) => b + ' ' + (100 * x.p10).toFixed(1) + '%').join(', '), target: 'p10 <= 2 %', verdict: ok(sh.every(([, x]) => x.p10 <= 0.02)) };
    rows['biome share p90 (5 region biomes)'] = { value: sh.map(([b, x]) => b + ' ' + (100 * x.p90).toFixed(1) + '%').join(', '), target: 'p90 >= 12 %', verdict: ok(sh.every(([, x]) => x.p90 >= 0.12)) };
    const top = {}; for (const m of M) top[m.firstBiome] = (top[m.firstBiome] || 0) + 1;
    const topMax = Math.max(...Object.values(top)) / N;
    rows['first biome identity: top share'] = { value: Object.entries(top).sort((a, b) => b[1] - a[1]).map(([b, n]) => b + ' ' + (100 * n / N).toFixed(0) + '%').join(', '), target: 'no biome > 25 %', verdict: ok(topMax <= 0.25) };
    const dist = hstat(M.map((m) => m.distinct));
    rows['distinct biomes with a site d<=20'] = { value: `p10 ${dist.p10}, p90 ${dist.p90}`, target: 'p10 <= 3, p90 >= 5', verdict: ok(dist.p10 <= 3 && dist.p90 >= 5) };
    const ps = hstat(M.map((m) => m.pass));
    rows['passable share: CV'] = { value: `${ps.cv} (mean ${ps.mean})`, target: 'CV >= 0.10', verdict: ok(ps.cv >= 0.1) };
    const widths = BIOMES_V2.map((b) => { const v = M.map((m) => m.first[b]).filter((x) => x != null); const st = hstat(v); return [b, +(st.p90 - st.p10).toFixed(0)]; });
    rows['site distance per biome: p10-p90 width'] = { value: widths.map(([b, w]) => b + ' ' + w).join(', '), target: 'width >= 10', verdict: ok(widths.every(([, w]) => w >= 10)) };
    console.log(`hex level of map code ${code} (real hexes via mapApi, ${code === 2 ? 'rings 0-3: 37 islands' : 'd <= 20'}):`); console.table(rows);
    for (const r of Object.values(rows)) if (r.verdict !== 'ok') failed = true;
    const fails = {}; let bad = 0;
    for (let i = 1; i <= N; i++) { const f = fairness(seedOf(i), code); if (!f.ok) { bad++; for (const x of f.fails) fails[x] = (fails[x] || 0) + 1; } }
    console.log(`fairness (section 1 guarantees on the real hexes): ${bad ? 'FAIL on ' + bad + ' seeds ' + JSON.stringify(fails) : 'all ' + N + ' seeds pass'}`);
    if (bad) failed = true;
    const nr = {}; for (let i = 1; i <= N; i++) for (const r of neededReal(seedOf(i), code)) { const e = (nr[r.mat] = nr[r.mat] || { stage: r.stage, via: r.via, window: r.window, miss: 0 }); if (!r.ok) e.miss++; }
    const missing = Object.entries(nr).filter(([, e]) => e.miss);
    console.log(`needed minerals on real hexes: ${missing.length ? 'FAIL ' + JSON.stringify(Object.fromEntries(missing)) : 'every one of ' + Object.keys(nr).length + ' reachable within its window on all ' + N + ' seeds'}`);
    if (code === 2) {                                                  // the island geometry and the quality table (plan decision 9), the early window is the start island + ring 1
      const seeds = Array.from({ length: 20 }, (_, i) => seedOf(i + 1)), g = islandStats(seeds);
      console.log(`islands (rings 1-4, 20 seeds): size mean ${g.sizes.mean.toFixed(1)} (plan 49), median ${g.sizes.median} (46), range ${g.sizes.min}-${g.sizes.max} (8-110); bridge length median ${g.gaps.median} (7), 4-9 share ${(100 * g.gaps.share49).toFixed(0)} % (80), range ${g.gaps.min}-${g.gaps.max} (2-11)`);
      const tr = {}; for (const k of [0, 1, 2, 3]) { const t = tierShares(seeds, k); tr['ring ' + k] = { n: t.n, real: t.pct.map((x) => x.toFixed(1)).join(' / '), plan: TIER_TABLE[k].join(' / ') }; }
      console.log('deposit quality by ring, percent Perus / Tavall. / Epätav. / Harvin. / Eeppinen / Legend. / Myytt. (20 seeds):'); console.table(tr);
      const first = { coal: 0, iron: 0, copper: 0, tin: 0, quartz: 0 }; for (let i = 1; i <= N; i++) { const rr = neededReal(seedOf(i), 2); for (const m of Object.keys(first)) if (rr.find((x) => x.mat === m).ok) first[m]++; }
      console.log(`needed minerals by ring windows (early ring <= ${ISLAND_WINDOW.early}, mid <= ${ISLAND_WINDOW.mid}, late <= ${ISLAND_WINDOW.late}); tier-2 minerals within the early window: ` + Object.entries(first).map(([m, n]) => `${m} ${n}/${N}`).join(', '));
    }
    const tier2 = ['coal', 'iron', 'copper', 'tin', 'quartz'].map((m) => `${m}: ${N - nr[m].miss}/${N}`).join(', ');
    console.log('tier-2 minerals reachable within the early window (d <= 15):', tier2);
    if (missing.length) failed = true;
  } else if (HEX) console.log(`(hex level of map code ${code}: no generator yet, K4)`);
}

console.log('\n=== needed minerals, worst case (any biome may be scarce, density at its lowest, themes included) ===');
const worst = neededMineralsReachable(null);
console.table(worst.rows.map((r) => ({ mat: r.mat, stage: r.stage, via: r.via, biomes: (r.biomes || []).join('/'), 'window d': r.window, 'reach d': r.reach, 'expected finds': r.expected == null ? '' : +r.expected.toFixed(1), verdict: r.verdict, by: r.by })));
console.log(`needed minerals: ${neededMinerals().length}; violations: ${worst.violations.length}; warnings: ${worst.warnings.length}`);
for (const v of worst.violations) console.log('VIOLATION', v);
if (!worst.ok) failed = true;
// the 50-level ladder's key slots (one option of each must be reachable); strict = a geode / ancient / biome mineral does not count before the late stage
const strictWorst = neededMineralsReachable(null, neededMinerals(), { strict: true });
console.log(`key slots: ${worst.slots.length}; without a passing option: ${worst.slots.filter((x) => !x.ok).length}; strict reading: ${strictWorst.slots.filter((x) => !x.ok).length} (first passing option is a later one in ${strictWorst.slots.filter((x) => x.pass > 0).length})`);
for (const v of strictWorst.violations) console.log('STRICT VIOLATION', v);
if (!strictWorst.ok) failed = true;
console.log(`\n${((Date.now() - t0) / 1000).toFixed(2)} s`);
process.exit(failed ? 1 : 0);
