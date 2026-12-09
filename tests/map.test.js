import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { distance, neighbors, toPixel, fromPixel, ring } from '../js/map/model/hex.js';
import { hexAt } from '../js/map/model/mapgen.js';
import { path, travel } from '../js/map/model/travel.js';
import { boostsFor, claim, claimDrill, mineDepth, unlockedFor } from '../js/map/model/claims.js';
import { guarantees } from '../js/map/model/mapgen.js';

const mkState = (seed, steps = 100) => ({
  seed, player: { steps, relics: [] }, map: { pos: { q: 0, r: 0 }, explored: ['0,0'], claims: [], used: [] },
});

test('hex math', () => {
  assert.equal(distance({ q: 0, r: 0 }, { q: 2, r: -1 }), 2);
  assert.equal(neighbors(1, 1).length, 6);
  assert.ok(neighbors(0, 0).every((n) => distance(n, { q: 0, r: 0 }) === 1));
  assert.equal(ring(0, 0, 3).length, 18);
  for (const [q, r] of [[0, 0], [3, -2], [-5, 4]]) {
    const p = toPixel(q, r, 24); const h = fromPixel(p.x, p.y, 24);
    assert.deepEqual(h, { q, r });
  }
});

test('hexAt deterministic; home is plain', () => {
  assert.deepEqual(hexAt(5, 7, -3), hexAt(5, 7, -3));
  const h = hexAt(5, 0, 0);
  assert.equal(h.terrain, 'plain'); assert.equal(h.disc, null);
});

test('guaranteed deposits exist and are reachable', () => {
  for (let seed = 1; seed <= 60; seed++) {
    let coal = null, unc = null;
    for (let d = 2; d <= 6; d++) for (const h of ring(0, 0, d)) {
      const x = hexAt(seed, h.q, h.r);
      if (d <= 3 && x.disc?.type === 'deposit' && x.disc.mat === MAT_INDEX.coal) coal = h;
      if (d >= 4 && x.disc?.type === 'deposit' && (x.disc.mat === MAT_INDEX.iron || x.disc.mat === MAT_INDEX.copper)) unc = h;
    }
    assert.ok(coal, 'coal seed ' + seed); assert.ok(unc, 'unc seed ' + seed);
    assert.ok(path(seed, { q: 0, r: 0 }, coal).length >= 2);
    assert.ok(path(seed, { q: 0, r: 0 }, unc).length >= 4);
  }
});

test('path avoids impassable and is contiguous', () => {
  const seed = 42;
  let tested = 0;
  for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) {
    if (!hexAt(seed, q, r).passable) { assert.deepEqual(path(seed, { q: 0, r: 0 }, { q, r }), []); continue; }
    const p = path(seed, { q: 0, r: 0 }, { q, r });
    let prev = { q: 0, r: 0 };
    for (const h of p) { assert.ok(hexAt(seed, h.q, h.r).passable); assert.equal(distance(prev, h), 1); prev = h; }
    if (p.length) { tested++; assert.deepEqual(p.at(-1), { q, r }); }
  }
  assert.ok(tested > 100);
});

test('travel spends steps and reveals fog', () => {
  const seed = 3; const s = mkState(seed, 2);
  const target = ring(0, 0, 3).find((h) => hexAt(seed, h.q, h.r).passable);
  const p = path(seed, { q: 0, r: 0 }, target);
  assert.ok(p.length >= 3);
  const ev = travel(s, p);
  assert.equal(s.player.steps, 0); assert.equal(ev.stopped, true); assert.equal(ev.moved.length, 2);
  assert.deepEqual(s.map.pos, p[1]);
  assert.ok(s.map.explored.includes(`${p[1].q},${p[1].r}`));
  assert.ok(s.map.explored.length > 19);
});

test('claims and boosts formula', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, `${a} vs ${b}`);
  near(boostsFor([{ mat: 7, w: 1 }])[7].freq, 0.30);
  near(boostsFor([{ mat: 7, w: 1 }, { mat: 7, w: 2 }])[7].freq, 0.64);
  near(boostsFor([{ mat: 7, w: 10 }])[7].freq, 1.07);
  near(boostsFor([{ mat: 7, w: 4 }])[7].yield, 0.3);
  near(boostsFor([{ mat: 7, w: 3 }])[7].depthShift, 0.2);
  const seed = 9, s = mkState(seed);
  const dep = ring(0, 0, 2).concat(ring(0, 0, 3)).find((h) => hexAt(seed, h.q, h.r).disc?.type === 'deposit');
  assert.equal(claim(s, dep.q, dep.r).reason, 'notHere');
  s.map.pos = dep;
  assert.ok(claim(s, dep.q, dep.r).ok);
  assert.equal(claim(s, dep.q, dep.r).reason, 'claimed');
  assert.equal(s.map.claims.length, 1);
});

test('guaranteed drill site at distance 7 deepens the mine by 10 m once', () => {
  const st = mkState(4242); st.map.drills = [];
  const g = guarantees(4242);
  assert.equal(distance({ q: 0, r: 0 }, g.drill), 7);
  const h = hexAt(4242, g.drill.q, g.drill.r);
  assert.equal(h.disc.type, 'drill'); assert.ok(h.passable);
  assert.equal(mineDepth(st), 50);
  st.map.pos = { ...g.drill };
  assert.equal(claimDrill(st, g.drill.q, g.drill.r).ok, true);
  assert.equal(mineDepth(st), 60);
  assert.equal(claimDrill(st, g.drill.q, g.drill.r).ok, false);
});

test('unlockedFor lists only non-Common claimed minerals', () => {
  assert.deepEqual(unlockedFor([{ mat: MAT_INDEX.coal }, { mat: MAT_INDEX.tin }, { mat: MAT_INDEX.tin }]), [MAT_INDEX.tin]);
});

test('walking records visited hexes once each', async () => {
  const { stepTo } = await import('../js/map/model/travel.js');
  const { hexAt, neighbors } = await import('../js/map/model/mapgen.js').catch(() => ({}));
  const st = { seed: 7, player: { steps: 10, relics: [] }, map: { pos: { q: 0, r: 0 }, explored: ['0,0'], visited: ['0,0'], claims: [], used: [], drills: [] } };
  const dirs = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  let moved = null;
  for (const [q, r] of dirs) { if (stepTo(st, { q, r })) { moved = q + ',' + r; break; } }
  assert.ok(moved);
  assert.ok(st.map.visited.includes(moved));
  const back = stepTo(st, { q: 0, r: 0 });
  assert.ok(back); assert.equal(st.map.visited.filter(k => k === '0,0').length, 1);
});

test('side panel: switching a mineral off keeps it out of the next mine', async () => {
  const { activeClaims, toggleMat, levelSummary, boostsFor, unlockedFor } = await import('../js/map/model/claims.js');
  const { newGame } = await import('../js/shared/state.js');
  const s = newGame(3);
  s.map.claims = [{ q: 1, r: 0, mat: 5, w: 1 }, { q: 2, r: 0, mat: 7, w: 1 }];
  assert.equal(levelSummary(s).length, 2);
  assert.equal(toggleMat(s, 7), false);
  assert.deepEqual(activeClaims(s).map(c => c.mat), [5]);
  assert.ok(!boostsFor(activeClaims(s))[7]);
  assert.equal(levelSummary(s).find(r => r.mat === 7).on, false);
  assert.equal(toggleMat(s, 7), true);
  assert.equal(activeClaims(s).length, 2);
});
