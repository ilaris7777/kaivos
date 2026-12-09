// Phase 4.5 chunk 1: deep engine. Uncapped v6 depth, v6 hardness curve, row-local dev generator (gen6), in-place deepening, chunk-canvas LRU, RLE delta chunks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { DEPTH, depthFor, depthHardMul, effHardness } from '../js/mine/data/depth.js';
import { generate, heightFor, BEDROCK_ROWS, GEN_VERSION, checksum } from '../js/mine/model/gen.js';
import { generateRows, layout6, SETTLE_END } from '../js/mine/model/gen6.js';
import { createMine, deepen, canDeepen, getDelta, applyDelta, rleEnc, rleDec } from '../js/mine/model/mine.js';
import { hitStrength } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { createChunkCache, MAX_CHUNK_CANVASES } from '../js/mine/art/chunkCache.js';
import { claimDrill, mineDepth, drillCount } from '../js/map/model/claims.js';
import { hexAt } from '../js/map/model/mapgen.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { sanitizeChamber } from '../js/shared/migrate.js';
import { initChunks } from '../js/mine/model/sand.js';
import { placeElevator } from '../js/mine/model/elevatorBuild.js';
import { sanitizeElevator } from '../js/mine/model/elevator.js';
import { estimateIncome } from '../js/shop/model/orders.js';
import fi from '../js/shared/text/fi.js';

const OPTS = { seed: 777, w: 480, boosts: {}, genVersion: 6, dev6: true };
const rows = (f, n) => [f.mat.subarray(0, n * f.w), f.den.subarray(0, n * f.w)];
const sameRows = (a, b, n) => { const [am, ad] = rows(a, n), [bm, bd] = rows(b, n); return checksum(am) === checksum(bm) && checksum(ad) === checksum(bd) && Buffer.compare(Buffer.from(am), Buffer.from(bm)) === 0 && Buffer.compare(Buffer.from(ad), Buffer.from(bd)) === 0; };

test('save version and generator version are untouched', () => {
  assert.equal(SAVE_VERSION, 21); assert.equal(GEN_VERSION, 7);
});

test('depthFor: uncapped for v6, capped at 150 m for older mines', () => {
  assert.equal(depthFor(0), 50); assert.equal(depthFor(10), 150); assert.equal(depthFor(25), 150); assert.equal(depthFor(25, 5), 150);
  assert.equal(depthFor(25, 6), 300); assert.equal(depthFor(55, 6), 600); assert.equal(depthFor(100, 6), 1050); assert.equal(depthFor(10, 6), 150);
});

test('old mines stop at 150 m while the drill count keeps growing (claimDrill never refuses with max)', () => {
  const st = newGame(4242); st.map.drills = []; st.mine.genVersion = 5;   // (a new game starts a v6 mine; this is about the old, capped ones)
  const sites = []; for (let q = -40; q <= 40 && sites.length < 14; q++) for (let r = -40; r <= 40 && sites.length < 14; r++) { const h = hexAt(4242, q, r); if (h.disc && h.disc.type === 'drill') sites.push({ q, r }); }
  assert.ok(sites.length >= 13, 'enough drill sites');
  for (const s of sites) { st.map.pos = { ...s }; const r = claimDrill(st, s.q, s.r); assert.equal(r.ok, true, JSON.stringify(r)); }
  assert.equal(drillCount(st), sites.length); assert.ok(sites.length > 10);
  assert.equal(mineDepth(st), 150);                       // genVersion 5: capped
  st.mine.genVersion = 6;
  assert.equal(mineDepth(st), 50 + 10 * sites.length);    // the same banked sites give the deeper v6 mine
  st.map.pos = { ...sites[0] }; assert.equal(claimDrill(st, sites[0].q, sites[0].r).reason, 'claimed');
});

test('estimateIncome and sanitizeChamber still behave with deep mines', () => {
  const a = newGame(1); a.map.drills = Array.from({ length: 10 }, (_, i) => 'd' + i);
  const b = newGame(1); b.map.drills = Array.from({ length: 40 }, (_, i) => 'd' + i); b.mine.genVersion = 6;
  const c = newGame(1); c.map.drills = Array.from({ length: 40 }, (_, i) => 'd' + i);
  assert.ok(Number.isFinite(estimateIncome(b)) && estimateIncome(b) >= estimateIncome(a)); assert.equal(estimateIncome(c), estimateIncome(a));
  assert.equal(sanitizeChamber({ x: 80, y: 24 + 4 * 400, d: 500 }, 160, 450).d, 450);          // a deep mine's chamber may sit below 150 m
  assert.equal(sanitizeChamber({ x: 80, y: 24 + 4 * 400 }, 160, 100).y, 24 + 4 * 100 - 8);   // clamped to the mine's own depth
  const old = sanitizeChamber({ x: 80, y: 5000, d: 900 }, 160, 150); assert.ok(old.y <= 24 + 150 * 4); assert.equal(old.d, 150);
});

test('effHardness: v6 curve (40, 150, 520, 1000 m) and v2-v5 unchanged', () => {
  const g = MATERIALS[MAT_INDEX.granite], H = g.hardness, v6 = (d) => effHardness(H, g.cls, d, 6) / H;
  assert.equal(v6(40), 1); assert.equal(v6(0), 1);
  assert.ok(Math.abs(v6(150) - 1.88) < 1e-9);                 // 1 + 0.008 * 110
  assert.ok(Math.abs(v6(300) - (1.88 + 0.45)) < 1e-9);
  assert.ok(v6(520) > 2.98 && v6(520) <= 3);                  // cap reached at about 520 m
  assert.equal(v6(1000), 3); assert.equal(v6(4000), 3);
  for (const d of [0, 40, 41, 100, 150, 300, 520, 1000]) for (const gv of [0, 2, 3, 4, 5]) assert.equal(depthHardMul(d, gv), d > 40 ? 1 + 0.008 * (d - 40) : 1, `v${gv} @${d}`);   // exactly today's formula (uncapped)
  assert.equal(effHardness(1, 'soil', 800, 6), 1); assert.equal(effHardness(1, 'soil', 800, 5), 1);
  // hitStrength: gv is the 5th argument; no gv = old behaviour
  const t = TOOLS.pickaxe, m = MAT_INDEX.granite;
  assert.equal(hitStrength(t, m, 520, 0), hitStrength(t, m, 520, 0, 5));
  assert.ok(hitStrength(t, m, 520, 0, 6) > hitStrength(t, m, 520, 0, 5) * 1.3);
  assert.equal(hitStrength(t, m, 1000, 0, 6), hitStrength(t, m, 700, 0, 6));
});

test('gen6 dev generator: deterministic, the flag is no longer needed', () => {
  const o = { ...OPTS, h: heightFor(120) };
  const a = generate(o), b = generate(o);
  assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den));
  const noFlag = generate({ ...o, dev6: false }), v5 = generate({ ...o, genVersion: 5 });
  assert.equal(checksum(noFlag.mat), checksum(a.mat), 'the dev flag no longer matters: v6 is the current generator'); assert.notEqual(checksum(noFlag.mat), checksum(v5.mat));
  assert.equal(a.h, o.h); assert.ok(a.trees.length > 0); assert.equal(a.shop.y, 24);
  const ids = new Set(a.mat); assert.ok(ids.has(MAT_INDEX.coal) && ids.has(MAT_INDEX.bedrock) && ids.has(MAT_INDEX.granite));
});

test('gen6 is row-local: a 300 m mine equals the top rows of a 500 m mine (except the bedrock rows), in every biome', () => {
  for (const biome of ['home', 'bog', 'karst', 'desert', 'volcanic']) {
    const o = { ...OPTS, biome, unlocked: undefined }, a = generate({ ...o, h: heightFor(300) }), b = generate({ ...o, h: heightFor(500) });
    const n = a.h - BEDROCK_ROWS;
    assert.ok(sameRows(a, b, n), 'rows 0..' + n + ' differ in ' + biome);
    assert.equal(a.mat[(a.h - 1) * a.w + 10], MAT_INDEX.bedrock); assert.notEqual(b.mat[(a.h - 1) * a.w + 10], MAT_INDEX.bedrock);
    assert.equal(a.surface.join(), b.surface.join()); assert.equal(JSON.stringify(a.trees), JSON.stringify(b.trees));
  }
});

test('generateRows fills any row range into existing arrays exactly like the full generation', () => {
  const h = heightFor(200), full = generate({ ...OPTS, h }), w = full.w;
  const { surface } = layout6(OPTS.seed, w);
  const mat = new Uint8Array(w * h).fill(9), den = new Uint8Array(w * h).fill(9), prot = new Uint8Array(w * h).fill(1);
  const op = { ...OPTS, h, mat, den, prot, surface, biome: 'home' };
  generateRows(op, 0, SETTLE_END + 40);                       // settle window covered by the first call
  for (let y = SETTLE_END + 40; y < h; y += 97) generateRows(op, y, y + 97);
  assert.equal(Buffer.compare(Buffer.from(mat), Buffer.from(full.mat)), 0); assert.equal(Buffer.compare(Buffer.from(den), Buffer.from(full.den)), 0); assert.equal(Buffer.compare(Buffer.from(prot), Buffer.from(full.prot)), 0);
});

test('deepen in place == fresh generation (plus the delta) for the overlapping cells', async () => {
  const seed = 31337, d0 = 50, d1 = 190;
  const base = { seed, boosts: {}, unlocked: undefined, w: 320, genVersion: 6, biome: 'home', dev6: true };
  const m = await createMine({ ...base, h: heightFor(d0) });
  assert.ok(canDeepen(m)); assert.equal(m.genVersion, 6);
  // play a little: dig a pocket (mat / den / build changes) in two chunks
  const w = m.w, dug = [];
  for (let y = 60; y < 70; y++) for (let x = 40; x < 60; x++) { const i = y * w + x; if (m.mat[i]) { m.mat[i] = 0; m.den[i] = 0; dug.push(i); } }
  m.build[80 * w + 100] = 1; m.changed[1 * m.cx + 1] = 1; m.changed[2 * m.cx + 1] = 1; m.changed[2 * m.cx + 3] = 1; m.changed[2 * m.cx + 0] = 1;
  const delta = getDelta(m), oldH = m.h, oldCy = m.cy;
  const prevMat = m.mat.slice(0, (oldH - BEDROCK_ROWS) * w);
  assert.ok(deepen(m, heightFor(d1)));
  assert.equal(m.h, heightFor(d1)); assert.equal(m.mat.length, w * m.h); assert.equal(m.build.length, w * m.h); assert.equal(m.prot.length, w * m.h); assert.ok(m.cy > oldCy);
  assert.equal(m.changed.length, m.cx * m.cy); assert.equal(m.dirtyChunk.length, m.cx * m.cy); assert.equal(m.active.length, m.cx * m.cy); assert.equal(m.sleep.length, m.cx * m.cy);
  assert.equal(m.changed[2 * m.cx + 1], 1);
  assert.equal(Buffer.compare(Buffer.from(m.mat.subarray(0, prevMat.length)), Buffer.from(prevMat)), 0, 'old rows kept');
  assert.equal(m.build[80 * w + 100], 1);
  assert.equal(deepen(m, m.h), false);
  // fresh generation at the new depth with the delta applied
  const fresh = await createMine({ ...base, h: heightFor(d1) });
  applyDelta(fresh, delta);
  assert.equal(fresh.h, m.h);
  assert.equal(Buffer.compare(Buffer.from(m.mat), Buffer.from(fresh.mat)), 0, 'mat');
  assert.equal(Buffer.compare(Buffer.from(m.den), Buffer.from(fresh.den)), 0, 'den');
  assert.equal(Buffer.compare(Buffer.from(m.build), Buffer.from(fresh.build)), 0, 'build');
  assert.equal(Buffer.compare(Buffer.from(m.prot), Buffer.from(fresh.prot)), 0, 'prot');
  assert.equal(m.mat[(m.h - 1) * w + 5], MAT_INDEX.bedrock);
  // an old (v5) mine is not deepened in place
  const o5 = await createMine({ seed, w: 160, h: heightFor(50), genVersion: 5 }); assert.equal(canDeepen(o5), false); assert.equal(deepen(o5, heightFor(80)), false);
});

test('chunk-canvas LRU: never more than 192 canvases while scrolling 0 -> 600 m; evicted chunks re-raster on demand', () => {
  const CH = 32, w = 480, h = heightFor(600), cx = Math.ceil(w / CH), cy = Math.ceil(h / CH);
  let made = 0; const stub = () => { made++; return { stub: made }; };
  const cache = createChunkCache(cx * cy, stub);
  assert.equal(cache.max, MAX_CHUNK_CANVASES); assert.equal(MAX_CHUNK_CANVASES, 192);
  const have = new Uint8Array(cx * cy), sparks = new Array(cx * cy); let raster = 0, maxLive = 0, evictions = 0;
  const vw = 1440 / 4, vh = 1080 / 4;                         // a desktop window at 4 px per cell: about 12 x 9 chunks
  for (let camY = 0; camY + vh < h; camY += 3) {
    const camX = ((camY * 7) % (w - vw));                     // wander sideways too
    const a = Math.floor(camX / CH), b = Math.floor((camX + vw) / CH), c0 = Math.floor(camY / CH), d0 = Math.min(cy - 1, Math.floor((camY + vh) / CH));
    cache.beginFrame(); for (let y = c0; y <= d0; y++) for (let x = a; x <= b; x++) cache.touch(y * cx + x);
    for (let y = c0; y <= d0; y++) for (let x = a; x <= b; x++) {
      const k = y * cx + x;
      if (!have[k]) { const g = cache.acquire(k); if (g.evicted >= 0) { have[g.evicted] = 0; sparks[g.evicted] = null; evictions++; } have[k] = 1; sparks[k] = [k]; raster++; }
      assert.ok(cache.get(k), 'visible chunk has its canvas');
    }
    maxLive = Math.max(maxLive, cache.count);
    assert.ok(cache.count <= 192, 'live canvases ' + cache.count);
  }
  assert.ok(raster > 192 && evictions > 0, 'the walk is long enough to evict');
  assert.ok(made <= 192, 'canvases are recycled, only ' + made + ' ever created');
  assert.equal(sparks.filter(Boolean).length, have.reduce((s, v) => s + v, 0), 'spark lists live exactly as long as their raster');
  assert.ok(have.reduce((s, v) => s + v, 0) <= 192);
  // scrolling back: evicted chunks come back by re-raster
  const k0 = 0; assert.equal(have[k0], 0); cache.beginFrame(); assert.ok(cache.acquire(k0).canvas);
  // a view bigger than the cap is never starved (exceeds the cap by the missing amount only)
  const c2 = createChunkCache(300, stub, 192); c2.beginFrame(); for (let k = 0; k < 250; k++) { c2.touch(k); c2.acquire(k); } assert.equal(c2.count, 250);
  // the count shrinks back once the big view is gone: canvases not touched in the previous frame are freed
  c2.beginFrame(); for (let k = 0; k < 100; k++) c2.touch(k);
  const freed = c2.beginFrame(); assert.equal(c2.count, 192); assert.equal(freed.length, 250 - 192);
  assert.ok(freed.every((k) => k >= 100) && freed.every((k) => c2.get(k) === null));
  // the cap follows the view: max(192, ceil(visible x 1.3)), back to 192 when the view shrinks
  const c4 = createChunkCache(600, stub); c4.setVisible(100); assert.equal(c4.max, 192); c4.setVisible(200); assert.equal(c4.max, 260); c4.setVisible(0); assert.equal(c4.max, 192);
  c4.setVisible(200); c4.beginFrame(); for (let k = 0; k < 200; k++) { c4.touch(k); c4.acquire(k); } c4.beginFrame(); for (let k = 0; k < 200; k++) c4.touch(k); c4.beginFrame(); assert.equal(c4.count, 200, 'a big view keeps all its canvases');
  // ensure() keeps canvases when the key space grows (deepen)
  const c3 = createChunkCache(10, stub); c3.acquire(3); c3.ensure(50); assert.ok(c3.get(3)); assert.equal(c3.get(40), null);
});

test('RLE delta chunks round-trip; an old (plain base64) delta still loads', async () => {
  const src = new Uint8Array(3072); src.fill(0, 0, 3072); src[5] = 7; src[1030] = 255; for (let i = 2048; i < 2100; i++) src[i] = i & 3;
  assert.deepEqual([...rleDec(rleEnc(src), src.length)], [...src]);
  const noisy = Uint8Array.from({ length: 3072 }, (_, i) => (i * 37 + 11) & 255); assert.deepEqual([...rleDec(rleEnc(noisy), noisy.length)], [...noisy]);
  assert.deepEqual([...rleDec(rleEnc(new Uint8Array(0)), 0)], []);
  const base = { seed: 99, w: 160, h: heightFor(50), genVersion: 5, biome: 'home' };
  const m = await createMine(base);
  for (let y = 40; y < 60; y++) for (let x = 20; x < 100; x++) { const i = y * m.w + x; m.mat[i] = 0; m.den[i] = 0; }
  m.changed.fill(0); for (let cy = 1; cy <= 1; cy++) for (let cx = 0; cx < 4; cx++) m.changed[cy * m.cx + cx] = 1;
  m.build[50 * m.w + 30] = 2;
  const d5 = getDelta(m);
  assert.ok(Object.values(d5.chunks).every((x) => !x.startsWith('r:')), 'a v5 mine delta stays plain base64 (the published reader cannot read r:)');
  m.genVersion = 6;   // RLE chunks are written by v6 mines only
  const delta = getDelta(m), vals = Object.values(delta.chunks);
  assert.ok(vals.some((s) => s.startsWith('r:')), 'dug chunks are run-length coded');
  assert.ok(JSON.stringify(delta).length < 4 * 4096 * 0.6, 'smaller than plain base64');
  const f = await createMine(base); applyDelta(f, delta);
  assert.equal(Buffer.compare(Buffer.from(f.mat), Buffer.from(m.mat)), 0); assert.equal(Buffer.compare(Buffer.from(f.den), Buffer.from(m.den)), 0); assert.equal(f.build[50 * m.w + 30], 2);
  // old delta: the same chunks stored as plain base64 (what a pre-RLE save contains)
  const plain = { ...delta, chunks: {} };
  for (const [k, s] of Object.entries(delta.chunks)) { const raw = s.startsWith('r:') ? Buffer.from(rleDec(Buffer.from(s.slice(2), 'base64'), 3072)) : Buffer.from(s, 'base64'); plain.chunks[k] = raw.toString('base64'); assert.ok(!plain.chunks[k].startsWith('r:')); }
  const g = await createMine(base); applyDelta(g, plain);
  assert.equal(Buffer.compare(Buffer.from(g.mat), Buffer.from(m.mat)), 0); assert.equal(g.build[50 * m.w + 30], 2);
});

test('elevator shaft auto-lays through 4000 rows and the engine has no height cap', () => {
  const w = 160, h = 4100, SURF = 10, mat = new Uint8Array(w * h), den = new Uint8Array(w * h);
  for (let y = SURF; y < h; y++) for (let x = 0; x < w; x++) { mat[y * w + x] = MAT_INDEX.granite; den[y * w + x] = 255; }
  const mine = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int16Array(w).fill(SURF), trees: [], boosts: {}, charges: [], beacons: [],
    shop: { x0: 72, x1: 88, y: SURF }, chest: { x: 94, y: SURF }, player: { x: 34.5, y: SURF, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false, tick: 0, genVersion: 6 };
  initChunks(mine);
  for (let y = SURF; y <= 4050; y++) for (let x = 28; x <= 32; x++) { mat[y * w + x] = 0; den[y * w + x] = 0; }
  const s = newGame(1); s.player.elevator.owned = 1; s.storage.items.wood = 1e6;
  assert.ok(placeElevator(mine, s, { x: 30.5, y: SURF }), 'placed');
  const el = s.mine.elevator; assert.ok(el && el.bot >= 4000, 'rails reach row ' + (el && el.bot));
  assert.ok(sanitizeElevator(el, w, h), 'a 4000 row shaft survives sanitizing');
  assert.equal(new Int16Array([4100])[0], 4100);                 // surface lines are Int16: fine up to 32767 rows
});

test('benchmark: gen6 480 x 600 m in node', () => {
  const o = { ...OPTS, h: heightFor(600) }; generate({ ...o, h: heightFor(60) });            // warm up
  const ts = []; for (let i = 0; i < 3; i++) { const t0 = performance.now(); const f = generate(o); ts.push(performance.now() - t0); assert.equal(f.mat.length, 480 * o.h); }
  const best = Math.min(...ts), med = ts.sort((a, b) => a - b)[1];
  console.log(`# gen6 480x${o.h} (600 m): best ${best.toFixed(0)} ms, median ${med.toFixed(0)} ms`);
  assert.ok(best < 400, 'gen6 600 m took ' + best + ' ms (target < 400 ms in node)');
  const t1 = performance.now(), d = generate({ ...o, h: heightFor(1000) }); console.log(`# gen6 480x${d.h} (1000 m): ${(performance.now() - t1).toFixed(0)} ms`);
});

test('strings: the old-mine card text is the plan wording', () => {
  assert.equal(fi['map.drillMax'].replace('{max}', '150'), 'Vanha kaivos enintään 150 m – uusi kaivos menee syvemmälle');
  assert.ok(fi['ui.dbg.deep6']);
});
