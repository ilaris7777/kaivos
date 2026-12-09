// Kartta 2, K5: bridges between islands (js/map/model/bridges.js): the price table, strict keys, build rules, the reached set, shortcuts, A* over bridges, the merchant on reached islands,
// the sanitizer, towers that reveal a whole island and code-1 / code-3 saves that must stay untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/map/model/islandgen.js';   // registers map code 2
import { bridgePrice, parseBridgeKey, bridgeKeyOf, sanitizeBridges, reachedIslands, bridgesVersion, canBuild, buildBridge, siteOf, sitesAtPier, frontierCells, silhouetteOf, islandList } from '../js/map/model/bridges.js';
import { hexOf, passableOf, pathOf, islandHexesOf } from '../js/map/model/mapApi.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { stepTo, travel } from '../js/map/model/travel.js';
import { sanitizeWanderer, pickHex, createWanderer } from '../js/map/model/wanderer.js';
import { islandAt, clearIslandCache } from '../js/map/model/islandgen.js';

const island = (seed = 2024) => newGame(seed, { mapVersion: 2 });
const stand = (st, e) => { st.map.pos = { q: e.q, r: e.r }; };
/** The pier of the start island for the bridge to cell `to`, and the other end. */
const siteTo = (st, to) => { const key = bridgeKeyOf('0,0', to), site = siteOf(st, key); const i = site.cells[0] === '0,0' ? 0 : 1; return { key, site, near: site.ends[i], far: site.ends[1 - i] }; };

test('the price table of the plan (L = 7): 1 500, 2 100, 2 950, 4 100, 5 750, 8 050, 11 300, 15 800, 22 150, 28 800, 35 400 ... 68 600 for the 16th', () => {
  const want = [1500, 2100, 2950, 4100, 5750, 8050, 11300, 15800, 22150, 28800, 35400];
  want.forEach((p, n) => assert.equal(bridgePrice(n, 7), p, 'n = ' + n));
  assert.equal(bridgePrice(15, 7), 68600);
  assert.equal(bridgePrice(0, 2), 1150); assert.equal(bridgePrice(0, 3), 1200);        // the length factor runs from x0.75 (2 hexes)
  for (let n = 0; n < 20; n++) assert.ok(bridgePrice(n + 1, 7) > bridgePrice(n, 7));      // it only ever grows (a sink forever), linearly after the 9th
  const d = (n) => bridgePrice(n + 1, 7) - bridgePrice(n, 7); assert.ok(Math.abs(d(12) - d(11)) <= 50 && Math.abs(d(13) - d(12)) <= 50, 'linear growth after the 9th bridge');
});

test('the length factor is capped: L = 11 and L = 17 cost the same (x1.2), and no bridge is cheaper than x0.75', () => {
  for (const n of [0, 1, 5, 9]) { assert.equal(bridgePrice(n, 17), bridgePrice(n, 11)); assert.ok(Math.abs(bridgePrice(n, 11) / bridgePrice(n, 7) - 1.2) < 0.01, 'n = ' + n); }
  assert.equal(bridgePrice(0, 11), 1800); assert.equal(bridgePrice(0, 17), 1800);
  assert.ok(bridgePrice(0, 2) / bridgePrice(0, 7) > 0.74 && bridgePrice(0, 2) / bridgePrice(0, 7) < 0.78);
});

test('keys are parsed strictly and rewritten canonically (sorted pair of lattice neighbours, whole numbers only)', () => {
  assert.deepEqual(parseBridgeKey('1,0|0,0').key, '0,0|1,0');
  assert.equal(parseBridgeKey('0,0|1,0').key, '0,0|1,0'); assert.equal(parseBridgeKey('-1,0|0,0').key, '-1,0|0,0'); assert.equal(parseBridgeKey('0,0|-1,1').key, '-1,1|0,0');
  for (const bad of ['', 'x', '0,0', '0,0|2,0', '0,0|0,0', '0,0|1,0|2,0', '01,0|0,0', '+1,0|0,0', ' 1,0|0,0', '1.0,0|0,0', '1e0,0|0,0', '-0,0|1,0', '0,0|1', '0,0|1,0,0', '1,0|0,0 ', '99999,0|99999,1', null, undefined, 5, {}, ['0,0|1,0']]) assert.equal(parseBridgeKey(bad), null, String(bad));
  assert.equal(bridgeKeyOf('1,0', '0,0'), '0,0|1,0'); assert.equal(bridgeKeyOf('0,0', '2,0'), null);
});

test('sanitizeBridges: canonical, deduplicated, valid neighbour pairs only, joined to the start island, build order kept', () => {
  assert.deepEqual(sanitizeBridges(['1,0|0,0', '0,0|1,0', '0,0|2,0', 'junk', 7, null, '1,0|2,-1', '5,5|5,6', '0,1|1,0']), ['0,0|1,0', '1,0|2,-1', '0,1|1,0']);
  assert.deepEqual(sanitizeBridges('nope'), []); assert.deepEqual(sanitizeBridges(undefined), []);
  assert.deepEqual(sanitizeBridges(['2,-1|1,0', '1,0|0,0']), ['0,0|1,0', '1,0|2,-1']);          // a bridge listed before the one it hangs on is still kept
  const loaded = migrate({ v: island().v, state: Object.assign(island(), { map: Object.assign(island().map, { bridges: ['1,0|0,0', 'x', '0,0|1,0', '3,3|3,4'] }) }) });
  assert.deepEqual(loaded.map.bridges, ['0,0|1,0']);
});

test('code-1 and code-3 saves have no bridges: the sanitizer drops any, newGame makes none, passability is untouched', () => {
  const s1 = newGame(5); assert.equal('bridges' in s1.map, false);
  assert.equal('bridges' in newGame(5, { mapVersion: 3 }).map, false);
  assert.deepEqual(island().map.bridges, []);
  for (const v of [1, 3]) { const st = newGame(7, { mapVersion: v }); st.map.bridges = ['0,0|1,0']; const out = migrate({ v: st.v, state: st }); assert.equal('bridges' in out.map, false); assert.equal(out.map.version, v); }
  const a = newGame(9), b = newGame(9); b.map.bridges = ['0,0|1,0'];
  for (const [q, r] of [[0, 0], [3, 4], [-6, 2], [10, -3]]) assert.equal(passableOf(a, q, r), passableOf(b, q, r));
});

test('build rules: not on a laituri, not enough money, already built; a successful build takes the price and records the key', () => {
  const st = island(), T = siteTo(st, '1,0');
  st.money = 1e6;
  assert.equal(canBuild(st, T.key).reason, 'pier');                                  // at home, not on the laituri
  assert.equal(buildBridge(st, T.key).ok, false); assert.deepEqual(st.map.bridges, []); assert.equal(st.money, 1e6);
  stand(st, T.far); assert.equal(canBuild(st, T.key).reason, 'pier');               // the far end belongs to an island you have not reached
  stand(st, T.near);
  st.money = bridgePrice(0, T.site.length) - 1; assert.equal(canBuild(st, T.key).reason, 'money'); assert.equal(buildBridge(st, T.key).ok, false); assert.deepEqual(st.map.bridges, []);
  st.money = bridgePrice(0, T.site.length) + 100;
  const arr = st.map.bridges, c = canBuild(st, T.key); assert.equal(c.ok, true); assert.equal(c.price, bridgePrice(0, T.site.length)); assert.equal(c.shortcut, false);
  const r = buildBridge(st, T.key); assert.equal(r.ok, true);
  assert.equal(st.money, 100); assert.deepEqual(st.map.bridges, [T.key]); assert.notEqual(st.map.bridges, arr, 'a new array, so every cache sees the change');
  assert.equal(canBuild(st, T.key).reason, 'built'); st.money = 1e6; assert.equal(buildBridge(st, T.key).ok, false); assert.equal(st.map.bridges.length, 1);
  assert.equal(canBuild(st, 'junk').reason, 'key'); assert.equal(canBuild(st, '1,0|0,0').reason, 'key', 'only the canonical key builds');
  const cont = newGame(3); assert.equal(canBuild(cont, T.key).reason, 'map');
});

test('the second bridge costs the next price step, and the price depends on the sea length of the site', () => {
  const st = island(); st.money = 1e6;
  const A = siteTo(st, '1,0'), B = siteTo(st, '0,1');
  stand(st, A.near); assert.equal(buildBridge(st, A.key).ok, true);
  stand(st, B.near); const c = canBuild(st, B.key); assert.equal(c.price, bridgePrice(1, B.site.length)); assert.equal(c.n, 1);
  const before = st.money; assert.equal(buildBridge(st, B.key).ok, true); assert.equal(before - st.money, bridgePrice(1, B.site.length));
});

test('reached islands are derived from the bridges (flood fill from the start island), shortcuts add none and are allowed', () => {
  const st = island(); st.money = 1e7;
  assert.deepEqual([...reachedIslands(st)], ['0,0']); assert.equal(bridgesVersion(st), 0);
  const A = siteTo(st, '1,0'); stand(st, A.near); buildBridge(st, A.key);
  assert.deepEqual([...reachedIslands(st)].sort(), ['0,0', '1,0']); const v1 = bridgesVersion(st); assert.ok(v1 > 0);
  const B = siteTo(st, '0,1'); stand(st, B.near); buildBridge(st, B.key);
  assert.deepEqual([...reachedIslands(st)].sort(), ['0,0', '0,1', '1,0']); assert.ok(bridgesVersion(st) > v1);
  // the shortcut: 1,0 and 0,1 are lattice neighbours and both reached
  const key = bridgeKeyOf('1,0', '0,1'), site = siteOf(st, key); assert.ok(site, 'neighbour cells');
  const i = site.cells.indexOf('1,0'); stand(st, site.ends[i]);
  const c = canBuild(st, key); assert.equal(c.ok, true); assert.equal(c.shortcut, true);
  buildBridge(st, key); assert.deepEqual([...reachedIslands(st)].sort(), ['0,0', '0,1', '1,0']); assert.equal(st.map.bridges.length, 3);
  assert.ok(frontierCells(st).every((c) => !reachedIslands(st).has(c)));
  assert.ok(frontierCells(st).includes('1,-1') && frontierCells(st).includes('2,0'));   // every unreached lattice neighbour of a reached island
  const list = islandList(st); assert.equal(list.filter((x) => x.reached).length, 3); assert.equal(list[0].cell, '0,0');
  // a flat-out wrong list does not reach anything
  const bad = island(); bad.map.bridges = ['5,5|5,6', 'x']; assert.deepEqual([...reachedIslands(bad)], ['0,0']);
});

test('a silhouette has shape, size class, biome and ring; the flag marks only islands that hold a guarantee', () => {
  const st = island(2024);
  for (const c of frontierCells(st)) {
    const s = silhouetteOf(st, c); assert.ok(s && s.hexes.length >= 8 && s.coast.length > 0); assert.equal(s.ring, 1); assert.ok(['luoto', 'pieni', 'keski', 'suuri'].includes(s.sizeClass)); assert.equal(typeof s.landmark, 'boolean');
    assert.ok(s.size === s.hexes.length);
  }
  let flagged = 0, plain = 0;
  for (let seed = 1; seed <= 20; seed++) for (const c of frontierCells(island(seed))) (silhouetteOf(island(seed), c).landmark ? flagged++ : plain++);
  assert.ok(flagged > 5 && plain > 5, flagged + '/' + plain);
});

test('A* crosses a built bridge and never an unbuilt sea; walking a bridge hex costs one step like land', () => {
  const st = island(), T = siteTo(st, '1,0'); st.money = 1e6; st.player.steps = 500;
  assert.deepEqual(pathOf(st, { q: 0, r: 0 }, T.far), []);
  stand(st, T.near); buildBridge(st, T.key);
  const p = pathOf(st, T.near, T.far); assert.equal(p.length, T.site.length + 1); assert.deepEqual(p[p.length - 1], T.far);
  for (const h of T.site.hexes) { assert.equal(hexOf(st, h.q, h.r).terrain, 'sea'); assert.equal(passableOf(st, h.q, h.r), true); }
  const full = pathOf(st, { q: 0, r: 0 }, T.far); assert.ok(full.length > 0 && full.every((h) => passableOf(st, h.q, h.r)));
  const steps0 = st.player.steps; const ev = travel(st, p); assert.equal(ev.stopped, false); assert.equal(steps0 - st.player.steps, p.length); assert.deepEqual(st.map.pos, T.far);
  // other bridges stay closed
  const other = siteTo(st, '0,1'); assert.deepEqual(pathOf(st, T.far, other.far), []); assert.equal(stepTo(Object.assign(island(), { player: { steps: 5 } }), T.site.hexes[0]), null);
});

test('the merchant: his reach set follows the bridges (cache keyed on their version), he may stand on a reached island and nowhere else, and the sanitizer repairs him', () => {
  const st = island(), T = siteTo(st, '1,0'); st.money = 1e6;
  const isl1 = islandAt(st.seed, 1, 0).hexes.filter((h) => !hexOf(st, h.q, h.r).disc && hexOf(st, h.q, h.r).passable)[3];
  const raw = { q: isl1.q, r: isl1.r, moves: 4 };
  const before = sanitizeWanderer(raw, st); assert.ok(before.q !== isl1.q || before.r !== isl1.r, 'an unreached island is not his place');
  assert.equal(hexOf(st, before.q, before.r).island, '0,0');
  stand(st, T.near); buildBridge(st, T.key);
  const after = sanitizeWanderer(raw, st); assert.deepEqual([after.q, after.r], [isl1.q, isl1.r]); assert.equal(after.moves, 4);
  // every stop over many moves is on a reached land hex, and now and then on the new island (deterministic per move counter)
  const reached = reachedIslands(st); let pos = { q: 1, r: 0 }, seenNew = false;
  stand(st, { q: 0, r: 0 });
  for (let m = 1; m <= 300; m++) {
    const h = pickHex(st, pos, m, st.map.pos); assert.deepEqual(h, pickHex(st, pos, m, st.map.pos), 'deterministic');
    const hx = hexOf(st, h.q, h.r); assert.ok(hx.island && reached.has(hx.island) && hx.passable, m + ' ' + JSON.stringify(h)); assert.ok(!hx.disc);
    if (hx.island === '1,0') seenNew = true; pos = h;
  }
  assert.ok(seenNew, 'he sails to the new island');
  // with no bridges he never leaves the start island
  const st0 = island(); let p0 = { q: 1, r: 0 };
  for (let m = 1; m <= 100; m++) { p0 = pickHex(st0, p0, m, st0.map.pos); assert.equal(hexOf(st0, p0.q, p0.r).island, '0,0'); }
  const fresh = createWanderer(st0); assert.equal(hexOf(st0, fresh.q, fresh.r).island, '0,0');
});

test('the merchant of a continent game is exactly as before (within 8 of home), whatever the state says about bridges', () => {
  const st = newGame(42); st.map.bridges = ['0,0|1,0'];
  let p = { q: 1, r: 0 };
  for (let m = 1; m <= 80; m++) { p = pickHex(st, p, m, st.map.pos); assert.ok(Math.abs(p.q) + Math.abs(p.r) + Math.abs(p.q + p.r) <= 16); }
});

test('a tower on an island map reveals radius 5 and its whole island (hexes and the sea ring around them)', () => {
  let found = null;
  for (let seed = 1; seed < 400 && !found; seed++) { const st = island(seed); for (const h of islandAt(seed, 0, 0).hexes) { const d = hexOf(st, h.q, h.r).disc; if (d && d.type === 'tower') { found = { seed, h }; break; } } }
  assert.ok(found, 'a start island with a tower exists'); const st = island(found.seed), { h } = found;
  const nb = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([a, b]) => ({ q: h.q + a, r: h.r + b })).find((x) => passableOf(st, x.q, x.r));
  stand(st, nb); st.player.steps = 5; const before = st.map.explored.length;
  const ev = stepTo(st, h); assert.ok(ev.some((e) => e.type === 'tower'));
  const ex = new Set(st.map.explored); assert.ok(st.map.explored.length > before);
  for (const x of islandAt(found.seed, 0, 0).hexes) assert.ok(ex.has(x.q + ',' + x.r), 'island hex ' + x.q + ',' + x.r);
  assert.ok(islandHexesOf(st, h.q, h.r).length >= 91 && islandHexesOf(st, 40, 40).length === 0);
  // a continent tower reveals radius 5 only
  assert.deepEqual(islandHexesOf(newGame(3), 1, 1), []);
});

test('bridges survive save and load unchanged, and a reloaded game walks them', () => {
  const st = island(), T = siteTo(st, '1,0'); st.money = 1e6; stand(st, T.near); buildBridge(st, T.key);
  const copy = JSON.parse(JSON.stringify(st)); const out = migrate({ v: copy.v, state: copy });
  assert.deepEqual(out.map.bridges, [T.key]); assert.equal(passableOf(out, T.site.hexes[0].q, T.site.hexes[0].r), true);
  assert.deepEqual([...reachedIslands(out)].sort(), ['0,0', '1,0']);
});

test('sitesAtPier lists the bridges a laituri serves, with the island they lead to', () => {
  const st = island(), T = siteTo(st, '1,0');
  const at = sitesAtPier(st, T.near.q, T.near.r); assert.ok(at.some((x) => x.site.key === T.key && x.to === '1,0' && x.from === '0,0'));
  assert.deepEqual(sitesAtPier(st, 0, 0), []); assert.deepEqual(sitesAtPier(newGame(2), 0, 0), []);
  clearIslandCache(); assert.ok(sitesAtPier(st, T.near.q, T.near.r).length >= 1);
});
