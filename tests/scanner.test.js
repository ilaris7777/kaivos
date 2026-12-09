// Chunk T3: Etsintäskanneri (250 $ gadget, Q ping, 12 m range, top 4 clusters by price x cells for 5 s, 10 s cooldown, save v11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX, MATERIALS } from '../js/mine/data/materials.js';
import { initChunks } from '../js/mine/model/sand.js';
import { scan, tryScan, tickScan, scanCooldown, SCAN } from '../js/mine/model/scanner.js';
import { updateMine } from '../js/mine/model/mine.js';
import { newGame } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as E from '../js/shop/model/economy.js';
import { bus } from '../js/shared/bus.js';

const G = MAT_INDEX.granite;
function slab(px = 100, py = 100) {
  const w = 300, h = 260, mat = new Uint8Array(w * h).fill(G), den = new Uint8Array(w * h).fill(255);
  const mine = { w, h, seed: 1, mat, den, build: new Uint8Array(w * h), prot: new Uint8Array(w * h), surface: new Int32Array(w).fill(10), trees: [], boosts: {}, charges: [], beacons: [],
    player: { x: px, y: py, vx: 0, vy: 0, facing: 1, onGround: true }, digCd: 0, buildCd: 0, lastUse: false };
  initChunks(mine);
  return mine;
}
/** Fill a box of cells with a mineral. */
const blob = (m, id, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m.mat[y * m.w + x] = MAT_INDEX[id]; };
const owner = () => { const s = newGame(1); s.player.gadgets.scanner = true; return s; };

test('shop: the scanner costs 250 $ once, needs no hotbar slot', () => {
  assert.equal(E.GADGET_PRICES.scanner, 250); assert.equal(SCAN.price, 250);
  const s = newGame(1); s.money = 249; assert.equal(E.buyGadget(s, 'scanner').reason, 'money'); assert.equal(s.player.gadgets.scanner, false);
  s.money = 250; const hb = JSON.stringify(s.player.hotbar); assert.ok(E.buyGadget(s, 'scanner').ok);
  assert.equal(s.money, 0); assert.equal(s.player.gadgets.scanner, true); assert.equal(JSON.stringify(s.player.hotbar), hb, 'no hotbar slot'); assert.equal(E.buyGadget(s, 'scanner').reason, 'owned');
  assert.equal(E.buyGadget(s, 'nope').reason, 'unknown');
});

test('scan: the top 4 clusters by price x cells, best first; filler, soil and bedrock are never marked', () => {
  const m = slab();
  blob(m, 'gold', 112, 96, 115, 99);        // 16 x 55 = 880        (every blob sits inside one 8 x 8 bin)
  blob(m, 'silver', 88, 96, 90, 98);        // 9 x 60 = 540
  blob(m, 'iron', 96, 80, 103, 87);         // 64 x 10 = 640
  blob(m, 'copper', 104, 120, 107, 123);    // 16 x 11 = 176
  blob(m, 'tin', 120, 120, 121, 121);       // 4 x 14 = 56
  blob(m, 'limestone', 80, 80, 87, 87);     // price 3: filler
  blob(m, 'soil', 120, 80, 127, 87); blob(m, 'bedrock', 72, 104, 79, 111); blob(m, 'sand', 128, 96, 135, 103); blob(m, 'schist', 136, 104, 143, 111);   // never
  const r = scan(m, 100, 95);
  assert.equal(r.length, 4); assert.deepEqual(r.map((q) => MATERIALS[q.mat].id), ['gold', 'iron', 'silver', 'copper']); assert.deepEqual(r.map((q) => q.rank), [1, 2, 3, 4]);
  for (const q of r) { assert.equal(m.mat[Math.floor(q.y) * m.w + Math.floor(q.x)], q.mat, 'the marker sits on its own mineral'); assert.ok(q.value > 0); }
  assert.ok(r[0].value >= r[1].value && r[1].value >= r[2].value && r[2].value >= r[3].value);
  const ids = new Set(r.map((q) => MATERIALS[q.mat].id)); for (const bad of ['limestone', 'soil', 'bedrock', 'sand', 'schist', 'granite', 'tin']) assert.ok(!ids.has(bad), bad);
  assert.equal(scan(slab(), 100, 95).length, 0, 'plain rock: nothing');
});
test('scan: price at least 4.5 counts (coal yes, granite 4.0 no), a big cheap cluster can beat a small rare one by price x cells', () => {
  const m = slab(); blob(m, 'coal', 96, 96, 103, 103); blob(m, 'gold', 112, 96, 113, 97);   // 64 x 4.5 = 288 vs 4 x 55 = 220
  assert.deepEqual(scan(m, 104, 100).map((q) => MATERIALS[q.mat].id), ['coal', 'gold']);
  const m2 = slab(); blob(m2, 'granite', 96, 96, 103, 103); assert.equal(scan(m2, 104, 100).length, 0);
});
test('scan: only cells inside the 12 m (48 cell) circle count', () => {
  const m = slab(); blob(m, 'gold', 149, 99, 150, 100);              // ~49 cells right of the player x = 100: just outside
  assert.equal(scan(m, 100.5, 100.5).length, 0, 'out of range');
  blob(m, 'gold', 146, 99, 147, 100);                                 // 46 cells: inside
  const r = scan(m, 100.5, 100.5); assert.equal(r.length, 1); assert.ok(r[0].x > 145 && r[0].x < 148);
  const m2 = slab(); blob(m2, 'gold', 100, 149, 101, 150); assert.equal(scan(m2, 100.5, 100.5).length, 0, '48+ below');
  blob(m2, 'gold', 100, 139, 101, 140); assert.equal(scan(m2, 100.5, 100.5).length, 1);
  const m3 = slab(); blob(m3, 'gold', 135, 135, 136, 136); assert.equal(scan(m3, 100.5, 100.5).length, 0, 'the corner of the square is farther than 48: ' + Math.hypot(35, 35));   // 49.5
  assert.equal(SCAN.range, 48); assert.equal(SCAN.range / 4, 12); assert.equal(SCAN.markers, 4); assert.equal(SCAN.show, 5); assert.equal(SCAN.cooldown, 10);
});
test('scan: a cluster is an 8 x 8 cell bin: one big vein makes several clusters ranked by their own value, ties go to the nearer', () => {
  const m = slab(); blob(m, 'gold', 96, 96, 103, 103);                // exactly one bin
  assert.equal(scan(m, 100, 100).length, 1);
  const v = slab(); blob(v, 'gold', 104, 104, 127, 107);              // a 24 x 4 vein over three bins
  const r = scan(v, 110, 101); assert.equal(r.length, 3); assert.ok(r.every((q) => q.n > 0));
  const t = slab(); blob(t, 'iron', 56, 96, 59, 99); blob(t, 'iron', 128, 96, 131, 99);   // equal value: the nearer first
  const rr = scan(t, 100, 100); assert.equal(rr.length, 2); assert.ok(rr[0].x > 100); assert.equal(rr[0].value, rr[1].value);
});

test('tryScan: needs the gadget; markers last 5 s, the next ping is ready after 10 s; the cooldown is visible', () => {
  const m = slab(); blob(m, 'gold', 104, 98, 107, 101);
  assert.deepEqual(tryScan(m, newGame(1)), { ok: false, reason: 'notOwned' });
  const s = owner(); const r = tryScan(m, s); assert.ok(r.ok); assert.equal(r.markers.length, 1);
  assert.equal(m.scan.cd, 10); assert.equal(m.scan.show, 5); assert.equal(m.scan.markers.length, 1);
  const again = tryScan(m, s); assert.equal(again.ok, false); assert.equal(again.reason, 'cooldown'); assert.ok(again.left > 9.9);
  for (let i = 0; i < 4 * 60; i++) tickScan(m, 1 / 60); assert.equal(m.scan.markers.length, 1, 'still shown at 4 s'); assert.ok(Math.abs(scanCooldown(m) - 6) < 0.05);
  for (let i = 0; i < 61; i++) tickScan(m, 1 / 60); assert.equal(m.scan.markers.length, 0, 'gone after 5 s'); assert.ok(scanCooldown(m) > 4.9);
  assert.equal(tryScan(m, s).reason, 'cooldown');
  for (let i = 0; i < 5 * 60; i++) tickScan(m, 1 / 60); assert.equal(scanCooldown(m), 0); assert.ok(tryScan(m, s).ok, 'ready again after 10 s');
});
test('tryScan: a ping with nothing near still starts the cooldown but shows nothing; updateMine wires the scan action and its toasts', () => {
  const m = slab(), s = owner(); const toasts = []; const off = bus.on('toast', (t) => toasts.push(t.key));
  updateMine(m, s, { scan: true }, 1 / 60); assert.deepEqual(toasts, ['mine.scanNone']); assert.ok(m.scan.cd > 9.9); assert.equal(m.scan.show, 0);
  updateMine(m, s, { scan: true }, 1 / 60); assert.deepEqual(toasts, ['mine.scanNone', 'mine.scanCooldown']);
  const none = newGame(1), m2 = slab(); updateMine(m2, none, { scan: true }, 1 / 60); assert.equal(m2.scan, undefined, 'without the scanner Q does nothing');
  off();
});
test('scan: one long vein is one marker (same mineral within 8 cells is skipped) and the slots fill from other places', () => {
  const m = slab(); blob(m, 'gold', 90, 100, 125, 103);                       // a vein over 5 bins
  blob(m, 'copper', 70, 90, 74, 94); blob(m, 'silver', 120, 70, 124, 74); blob(m, 'iron', 100, 130, 104, 134); blob(m, 'coal', 100, 60, 104, 64);
  const mk = scan(m, 100, 100);
  assert.equal(mk.length, 4, 'four slots, filled from the rest');
  for (let i = 0; i < mk.length; i++) for (let j = 0; j < i; j++) if (mk[i].mat === mk[j].mat) assert.ok(Math.hypot(mk[i].x - mk[j].x, mk[i].y - mk[j].y) >= SCAN.dedupe, 'no two markers on one vein');
  assert.deepEqual(mk.map((k) => k.rank), [1, 2, 3, 4]);
  const gold = mk.filter((k) => k.mat === MAT_INDEX.gold).length; assert.ok(gold >= 1 && gold <= 3, 'the vein appears, not five times: ' + gold);
});
test('scan is cheap: about 7 000 cells per ping', () => {
  const m = slab(); for (let i = 0; i < m.mat.length; i += 7) m.mat[i] = MAT_INDEX.coal;
  const t0 = performance.now(); for (let i = 0; i < 20; i++) scan(m, 150, 130); assert.ok((performance.now() - t0) / 20 < 15, 'a ping takes well under a frame budget');
});

test('save v11: gadgets default to scanner:false, a bought scanner survives load, junk is repaired', () => {
  const s = newGame(2); assert.deepEqual(s.player.gadgets, { scanner: false, thermometer: false, depthGauge: false });
  s.player.gadgets.scanner = true; assert.equal(migrate({ v: 11, state: JSON.parse(JSON.stringify(s)) }).player.gadgets.scanner, true);
  s.player.gadgets = null; assert.deepEqual(migrate({ v: 11, state: JSON.parse(JSON.stringify(s)) }).player.gadgets, { scanner: false, thermometer: true, depthGauge: true });
});
