// Phase 5 chunk 10: Mestaripaja (master workshop), Timanttikärki, Kimallus and Valokeila. Save v22.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { TOOLS, BOUNCE_LIMIT } from '../js/mine/data/tools.js';
import { initChunks } from '../js/mine/model/sand.js';
import { updateMine, tickGlint } from '../js/mine/model/mine.js';
import { createFog, isSeen, seenCount, fogTick, raysFor, FOG } from '../js/mine/model/fog.js';
import { glintCells, glintCellsR, glintRanges, glintsRare, GLINT } from '../js/mine/model/glint.js';
import { hitStrength, tipLevel } from '../js/mine/model/dig.js';
import { WORKSHOP_ORDER, WORKSHOP_LINES, maxLevelOf, tipMul, glintRadiusM, beamLen, workshopEffectOf, ALL_LINES } from '../js/shop/data/upgrades.js';
import * as E from '../js/shop/model/economy.js';
import { lineRow } from '../js/shop/model/upgradeView.js';
import { claimWorkshop, nextWorkshopLine, sanitizeWorkshops, isWorkshopClaimed } from '../js/map/model/workshop.js';
import * as M from '../js/map/model/mapgen.js';
import { hexOf, pathOf, sitesOf } from '../js/map/model/mapApi.js';
import '../js/map/model/islandgen.js';
import '../js/map/model/mapgen2.js';
import { stepTo } from '../js/map/model/travel.js';
import { distance, within } from '../js/map/model/hex.js';
import { WORKSHOP_GUARANTEE, CHANCE10 } from '../js/map/data/discoveries.js';
import { hexAt as frozenV13 } from './fixtures/mapgen-v13.js';
import { neededMinerals } from '../js/map/data/neededMinerals.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { GEN_VERSION } from '../js/mine/model/gen.js';
import { t } from '../js/shared/i18n.js';

const mi = (id) => MAT_INDEX[id];
const W = 320, H = 300;
function slab(id = 'granite', { px = 150, py = 100 } = {}) {
  const mat = new Uint8Array(W * H).fill(mi(id)), den = new Uint8Array(W * H).fill(255);
  const mine = { w: W, h: H, seed: 4711, genVersion: 7, kind: 'home', mat, den, build: new Uint8Array(W * H), prot: new Uint8Array(W * H), surface: new Int32Array(W).fill(20), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: px, y: py, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine); createFog(mine);
  return mine;
}
/** A state standing on hex (q, r). */
const at = (st, h) => { st.map.pos = { q: h.q, r: h.r }; };
/** A classic (code 1) state whose map holds `n` claimable workshops; returns the hexes. */
function workshopsNear(st, n) {
  const out = [];
  for (let d = 12; d <= 60 && out.length < n; d++) for (const h of within(0, 0, d)) { if (distance(h, { q: 0, r: 0 }) !== d) continue; const x = hexOf(st, h.q, h.r); if (x.disc && x.disc.type === 'workshop') out.push(h); if (out.length >= n) break; }
  return out;
}

test('save v22 and the frozen versions: GEN_VERSION 7, the chain is complete', () => {
  assert.equal(SAVE_VERSION, 22); assert.equal(migrations.length, 21); assert.equal(GEN_VERSION, 7);
  const g = newGame(3);
  assert.deepEqual(g.map.workshops, []);
  for (const k of WORKSHOP_ORDER) assert.equal(g.player.upgrades[k], 0);
  assert.deepEqual(ALL_LINES.includes('diamondTip'), false, 'the ladder lines are unchanged; the workshop lines live apart');
});

test('migration v21 -> v22: no workshop claimed, the three lines at 0, nothing else changes; junk is repaired', () => {
  const old = newGame(5); old.v = 21; delete old.map.workshops; for (const k of WORKSHOP_ORDER) delete old.player.upgrades[k];
  old.money = 4321; old.player.upgrades.pickPower = 12; old.map.caches = [{ q: 3, r: 4, kind: 'heat' }];
  const out = migrate({ v: 21, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 22); assert.deepEqual(out.map.workshops, []);
  for (const k of WORKSHOP_ORDER) assert.equal(out.player.upgrades[k], 0);
  assert.equal(out.money, 4321); assert.equal(out.player.upgrades.pickPower, 12); assert.deepEqual(out.map.caches, [{ q: 3, r: 4, kind: 'heat' }]);
  // a v1 save goes the whole way
  const v1 = migrate({ v: 1, state: { seed: 3 } }); assert.equal(v1.v, 22); assert.deepEqual(v1.map.workshops, []); assert.equal(v1.player.upgrades.diamondTip, 0);
  // junk: duplicate / fractional hexes are dropped, the lines re-derived from the order, levels clamped to each line's maximum
  const bad = newGame(6); bad.map.workshops = [{ q: 1, r: 2, line: 'beam' }, { q: 1, r: 2 }, { q: 1.5, r: 0 }, null, { q: -3, r: 9 }, { q: 4, r: 4 }, { q: 5, r: 5 }];
  bad.player.upgrades.diamondTip = 99; bad.player.upgrades.glint = -4; bad.player.upgrades.beam = 'x';
  const ob = migrate({ v: 22, state: bad });
  assert.deepEqual(ob.map.workshops, [{ q: 1, r: 2, line: 'diamondTip' }, { q: -3, r: 9, line: 'glint' }, { q: 4, r: 4, line: 'beam' }, { q: 5, r: 5 }]);
  assert.equal(ob.player.upgrades.diamondTip, 5); assert.equal(ob.player.upgrades.glint, 0); assert.equal(ob.player.upgrades.beam, 0);
  assert.deepEqual(sanitizeWorkshops('junk'), []);
  // a round trip is stable
  assert.deepEqual(migrate({ v: 22, state: JSON.parse(JSON.stringify(ob)) }), ob);
});

test('the line order is fixed: each claimed workshop opens the next line (Timanttikärki, Kimallus, Valokeila), once per hex', () => {
  assert.deepEqual(WORKSHOP_ORDER, ['diamondTip', 'glint', 'beam']);
  const st = newGame(11); st.money = 1e9;
  const ws = workshopsNear(st, 4); assert.equal(ws.length, 4, 'four workshops on the map');
  for (const k of WORKSHOP_ORDER) { const c = E.canBuyUpgrade(st, k); assert.equal(c.ok, false); assert.equal(c.reason, 'workshop'); }
  assert.deepEqual(E.workshopLinesOpen(st), []);
  assert.equal(claimWorkshop(st, ws[0].q, ws[0].r).reason, 'notHere');
  at(st, { q: 0, r: 0 }); assert.equal(claimWorkshop(st, 0, 0).reason, 'noWorkshop');
  st.map.pos = { q: 1, r: 0 }; assert.equal(claimWorkshop(st, 1, 0).reason, 'noWorkshop');
  // claim the FARTHEST first: the order of lines never depends on which hex
  const order = [ws[2], ws[0], ws[3], ws[1]];
  const got = order.map((h) => { at(st, h); return claimWorkshop(st, h.q, h.r); });
  assert.deepEqual(got.map((r) => r.line), ['diamondTip', 'glint', 'beam', null]);
  assert.deepEqual(got.map((r) => r.ok), [true, true, true, true]);
  assert.deepEqual(E.workshopLinesOpen(st), WORKSHOP_ORDER); assert.equal(nextWorkshopLine(st), null);
  at(st, order[0]); assert.equal(claimWorkshop(st, order[0].q, order[0].r).reason, 'claimed'); assert.ok(isWorkshopClaimed(st, order[0].q, order[0].r));
  // partial: one claim opens only Timanttikärki
  const s2 = newGame(11); s2.money = 1e9; at(s2, ws[1]); claimWorkshop(s2, ws[1].q, ws[1].r);
  for (const id of ['diamond', 'topaz', 'amethyst', 'gold', 'quartz', 'silver']) s2.storage.items[mi(id)] = 500;
  assert.equal(E.canBuyUpgrade(s2, 'diamondTip').ok, true);
  assert.equal(E.canBuyUpgrade(s2, 'glint').reason, 'workshop'); assert.equal(E.canBuyUpgrade(s2, 'beam').reason, 'workshop');
  // stepping on a workshop is a map event (the map view claims it), never again after the claim
  const s3 = newGame(11); s3.player.steps = 500; const route = pathOf(s3, { q: 0, r: 0 }, ws[0]);
  let evs = []; for (const h of route) evs = evs.concat(stepTo(s3, h) || []);
  assert.ok(evs.some((e) => e.type === 'workshop' && e.q === ws[0].q && e.r === ws[0].r));
  claimWorkshop(s3, ws[0].q, ws[0].r); s3.map.pos = route.length > 1 ? route[route.length - 2] : { q: 0, r: 0 };
  assert.ok(!(stepTo(s3, ws[0]) || []).some((e) => e.type === 'workshop'));
});

test('costs: the table, money x1.45 per level, diamonds + topaz taken from storage first, then the backpack', () => {
  const rows = E.upgradeTable().diamondTip; assert.equal(rows.length, 5); assert.equal(maxLevelOf('diamondTip'), 5);
  assert.deepEqual(rows.map((c) => c.money), [4000, 5800, 8410, 12190, 17680]);
  assert.deepEqual(rows.map((c) => c.mats[mi('diamond')]), [1, 1, 2, 2, 3]);
  assert.deepEqual(rows.map((c) => c.mats[mi('topaz')]), [6, 8, 10, 13, 17]);
  for (const c of rows) assert.deepEqual(c.slots, []);
  assert.equal(E.upgradeTable().glint.length, 3); assert.equal(E.upgradeTable().beam.length, 4);
  assert.equal(E.upgradeCost('diamondTip', 5), null);
  const st = newGame(11); const ws = workshopsNear(st, 1)[0]; at(st, ws); claimWorkshop(st, ws.q, ws.r);
  st.money = 4000;
  st.storage.items[mi('diamond')] = 1; st.backpack.items[mi('diamond')] = 2;
  st.storage.items[mi('topaz')] = 4; st.backpack.items[mi('topaz')] = 5;
  const r = E.buyUpgrade(st, 'diamondTip'); assert.equal(r.ok, true); assert.equal(st.player.upgrades.diamondTip, 1);
  assert.equal(st.money, 0);
  assert.equal(st.storage.items[mi('diamond')], undefined, 'the storage diamond went first'); assert.equal(st.backpack.items[mi('diamond')], 2, 'the backpack kept its two');
  assert.equal(st.storage.items[mi('topaz')], undefined); assert.equal(st.backpack.items[mi('topaz')], 3, '6 topaz = 4 from storage + 2 from the backpack');
  // not enough: nothing changes
  st.money = 1e6; const snap = JSON.stringify(st.backpack);
  const no = E.buyUpgrade(st, 'diamondTip'); assert.equal(no.ok, false); assert.equal(no.reason, 'mats'); assert.equal(JSON.stringify(st.backpack), snap);
  assert.deepEqual(E.upgradeShortage(st, 'diamondTip'), { id: String(mi('topaz')), n: 5 });
  // the shop's row model reads the workshop line like any other
  const row = lineRow(st, 'diamondTip'); assert.equal(row.name, 'up.diamondTip'); assert.equal(row.max, 5); assert.equal(row.check.reason, 'mats');
  for (const k of WORKSHOP_ORDER) { assert.ok(!t('up.' + k).startsWith('up.')); assert.ok(!t('up.desc.' + k).startsWith('up.')); assert.ok(!t('shop.up.eff.' + k, { a: 1, b: 2 }).startsWith('shop.')); }
});

test('Timanttikärki 5 makes diamond at 140 m diggable with pickaxe 15 (s >= 0.22); only gem / ore, only pickaxe and jackhammer', () => {
  const D = mi('diamond'), pick = TOOLS.pickaxe;
  const s0 = hitStrength(pick, D, 140, 15, 7, 0), s5 = hitStrength(pick, D, 140, 15, 7, 5);
  assert.ok(s0 < BOUNCE_LIMIT, 'without the tip diamond bounces at 140 m: ' + s0.toFixed(3));
  assert.ok(s5 >= BOUNCE_LIMIT, 'Timanttikärki 5 digs it: ' + s5.toFixed(3));
  assert.ok(Math.abs(s5 / s0 - 1.5) < 1e-9, '+10 % per level');
  // older generators harden the same way at 140 m
  assert.ok(hitStrength(pick, D, 140, 15, 5, 0) < BOUNCE_LIMIT && hitStrength(pick, D, 140, 15, 5, 5) >= BOUNCE_LIMIT);
  // stone and soil unchanged; ore gets it
  for (const id of ['granite', 'basalt', 'clay']) assert.equal(hitStrength(pick, mi(id), 140, 15, 7, 5), hitStrength(pick, mi(id), 140, 15, 7, 0), id);
  assert.ok(Math.abs(hitStrength(pick, mi('gold'), 140, 15, 7, 3) / hitStrength(pick, mi('gold'), 140, 15, 7, 0) - 1.3) < 1e-9);
  // the jackhammer gets it, the drill / shovel do not
  assert.ok(Math.abs(hitStrength(TOOLS.jackhammer, D, 140, 0, 7, 5) / hitStrength(TOOLS.jackhammer, D, 140, 0, 7, 0) - 1.5) < 1e-9);
  assert.equal(hitStrength(TOOLS.drill, D, 140, 0, 7, 5), hitStrength(TOOLS.drill, D, 140, 0, 7, 0));
  const st = newGame(1); st.player.upgrades.diamondTip = 4;
  assert.equal(tipLevel(st, pick), 4); assert.equal(tipLevel(st, TOOLS.jackhammer), 4); assert.equal(tipLevel(st, TOOLS.drill), 0); assert.equal(tipLevel(st, TOOLS.shovel), 0);
  assert.equal(tipMul(st, pick, 'gem'), 1.4); assert.equal(tipMul(st, pick, 'stone'), 1); assert.equal(tipMul(st, TOOLS.drill, 'gem'), 1);
  assert.deepEqual(workshopEffectOf('diamondTip', 5), { unit: 'pct', value: 150 });
});

test('Kimallus (workshop line): Rare-and-better cells within 4 / 7 / 10 m glint; glint never reveals the mask', () => {
  assert.deepEqual(WORKSHOP_LINES.glint.radiusM, [0, 4, 7, 10]);
  assert.ok(glintsRare(mi('silver')) && glintsRare(mi('topaz')) && glintsRare(mi('diamond')) && glintsRare(mi('sapphire')));
  assert.ok(!glintsRare(mi('iron')) && !glintsRare(mi('quartz')) && !glintsRare(mi('granite')) && !glintsRare(0));
  const m = slab(), px = 150, py = 100;
  m.mat[(py - 5) * W + px + 39] = mi('gold');     // 39 cells (9.75 m): in at level 3 only
  m.mat[(py - 5) * W + px + 42] = mi('gold');     // 42 cells (10.5 m): never
  m.mat[(py - 5) * W + px + 14] = mi('topaz');    // 14 cells (3.5 m): in from level 1
  m.mat[(py - 5) * W + px + 20] = mi('iron');     // Uncommon: never
  for (let y = py - 9; y <= py; y++) for (let x = px - 3; x <= px + 3; x++) m.mat[y * W + x] = 0;   // the player's pocket
  const st = newGame(1); st.mine.genVersion = 7; st.mine.deposits = {};
  const fog0 = m.fog.m.slice(), seen0 = seenCount(m);
  const cells = () => { const o = []; for (let k = 0; k < (m.glint || []).length; k += 3) o.push((m.glint[k] - px) + ':' + MATERIALS[m.glint[k + 2]].id); return o; };
  st.player.upgrades.glint = 0; tickGlint(m, st); assert.ok(!m.glint, 'level 0: no glint');
  st.player.upgrades.glint = 1; m.glint = null; tickGlint(m, st); assert.deepEqual(cells(), ['14:topaz']);
  st.player.upgrades.glint = 2; m.glint = null; tickGlint(m, st); assert.deepEqual(cells(), ['14:topaz']);
  st.player.upgrades.glint = 3; m.glint = null; tickGlint(m, st); assert.deepEqual(cells(), ['14:topaz', '39:gold']);
  assert.equal(glintRadiusM(st), 10);
  // the mask is untouched: no fog bit set by any glint pass, the glinting cells stay unseen
  assert.deepEqual(m.fog.m, fog0); assert.equal(seenCount(m), seen0);
  assert.ok(!isSeen(m, px + 39, py - 5) && !isSeen(m, px + 14, py - 5));
  // through the full update too (a still player: the body reveal and the lamp may run, but never at the glinting cells)
  updateMine(m, st, {}, 1 / 60); assert.ok(m.glint && m.glint.length >= 6); assert.ok(!isSeen(m, px + 39, py - 5), 'a glint is a hint, not a reveal');
});

test('the two glint sources combine: the longer range per mineral, one entry per cell, never added up', () => {
  const amber = mi('amber'), gold = mi('gold');                       // both Rare
  const r = glintRanges([amber], 4);
  assert.equal(r[amber], 8, 'deposit Kimallus 8 m beats the workshop 4 m'); assert.equal(r[gold], 4); assert.equal(r[mi('iron')], 0);
  assert.equal(glintRanges([amber], 10)[amber], 10, 'workshop 10 m beats the deposit 8 m (not 18)');
  assert.equal(glintRanges([], 0), null); assert.equal(glintRanges(null, 0), null);
  const m = slab();
  m.mat[95 * W + 150 + 30] = amber; m.mat[95 * W + 150 + 20] = gold; m.mat[95 * W + 150 + 36] = amber;
  const both = glintCellsR(m, glintRanges([amber], 4), 150, 95);
  const keys = []; for (let k = 0; k < both.length; k += 3) keys.push(both[k] + ',' + both[k + 1]);
  assert.equal(new Set(keys).size, keys.length, 'no cell twice');
  assert.deepEqual(keys, [(150 + 30) + ',95'], 'amber at 7.5 m (deposit range), gold at 5 m is past the 4 m workshop range, amber at 9 m past both');
  // the 6b entry point is unchanged
  assert.deepEqual(glintCells(m, [amber], 150, 95), both);
  assert.ok(GLINT.max === 80);
});

test('Valokeila: the lamp ray reaches 28 -> 40 cells; a longer beam reveals farther down an open shaft', () => {
  assert.equal(FOG.ray.len, 28);
  const st = newGame(1); assert.equal(beamLen(st), 28);
  st.player.upgrades.beam = 4; assert.equal(beamLen(st), 40); assert.deepEqual(workshopEffectOf('beam', 4), { unit: 'cells', value: 40 });
  assert.equal(raysFor(28), 48); assert.ok(raysFor(40) > 48);
  const reach = (len) => {
    const m = slab('granite', { px: 150, py: 60 });
    for (let x = 150; x < 260; x++) for (let y = 53; y <= 57; y++) m.mat[y * W + x] = 0;   // a long horizontal tunnel at the lamp's height
    m.fog.pend = true; fogTick(m, len);
    let far = 0; for (let x = 150; x < 260; x++) if (isSeen(m, x, 55)) far = x - 150;
    return far;
  };
  const a = reach(28), b = reach(40);
  assert.ok(a <= 30 && a >= 26, 'base reach ' + a); assert.ok(b >= 38 && b <= 42, 'Valokeila 4 reach ' + b);
});

test('map: the workshop layer never moves a frozen find; guaranteed workshop reachable at distance 12-16 on classic maps; sites list it', () => {
  // frozen: every hex with a find in the v13 fixture / hexAtFells keeps it; a workshop only takes a free passable hex at distance >= 12
  for (const seed of [5, 7, 12345]) for (const h of within(0, 0, 22)) {
    const x = M.hexAtWorkshop(seed, h.q, h.r), f = M.hexAtFells(seed, h.q, h.r), fz = frozenV13(seed, h.q, h.r);
    if (fz.disc) assert.deepEqual(x.disc, fz.disc);
    if (x.disc && x.disc.type === 'workshop') { assert.equal(f.disc, null); assert.ok(f.passable); assert.ok(distance(h, { q: 0, r: 0 }) >= 12); assert.deepEqual({ ...x, disc: null }, f); }
    else assert.deepEqual(x, f);
  }
  // the guarantee: 40 seeds, a site at 12-16, a workshop on it, a walkable route from home
  let rolled = 0, free = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const st = newGame(seed * 7919), s = M.workshopSite(st.seed);
    assert.ok(s, 'seed ' + seed + ' has a workshop site');
    const d = distance(s, { q: 0, r: 0 }); assert.ok(d >= WORKSHOP_GUARANTEE[0] && d <= WORKSHOP_GUARANTEE[1], 'distance ' + d);
    assert.equal(hexOf(st, s.q, s.r).disc.type, 'workshop');
    assert.ok(pathOf(st, { q: 0, r: 0 }, s).length >= d, 'reachable');
    assert.deepEqual(sitesOf(st).workshop, s);
    if (seed <= 6) for (const h of within(0, 0, 30)) { const x = hexOf(st, h.q, h.r); if (!x.passable || distance(h, { q: 0, r: 0 }) < 12) continue; const f = M.hexAtFells(st.seed, h.q, h.r); if (f.disc) continue; free++; if (x.disc && x.disc.type === 'workshop' && !(h.q === s.q && h.r === s.r)) rolled++; }
  }
  const p = rolled / free; assert.ok(p > CHANCE10.workshop * 0.4 && p < CHANCE10.workshop * 2, 'random workshops about 0.5 % of free hexes: ' + p.toFixed(4));
});

test('islands (code 2) and Manner (code 3): the frozen generators already place workshops (islands: landmark ring 2-3, Manner: by d 20); they are claimable now', () => {
  for (const code of [2, 3]) {
    const st = newGame(55, { mapVersion: code }), s = sitesOf(st).workshop;
    assert.ok(s, 'code ' + code + ' lists a workshop'); assert.equal(hexOf(st, s.q, s.r).disc.type, 'workshop');
    at(st, s); const r = claimWorkshop(st, s.q, s.r); assert.equal(r.ok, true); assert.equal(r.line, 'diamondTip');
  }
});

test('needed minerals: the workshop costs are checked (diamond + topaz late) and the check reports 0 violations', () => {
  const need = neededMinerals();
  for (const [mat, line] of [['diamond', 'diamondTip'], ['topaz', 'diamondTip'], ['amethyst', 'glint'], ['gold', 'glint'], ['quartz', 'beam'], ['silver', 'beam']]) {
    const e = need.find((n) => n.mat === mat); assert.ok(e, mat); assert.ok(e.by.some((b) => b.startsWith(line)), mat + ' by ' + line);
  }
  const res = neededMineralsReachable(); assert.equal(res.violations.length, 0, JSON.stringify(res.violations));
});
