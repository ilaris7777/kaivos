import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS } from '../js/mine/data/materials.js';
import { generate, countMat, heightFor, needsUnlock } from '../js/mine/model/gen.js';
import { rasterChunk, TX } from '../js/mine/art/texels.js';
import { hexAt, hexAtBase } from '../js/map/model/mapgen.js';
import { unlockedFor, claim } from '../js/map/model/claims.js';
import { newGame } from '../js/shared/state.js';
import * as M from '../js/shop/model/market.js';
import * as O from '../js/shop/model/orders.js';
import { sellRows, groupOf } from '../js/shop/model/listModel.js';
import t from '../js/shared/text/fi.js';

const P1 = ['gold', 'garnet', 'soapstone', 'slate', 'malachite', 'chalk', 'schist'];
const UNCOMMON_UP = P1.filter((k) => MATERIALS[MAT_INDEX[k]].rarity !== 'Common');

test('phase 1 materials: appended after bedrock, sane numbers, Finnish names', () => {
  assert.equal(MAT_INDEX.bedrock, 13); assert.equal(MAT_INDEX.silver, 12); assert.equal(MAT_INDEX.quartz, 11);   // ids of existing materials are stable
  assert.deepEqual(P1.map((k) => MAT_INDEX[k]), [14, 15, 16, 17, 18, 19, 20]);
  for (const id of P1) {
    const m = MATERIALS[MAT_INDEX[id]];
    assert.ok(m.hardness > 0 && m.weight > 0 && m.price > 0 && m.yield > 0 && m.yield <= 1, id);
    assert.ok(m.to > m.from && m.from >= 0, id);
    assert.ok(['soil', 'stone', 'ore', 'gem'].includes(m.cls) && /^#[0-9a-f]{6}$/.test(m.color), id);
    assert.ok(VEINS[id] && VEINS[id].freq > 0, id);
    assert.ok(t['mat.' + id], id);
  }
  assert.equal(new Set(P1.map((k) => MATERIALS[MAT_INDEX[k]].color)).size, 7);
  assert.equal(t['mat.gold'], 'Luonnonkulta'); assert.equal(t['mat.schist'], 'Kiilleliuske');
  assert.ok(MATERIALS.length < 256);
});

test('phase 1 generation: non-Common appear only when unlocked, Common always', () => {
  const locked = generate({ genVersion: 5, seed: 31, h: heightFor(150), unlocked: [] });
  for (const id of UNCOMMON_UP) assert.equal(countMat(locked, id), 0, id);
  for (const id of ['chalk', 'schist']) assert.ok(countMat(locked, id) > 0, id);
  for (const id of UNCOMMON_UP) {
    const f = generate({ genVersion: 5, seed: 31, h: heightFor(150), unlocked: [MAT_INDEX[id]] });
    assert.ok(countMat(f, id) > 0, id + ' appears when unlocked');
    for (const o of UNCOMMON_UP) if (o !== id) assert.equal(countMat(f, o), 0, o);
    // never above its depth range
    const def = MATERIALS[MAT_INDEX[id]];
    for (let i = 0; i < f.mat.length; i++) if (f.mat[i] === MAT_INDEX[id]) assert.ok(((i / f.w | 0) - f.surface[i % f.w]) / 4 >= def.from * 0.999, id);
  }
  assert.ok(needsUnlock(MAT_INDEX.gold) && !needsUnlock(MAT_INDEX.chalk));
  // the base layers (soil/limestone/granite) did not change: pockets only replace them
  const f = generate({ genVersion: 5, seed: 31, h: heightFor(50), unlocked: [] });
  assert.equal(countMat(f, 'granite') > 0 && countMat(f, 'limestone') > 0, true);
});

test('phase 1 art: every mineral rasterizes to its own colour mix', () => {
  const avg = (id) => {
    const w = 32, h = 32, mat = new Uint8Array(w * h).fill(MAT_INDEX[id]);
    const mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), surface: new Int16Array(w).fill(-5), cx: 1, cy: 1 };
    const out = new Uint32Array((32 * TX) ** 2); rasterChunk(mine, 0, 32, out);
    let r = 0, g = 0, b = 0; const cols = new Set();
    for (const c of out) { r += c & 255; g += (c >> 8) & 255; b += (c >> 16) & 255; cols.add(c); }
    const n = out.length; return { rgb: [r / n, g / n, b / n], colours: cols.size };
  };
  const res = P1.map((id) => ({ id, ...avg(id) }));
  for (const a of res) {
    assert.ok(a.colours >= 4, a.id + ' uses >= 4 tones (' + a.colours + ')');
    for (const b of res) if (a.id < b.id) assert.ok(Math.hypot(...a.rgb.map((v, i) => v - b.rgb[i])) > 12, a.id + ' vs ' + b.id);
  }
  for (const id of ['silver', 'quartz', 'iron', 'copper', 'tin', 'limestone', 'granite', 'coal'])
    for (const a of res) assert.ok(Math.hypot(...a.rgb.map((v, i) => v - avg(id).rgb[i])) > 8, a.id + ' vs ' + id);
});

test('phase 1 map: every mineral can roll as a deposit; claiming unlocks the non-Common ones', () => {
  const found = new Set();
  for (let seed = 1; seed <= 6; seed++) for (let q = -30; q <= 30; q++) for (let r = -30; r <= 30; r++) {
    const d = hexAt(seed, q, r).disc;
    if (d && d.type === 'deposit') found.add(d.mat);
  }
  for (const id of P1.filter((k) => k !== 'chalk')) assert.ok(found.has(MAT_INDEX[id]), id + ' can roll');
  assert.ok(!found.has(MAT_INDEX.chalk), 'chalk is never a deposit');
  const s = newGame(5); let n = 0;
  outer: for (let q = -30; q <= 30; q++) for (let r = -30; r <= 30; r++) {
    const d = hexAt(5, q, r).disc;
    if (d && d.type === 'deposit' && P1.some((k) => MAT_INDEX[k] === d.mat) && !s.map.claims.some((c) => c.mat === d.mat)) {
      s.map.pos = { q, r }; assert.ok(claim(s, q, r).ok); if (++n > 20) break outer;
    }
  }
  const un = unlockedFor(s.map.claims);
  for (const c of s.map.claims) assert.equal(un.includes(c.mat), needsUnlock(c.mat));
  assert.ok(un.length >= 3);
});

test('phase 1 market and orders accept the minerals', () => {
  const s = newGame(21);
  for (const id of P1) { const i = MAT_INDEX[id]; assert.ok(M.SELLABLE.includes(i)); assert.ok(M.unitPrice(s, i) > 0); assert.ok(M.quote(s, i, 5) > 0); }
  assert.equal(M.depthOf(MAT_INDEX.gold), 300); assert.equal(M.depthOf(MAT_INDEX.slate), 400);
  assert.equal(M.depthOf(MAT_INDEX.schist), 1000); assert.equal(M.depthOf(MAT_INDEX.chalk), 2500);   // chalk (price <= granite) is filler
  const g = (id) => groupOf(MATERIALS[MAT_INDEX[id]]);
  assert.equal(g('gold'), 'ore'); assert.equal(g('garnet'), 'gem'); assert.equal(g('malachite'), 'gem');
  for (const id of ['soapstone', 'slate', 'chalk', 'schist']) assert.equal(g(id), 'earth');
  const rows = sellRows(s, (i) => MATERIALS[i].id);
  for (const id of P1) assert.ok(rows.some((r) => r.matId === MAT_INDEX[id]));
  for (const id of P1) assert.ok(O.CELL_SHARE[id] > 0, id + ' has a CELL_SHARE');
  // unlocked minerals can be ordered, chalk (filler) and schist (price < MIN_TRADE_PRICE) never
  s.mine.unlocked = UNCOMMON_UP.map((k) => MAT_INDEX[k]);
  const c = O.candidates(s);
  for (const id of UNCOMMON_UP.filter((k) => k !== 'chalk')) assert.ok(c.includes(MAT_INDEX[id]), id);
  assert.ok(!c.includes(MAT_INDEX.chalk) && !c.includes(MAT_INDEX.schist));
  // surges: after a sale of a held Rare mineral it can surge, chalk never
  s.storage.items[MAT_INDEX.gold] = 2;
  const picks = new Set();
  for (let i = 0; i < 8000; i++) { M.tickMarket(s, 5); if (s.market.surge) picks.add(s.market.surge.mat); }
  assert.ok(picks.has(MAT_INDEX.gold) && !picks.has(MAT_INDEX.chalk) && !picks.has(MAT_INDEX.schist));
});

// ---- review fixes: host rock, generator versions, deposit lists

test('phase 1 pockets replace only their host rock (stone; chalk also gravel), never sand or clay', () => {
  for (const seed of [3, 9, 31]) {
    const a = generate({ genVersion: 5, seed, h: heightFor(120), genVersion: 2 }), b = generate({ genVersion: 5, seed, h: heightFor(120), genVersion: 3 });
    const p1 = new Set(P1.map((k) => MAT_INDEX[k]));
    let changed = 0;
    for (let i = 0; i < a.mat.length; i++) {
      if (a.mat[i] === b.mat[i]) continue;
      if (!p1.has(b.mat[i])) {      // not a pocket cell: only granular settling above a replaced gravel cell may differ
        assert.ok(MATERIALS[a.mat[i]].granular || MATERIALS[b.mat[i]].granular || !a.mat[i] || !b.mat[i], 'unexpected change');
        continue;
      }
      changed++;
      const was = MATERIALS[a.mat[i]] || { cls: '', id: 'air' }, now = MATERIALS[b.mat[i]].id;
      const ok = was.cls === 'stone' || (now === 'chalk' && (!a.mat[i] || was.granular)) /* settling: gravel replaced by chalk no longer falls into caves below */ || (now === 'chalk' && was.id === 'gravel');
      assert.ok(ok, now + ' replaced ' + was.id);
    }
    assert.ok(changed > 200);
    assert.equal(countMat(b, 'clay'), countMat(a, 'clay'), 'clay (not granular) is never replaced');
    // soapstone from 15 m, chalk 8-20 m
    for (let i = 0; i < b.mat.length; i++) {
      const dm = ((i / b.w | 0) - b.surface[i % b.w]) / 4;
      if (b.mat[i] === MAT_INDEX.soapstone) assert.ok(dm >= 15 * 0.999);
      if (b.mat[i] === MAT_INDEX.chalk) assert.ok(dm >= 8 * 0.999 && dm < 21);
    }
  }
});

// checksums of generate({seed, w 160, h 240}) taken before any phase-1 vein existed (veins of the 7 minerals disabled)
const V2 = { 1: [4106054964, 4269201925], 2: [3141297179, 2262194097], 7: [430782131, 2449396181], 12345: [3903430859, 4270195904] };

test('genVersion 2 reproduces the pre-phase-1 terrain byte for byte; version 3 adds the new veins', async () => {
  const { checksum, GEN_VERSION, MIN_GEN_VERSION } = await import('../js/mine/model/gen.js');
  assert.equal(GEN_VERSION, 7); assert.equal(MIN_GEN_VERSION, 2);
  for (const seed of Object.keys(V2)) {
    const f = generate({ genVersion: 5, seed: +seed, w: 160, h: 240, genVersion: 2, boosts: +seed === 7 ? { iron: { freq: 0.5, depthShift: 0.2 } } : {} });
    assert.deepEqual([checksum(f.mat), checksum(f.den)], V2[seed], 'seed ' + seed);
    for (const id of P1) assert.equal(countMat(f, id), 0, id + ' absent in version 2');
    const n = generate({ genVersion: 5, seed: +seed, w: 160, h: 240, genVersion: 3, boosts: +seed === 7 ? { iron: { freq: 0.5, depthShift: 0.2 } } : {} });
    assert.notEqual(checksum(n.mat), V2[seed][0]);
    assert.ok(P1.some((id) => countMat(n, id) > 0));
  }
});

test('map: old deposits keep their mineral unless the second roll hits', async () => {
  const { hash32 } = await import('../js/shared/rng.js');
  const { DEPOSIT_MATS, DEPOSIT_MATS_NEW, P_NEW } = await import('../js/map/data/discoveries.js');
  const oldIds = new Set(Object.values(DEPOSIT_MATS).flat().map((k) => MAT_INDEX[k]));
  const newIds = new Set(Object.values(DEPOSIT_MATS_NEW).flat().map((k) => MAT_INDEX[k]));
  assert.ok(!Object.values(DEPOSIT_MATS).flat().some((k) => P1.includes(k)) && !Object.values(DEPOSIT_MATS_NEW).flat().includes('chalk'));
  let nOld = 0, nNew = 0;
  for (let q = -25; q <= 25; q++) for (let r = -25; r <= 25; r++) {
    const d = hexAtBase(7, q, r).disc;
    if (!d || d.type !== 'deposit') continue;
    if (hash32(7, q + 7000, r) % 100 < P_NEW) { assert.ok(newIds.has(d.mat) || (q === 0 && r === 0) || oldIds.has(d.mat)); if (newIds.has(d.mat)) nNew++; }
    else if (oldIds.has(d.mat)) nOld++;
    else assert.fail('deposit outside the old list without the new roll: ' + d.mat);
  }
  assert.ok(nOld > 20 && nNew > 5);
});
