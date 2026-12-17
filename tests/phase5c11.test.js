// Phase 5 chunk 11: event levels (Kiertävät tapahtumat). Save v23.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/map/model/islandgen.js';
import '../js/map/model/mapgen2.js';
import { MATERIALS, MAT_INDEX } from '../js/mine/data/materials.js';
import { EVENT, EVENT_KINDS, EVENT_ORDER } from '../js/map/data/events.js';
import { slotEvents, eventsAt, activeEvents, eventAt, eventCandidates, kindsFor, kindAvailable, slotOf, timeLeft, eventRecord, pruneEvents, sanitizeEvents } from '../js/map/model/events.js';
import { canEnterEvent, beginEvent, endEvent, eventExpired, levelSecondsLeft, openEventPrize, nearPrize, eventShopRows, sellTheme, buyEventGood, eventLevelArgs, ENTER_MIN_MS } from '../js/mine/model/eventLevel.js';
import { generateEvent, themeCells, EVENT_GEN_VERSION } from '../js/mine/model/genEvent.js';
import { EVENT_LEVEL } from '../js/mine/data/eventLevel.js';
import { createMine, getDelta, applyDelta, isLevelMine } from '../js/mine/model/mine.js';
import { saveView, saveTarget } from '../js/mine/model/level.js';
import { refundCharges } from '../js/mine/model/blast.js';
import { canAfford, spend } from '../js/mine/model/build.js';
import { lootFor } from '../js/mine/model/treasure.js';
import { capacity, weight } from '../js/mine/model/backpack.js';
import { hitCell } from '../js/mine/model/dig.js';
import { explode } from '../js/mine/model/blast.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { bridgeKeyOf, siteOf, frontierCells, reachedIslands } from '../js/map/model/bridges.js';
import { hexOf, passableOf, codeOf, sitesOf } from '../js/map/model/mapApi.js';
import { distance } from '../js/map/model/hex.js';
import { checksum, GEN_VERSION, SURFACE_ROW, heightFor } from '../js/mine/model/gen.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate, migrations } from '../js/shared/migrate.js';
import { neededMineralsReachable } from '../js/map/model/neededCheck.js';
import * as E from '../js/shop/model/economy.js';
import { clockText } from '../js/mine/ui/levelTimer.js';
import { t } from '../js/shared/i18n.js';

const HOME = { q: 0, r: 0 };
const SEEDS = [1, 42, 777, 4242];
const game = (seed, code = 1) => newGame(seed, { mapVersion: code });
const json = (x) => JSON.parse(JSON.stringify(x));
/** A game standing on the first running event, play time `ms`. */
function onEvent(seed = 42, code = 1, ms = 60000) {
  const st = game(seed, code); st.stats.playMs = ms;
  const ev = activeEvents(st)[0]; st.map.pos = { q: ev.q, r: ev.r };
  return { st, ev };
}

test('save v23: SAVE_VERSION, the chain, newGame has map.events, GEN_VERSION is untouched', () => {
  assert.equal(SAVE_VERSION, 25); assert.equal(migrations.length, 24); assert.equal(GEN_VERSION, 7); assert.equal(EVENT_GEN_VERSION, 1);
  assert.deepEqual(newGame(5).map.events, {}); assert.equal(newGame(5).level, null);
});

test('migration v22 -> v23: map.events = {}, nothing else changes; junk records are dropped; a round trip is stable', () => {
  const s22 = json(newGame(9)); s22.v = 22; delete s22.map.events; s22.money = 321; s22.map.claims = [{ q: 2, r: 0, mat: 4, w: 1, tier: 1, affixes: [] }];
  const out = migrate({ v: 22, state: s22 });
  assert.equal(out.v, 25); assert.deepEqual(out.map.events, {}); assert.equal(out.money, 321); assert.equal(out.map.claims.length, 1);
  const bad = json(out); bad.map.events = { '3.0': { visited: true, prize: true }, '4.1': { prize: 'x' }, 'x.0': {}, '5.7': {}, '6.0': null, '-1.0': {} };
  const ob = migrate({ v: 23, state: bad });
  assert.deepEqual(ob.map.events, { '3.0': { visited: true, prize: true }, '4.1': { visited: true, prize: false } });
  assert.deepEqual(migrate({ v: 23, state: json(ob) }), ob);
  assert.deepEqual(sanitizeEvents([1, 2]), {}); assert.deepEqual(sanitizeEvents(null), {});
  const v1 = migrate({ v: 1, state: { seed: 3 } }); assert.equal(v1.v, 25); assert.deepEqual(v1.map.events, {});
});

test('events are deterministic per slot: same (seed, slot) -> same events; 1-2 per slot, 15-25 min, tiers from the table (+1 on up slots), never more than 2 at once', () => {
  for (const code of [1, 2, 3]) for (const seed of SEEDS) {
    const a = game(seed, code), b = game(seed, code);
    for (let s = 0; s < 30; s++) {
      const ea = slotEvents(a, s), eb = slotEvents(json(b), s);
      assert.deepEqual(ea, eb, 'slot ' + s);
      assert.ok(ea.length >= 1 && ea.length <= 2, 'count ' + ea.length);
      for (const e of ea) {
        const mins = (e.end - e.start) / 60000;
        assert.ok(Number.isInteger(mins) && mins >= 15 && mins <= 25, 'duration ' + mins);
        assert.equal(e.start, s * EVENT.SLOT_MS); assert.equal(e.slot, s); assert.equal(e.key, s + '.' + e.j);
        assert.equal(e.tier, Math.min(5, EVENT_KINDS[e.theme].tier + (e.up ? 1 : 0)));
        assert.equal(e.bonus, e.up ? 0.75 : 0.5);
      }
      if (ea.length === 2) assert.notEqual(ea[0].q + ',' + ea[0].r, ea[1].q + ',' + ea[1].r);
    }
    for (let ms = 0; ms < 30 * EVENT.SLOT_MS; ms += 30000) {
      const act = eventsAt(a, ms);
      assert.ok(act.length <= EVENT.MAX_ACTIVE, 'active ' + act.length + ' at ' + ms);
      if (ms % EVENT.SLOT_MS < 15 * 60000) assert.ok(act.length >= 1, 'the first 15 min of every slot have an event');
      assert.equal(new Set(act.map((e) => e.q + ',' + e.r)).size, act.length, 'two running events never share a hex');
      for (const e of act) assert.ok(e.start <= ms && e.end > ms);
    }
  }
  const st = game(42); assert.deepEqual(activeEvents(st), eventsAt(st, 0)); assert.equal(slotOf(EVENT.SLOT_MS * 3 + 5), 3);
  assert.notDeepEqual(slotEvents(st, 0), slotEvents(st, 1));
  assert.notDeepEqual(slotEvents(game(1), 0), slotEvents(game(2), 0));
});

test('events never sit on an existing find: free passable hexes, distance >= 4 (continents <= 10), never home, a pier or the sea; the map itself is untouched', () => {
  for (const code of [1, 2, 3]) for (const seed of SEEDS) {
    const st = game(seed, code), before = new Map();
    for (let s = 0; s < 40; s++) for (const e of slotEvents(st, s)) {
      const h = hexOf(st, e.q, e.r), d = distance(e, HOME);
      assert.equal(h.disc, null, 'no find under an event (' + code + '/' + seed + ' ' + e.q + ',' + e.r + ')');
      assert.ok(passableOf(st, e.q, e.r)); assert.notEqual(h.terrain, 'sea'); assert.ok(!h.laituri);
      assert.ok(d >= EVENT.MIN_D); if (code !== 2) assert.ok(d <= EVENT.MAX_D);
      before.set(e.q + ',' + e.r, JSON.stringify(h));
    }
    for (const [k, v] of before) { const [q, r] = k.split(',').map(Number); assert.equal(JSON.stringify(hexOf(st, q, r)), v, 'hexOf is pure (events change no find)'); }
  }
});

test('themes follow the map type: meteor shower only where a crater biome exists (codes 2 and 3), glacier melt only with fells', () => {
  for (const seed of SEEDS) {
    const c1 = game(seed, 1);
    assert.equal(kindAvailable(c1, 'meteorShower'), false);
    assert.equal(kindAvailable(c1, 'glacierMelt'), !!sitesOf(c1).fells);
    for (let s = 0; s < 60; s++) for (const e of slotEvents(c1, s)) { assert.notEqual(e.theme, 'meteorShower'); if (!sitesOf(c1).fells) assert.notEqual(e.theme, 'glacierMelt'); }
    for (const code of [2, 3]) assert.deepEqual(kindsFor(game(seed, code)), EVENT_ORDER);
  }
  // every theme mineral exists and is a real mineral; filler is never bought
  for (const K of Object.values(EVENT_KINDS)) {
    for (const m of K.mats) assert.ok(MAT_INDEX[m.id] > 0, m.id);
    for (const id of K.buy) { assert.ok(MATERIALS[MAT_INDEX[id]].price > 0); assert.ok(!MATERIALS[MAT_INDEX[id]].filler, id); }
    assert.ok(Math.abs(K.mats.reduce((a, m) => a + m.share, 0) - 1) < 1e-9);
    assert.ok(t('map.event.name.' + K.id) !== 'map.event.name.' + K.id);
  }
  // the user rule: events only add minerals, so the needed-minerals check is unchanged
  const res = neededMineralsReachable(); assert.equal(res.violations.length, 0, JSON.stringify(res.violations));
});

test('the event level: deterministic per (seed, theme, tier), 160 x 126 cells, every theme mineral placed exactly as planned, rarer = deeper, shop ground and prize chest protected', () => {
  const golden = { goldRush: [1629118503, 1056170805], crystalCave: [1561473827, 628679850], glacierMelt: [638527989, 34714923], meteorShower: [4024510946, 102605217] };
  for (const theme of EVENT_ORDER) {
    const f = generateEvent({ seed: 4242, theme });
    assert.deepEqual([checksum(f.mat), checksum(f.den)], golden[theme], 'frozen level v1: ' + theme);
    assert.equal(f.w, EVENT_LEVEL.W); assert.equal(f.h, heightFor(EVENT_LEVEL.DEPTH_M)); assert.equal(f.kind, 'event');
    for (const seed of [1, 99, 12345]) {
      const a = generateEvent({ seed, theme }), b = generateEvent({ seed, theme });
      assert.equal(checksum(a.mat), checksum(b.mat));
      const plan = themeCells(theme, EVENT_KINDS[theme].tier);
      for (const m of Object.keys(plan)) {
        let n = 0, deep = 0, rows = a.h - 6 - SURFACE_ROW;
        for (let i = 0; i < a.mat.length; i++) if (a.mat[i] === Number(m)) { n++; const y = (i / a.w) | 0; if ((y - SURFACE_ROW) / rows < (EVENT_LEVEL.BAND[MATERIALS[m].rarity][0] - 0.05)) deep++; }
        assert.equal(a.event.cells[m], plan[m], theme + ' ' + MATERIALS[m].id + ' placed');
        assert.ok(n >= plan[m], 'cells in the level');   // (the host generator has no Rare-or-better veins: unlocked = [])
        if (MATERIALS[m].rarity !== 'Uncommon') assert.equal(deep, 0, 'no ' + MATERIALS[m].id + ' above its band');
      }
      const ch = a.vault.chest;
      for (let y = ch.y0; y <= ch.y1; y++) for (let x = ch.x0; x < ch.x1; x++) assert.equal(a.prot[y * a.w + x], 1);
      for (let x = a.shop.x0; x < a.shop.x1; x++) assert.equal(a.prot[SURFACE_ROW * a.w + x], 1);
      assert.equal(a.vault.tier, EVENT_KINDS[theme].tier); assert.equal(a.chest, null); assert.deepEqual(a.trees, []);
    }
  }
  assert.ok(generateEvent({ seed: 5, theme: 'goldRush', tier: 3 }).event.cells[MAT_INDEX.gold] > generateEvent({ seed: 5, theme: 'goldRush', tier: 2 }).event.cells[MAT_INDEX.gold], 'a higher tier holds more');
  const sz = generateEvent({ seed: 1 }); assert.ok(sz.w * sz.h <= 160 * 240 / 1.5, 'well under the home mine');
});

test('canEnterEvent: on the hex, running, not visited, a minute left; one visit per event', () => {
  const { st, ev } = onEvent();
  assert.deepEqual(canEnterEvent(st, ev.q, ev.r), { ok: true, ev });
  assert.equal(canEnterEvent(st, ev.q + 50, ev.r).reason, 'notHere');
  const late = json(st); late.stats.playMs = ev.end - ENTER_MIN_MS + 1; assert.equal(canEnterEvent(late, ev.q, ev.r).reason, 'ending');
  const gone = json(st); gone.stats.playMs = ev.end + 1; assert.ok(['noEvent'].includes(canEnterEvent(gone, ev.q, ev.r).reason) || eventAt(gone, ev.q, ev.r).key !== ev.key);
  beginEvent(st, ev);
  assert.equal(canEnterEvent(st, ev.q, ev.r).reason, 'inLevel');
  assert.deepEqual(eventRecord(st, ev.key), { visited: true, prize: false });
  assert.deepEqual(st.level, { kind: 'event', q: ev.q, r: ev.r, key: ev.key, theme: ev.theme, tier: ev.tier, bonus: ev.bonus, end: ev.end, seed: ev.seed, dug: {} });
  endEvent(st);
  assert.equal(st.level, null); assert.equal(canEnterEvent(st, ev.q, ev.r).reason, 'visited');
  assert.deepEqual(eventLevelArgs(ev), { kind: 'event', seed: ev.seed, theme: ev.theme, tier: ev.tier, scale: EVENT.RAMP[ev.slot] ?? 1 });   // 0.42: the early-slot ramp
});

test('a save inside an event loads on the map at that hex with the home mine intact; the home delta is never overwritten (saveTarget)', async () => {
  const { st, ev } = onEvent(777, 1);
  const home = await createMine({ seed: 11, w: 160, h: 240, genVersion: 5 });
  home.mat[(SURFACE_ROW + 3) * home.w + 40] = 0; home.changed[((SURFACE_ROW + 3) >> 5) * home.cx + (40 >> 5)] = 1;   // a dug cell of the home mine
  const homeDelta = JSON.stringify(getDelta(home));
  const lvl = await createMine(eventLevelArgs(ev));
  assert.equal(lvl.kind, 'event'); assert.ok(isLevelMine(lvl)); assert.equal(lvl.fog || null, null);
  beginEvent(st, ev); st.scene = 'mine';
  lvl.mat.fill(0); lvl.changed.fill(1);                                   // the level gets dug to bits
  assert.equal(saveTarget(lvl, home), home, 'the home mine is the save target');
  assert.equal(JSON.stringify(getDelta(saveTarget(lvl, home))), homeDelta);
  const view = saveView(st);
  assert.equal(view.level, null); assert.equal(view.scene, 'map'); assert.equal(st.level.kind, 'event', 'the live state keeps its level');
  const loaded = migrate({ v: SAVE_VERSION, state: json(view), mineDelta: JSON.parse(homeDelta) });
  assert.equal(loaded.level, null); assert.equal(loaded.scene, 'map'); assert.deepEqual(loaded.map.pos, { q: ev.q, r: ev.r });
  assert.deepEqual(loaded.map.events[ev.key], { visited: true, prize: false });
  assert.equal(canEnterEvent(loaded, ev.q, ev.r).reason, 'visited', 'no resume: the visit was used');
  const home2 = await createMine({ seed: 11, w: 160, h: 240, genVersion: 5 }); applyDelta(home2, JSON.parse(homeDelta));
  assert.equal(home2.mat[(SURFACE_ROW + 3) * home2.w + 40], 0, 'the home mine comes back as it was');
});

test('expiry with a full backpack loses nothing: the clock ends the level, the backpack, money and storage are untouched; live sticks go back into the backpack', async () => {
  const { st, ev } = onEvent(42, 3, 1000);
  const lvl = await createMine(eventLevelArgs(ev));
  beginEvent(st, ev);
  st.backpack.items = { [MAT_INDEX.gold]: 300, [MAT_INDEX.granite]: 50, wood: 3 };
  assert.ok(weight(st) > capacity(st), 'over full');
  const pack = json(st.backpack), store = json(st.storage), money = st.money;
  assert.equal(eventExpired(st), false); assert.ok(Math.abs(levelSecondsLeft(st) - (ev.end - 1000) / 1000) < 1e-9);
  st.stats.playMs = ev.end;
  assert.equal(eventExpired(st), true); assert.equal(levelSecondsLeft(st), 0);
  lvl.charges = [{ x: 5, y: 40, fuse: 30 }, { x: 9, y: 40, fuse: 50 }];
  assert.equal(refundCharges(lvl, st), 2);
  endEvent(st);
  assert.equal(st.level, null);
  assert.deepEqual(st.backpack, { items: { ...pack.items, dynamite: 2 } }); assert.deepEqual(st.storage, store); assert.equal(st.money, money);
});

test('one prize per event: the chest pays once with the event tier; reopening, a reload and a later level of the same event pay nothing', async () => {
  const { st, ev } = onEvent(42, 2, 5000);
  const lvl = await createMine(eventLevelArgs(ev));
  beginEvent(st, ev);
  const c = lvl.vault.chest; lvl.player.x = (c.x0 + c.x1) / 2; lvl.player.y = c.y1;
  assert.equal(nearPrize(lvl), true);
  const m0 = st.money, r1 = openEventPrize(st, lvl);
  assert.equal(r1.ok, true); assert.equal(r1.loot.tier, ev.tier); assert.ok(st.money > m0);
  assert.equal(eventRecord(st, ev.key).prize, true); assert.equal(lvl.vault.opened, true); assert.equal(nearPrize(lvl), false);
  const m1 = st.money;
  assert.equal(openEventPrize(st, lvl).reason, 'opened'); assert.equal(st.money, m1);
  const lvl2 = await createMine(eventLevelArgs(ev));                      // a rebuilt level of the same event (a resume would do this): still nothing
  assert.equal(openEventPrize(st, lvl2).reason, 'opened'); assert.equal(st.money, m1);
  const loaded = migrate({ v: SAVE_VERSION, state: json(saveView(st)) });
  assert.equal(loaded.map.events[ev.key].prize, true);
  endEvent(st); assert.equal(openEventPrize(st, lvl).reason, 'none', 'no level open');
});

test('the prize: tier multiplies the money; T2 gear only from Harvinainen up (never T3), deterministic per event', () => {
  const st = game(8);
  for (const seed of [1, 2, 3, 4, 5]) {
    const a = lootFor(st, { kind: 'event', seed, tier: 3 }), b = lootFor(st, { kind: 'event', seed, tier: 3 });
    assert.deepEqual(a, b);
    assert.ok(a.money >= 1000 * 1.45 - 10 && a.money <= 2000 * 1.45 + 10, 'money ' + a.money);
  }
  let g2 = 0, g3 = 0, g4 = 0;
  for (let seed = 1; seed <= 400; seed++) {
    if (lootFor(st, { kind: 'event', seed, tier: 2 }).gear) g2++;
    const l3 = lootFor(st, { kind: 'event', seed, tier: 3 }).gear; if (l3) { g3++; assert.equal(l3.tier, 2); }
    const l4 = lootFor(st, { kind: 'event', seed, tier: 4 }).gear; if (l4) { g4++; assert.equal(l4.tier, 2); }
  }
  assert.equal(g2, 0, 'gold rush (Epätavallinen): no gear');
  assert.ok(g3 / 400 > 0.22 && g3 / 400 < 0.38, 'Harvinainen ~30 %: ' + g3 / 400);
  assert.ok(g4 / 400 > 0.5 && g4 / 400 < 0.7, 'Eeppinen ~60 %: ' + g4 / 400);
});

test('the event shop: theme minerals at market price, + bonus only on the units dug in this event; from the backpack only; other minerals refused; rope and wood go into the backpack; steps as at home', () => {
  const { st, ev } = onEvent(42, 3, 1000);
  beginEvent(st, ev);
  const K = EVENT_KINDS[ev.theme], mat = MAT_INDEX[K.buy[0]];
  st.backpack.items[mat] = 10; st.storage.items[mat] = 10; st.level.dug[mat] = 10;
  const ref = json(st), plain = E.sell(ref, 'backpack', mat, 10);
  const rows = eventShopRows(st);
  assert.deepEqual(rows.map((r) => r.id), K.buy);
  assert.equal(rows[0].dug, 10);
  assert.ok(Math.abs(rows[0].value - plain.gained * (1 + ev.bonus)) < 0.05);
  const m0 = st.money, res = sellTheme(st, mat);
  assert.equal(res.sold, 10); assert.ok(Math.abs(st.money - m0 - plain.gained * (1 + ev.bonus)) < 0.05, 'paid +' + ev.bonus * 100 + ' %');
  assert.equal(st.level.dug[mat], undefined, 'the dug units are used up by the sale');
  assert.equal(st.backpack.items[mat], undefined); assert.equal(st.storage.items[mat], 10, 'the storage chest is not touched');
  st.backpack.items[MAT_INDEX.coal] = 5;
  assert.equal(sellTheme(st, MAT_INDEX.coal).sold, 0); assert.equal(st.backpack.items[MAT_INDEX.coal], 5);
  st.money = 1000; const wood0 = st.storage.items.wood || 0;
  assert.equal(buyEventGood(st, 'wood').ok, true); assert.equal(st.backpack.items.wood, 5); assert.equal(st.storage.items.wood || 0, wood0);
  assert.equal(buyEventGood(st, 'rope').ok, true); assert.equal(st.backpack.items.rope, 1);
  const s0 = st.player.steps; assert.equal(buyEventGood(st, 'steps').ok, true); assert.equal(st.player.steps, s0 + 5);
  st.money = 0; assert.equal(buyEventGood(st, 'rope').reason, 'money');
  endEvent(st); assert.equal(buyEventGood(st, 'rope').reason, 'none'); assert.equal(sellTheme(st, mat).sold, 0);
});

test('in an event level the storage chest is out of reach: dynamite is allowed but comes from the backpack', async () => {
  const { st, ev } = onEvent(1, 1, 1000);
  const lvl = await createMine(eventLevelArgs(ev));
  st.storage.items.dynamite = 5; st.backpack.items.dynamite = 0;
  assert.equal(canAfford(st, { dynamite: 1 }, lvl), false);
  st.backpack.items.dynamite = 2; assert.equal(canAfford(st, { dynamite: 1 }, lvl), true);
  spend(st, { dynamite: 1 }, lvl); assert.equal(st.backpack.items.dynamite, 1); assert.equal(st.storage.items.dynamite, 5);
});

test('records are pruned after KEEP_SLOTS slots; the clock text', () => {
  const st = game(3); st.map.events = { '0.0': { visited: true, prize: false }, '5.1': { visited: true, prize: true } };
  st.stats.playMs = 6 * EVENT.SLOT_MS; pruneEvents(st);
  assert.deepEqual(Object.keys(st.map.events), ['5.1']);
  assert.equal(clockText(125), '2:05'); assert.equal(clockText(0.2), '0:01'); assert.equal(clockText(0), '0:00'); assert.equal(clockText(-3), '0:00');
  const ev = activeEvents(st)[0]; assert.ok(timeLeft(st, ev) > 0);
  assert.equal(codeOf(st), 1); assert.ok(eventCandidates(st)[0].length + eventCandidates(st)[1].length > 20);
});

test('review fix: the event bonus is paid only on units dug inside the event (min(sold, dug left)), never on minerals carried from home', () => {
  const { st, ev } = onEvent(42, 3, 1000);
  beginEvent(st, ev);
  const mat = MAT_INDEX[EVENT_KINDS[ev.theme].buy[0]];
  st.backpack.items[mat] = 10;                                   // carried in from home: nothing dug here
  const ref = json(st), plain = E.sell(ref, 'backpack', mat, 10);
  assert.equal(eventShopRows(st)[0].dug, 0);
  assert.ok(Math.abs(eventShopRows(st)[0].value - plain.gained) < 0.01, 'no bonus in the row value');
  let res = sellTheme(st, mat);
  assert.equal(res.bonus, 0); assert.ok(Math.abs(res.gained - plain.gained) < 0.01);
  // 10 in the pack, 4 of them dug here: the bonus covers 4 (the first 4 of the batch, at the plain market quote)
  st.backpack.items[mat] = 10; st.level.dug[mat] = 4;
  const ref2 = json(st), q4 = Number((E.quote(ref2, mat, 4)).toFixed(2));
  res = sellTheme(st, mat, 6);
  assert.equal(res.sold, 6); assert.ok(Math.abs(res.bonus - q4 * ev.bonus) < 0.02, res.bonus + ' vs ' + q4 * ev.bonus);
  assert.equal(st.level.dug[mat], undefined);
  res = sellTheme(st, mat); assert.equal(res.sold, 4); assert.equal(res.bonus, 0, 'the dug units were used up');
});

test('review fix: the event bonus comes from the plain market quote, never stacked on a merchant contract price', () => {
  const { st, ev } = onEvent(42, 3, 1000);
  beginEvent(st, ev);
  const mat = MAT_INDEX[EVENT_KINDS[ev.theme].buy[0]];
  st.backpack.items[mat] = 5; st.level.dug[mat] = 5;
  const noDeal = json(st), base = E.quote(noDeal, mat, 5);
  st.contracts = [{ mat, pct: 50, left: 600, unitsLeft: 100 }];
  const withDeal = E.quote(json(st), mat, 5);
  assert.ok(withDeal > base * 1.4, 'the contract raises the sale');
  const res = sellTheme(st, mat);
  assert.ok(Math.abs(res.bonus - base * ev.bonus) < 0.02, res.bonus + ' vs ' + base * ev.bonus);
  assert.ok(Math.abs(res.gained - (withDeal + base * ev.bonus)) < 0.03);
});

test('review fix: digging and blasting inside an event level count the dug units (state.level.dug); at home nothing is counted', async () => {
  const { st, ev } = onEvent(42, 3, 1000);
  const lvl = await createMine(eventLevelArgs(ev));
  beginEvent(st, ev);
  st.player.upgrades.capacity = 50;
  const mat = MAT_INDEX[EVENT_KINDS[ev.theme].buy[0]];
  let at = -1;
  for (let i = 0; i < lvl.mat.length && at < 0; i++) if (lvl.mat[i] === mat && !lvl.prot[i]) at = i;
  assert.ok(at >= 0, 'the level holds the theme mineral');
  const x = at % lvl.w, y = (at - x) / lvl.w;
  for (let k = 0; k < 40 && lvl.mat[at] === mat; k++) hitCell(lvl, st, TOOLS.pickaxe, x, y, 1, 0);
  assert.ok(st.backpack.items[mat] > 0);
  assert.ok(Math.abs((st.level.dug[mat] || 0) - st.backpack.items[mat]) < 1e-6, 'every unit picked up here is counted');
  // a blast's loot counts too
  const before = st.level.dug[mat] || 0, pack0 = st.backpack.items[mat] || 0;
  let bt = -1;
  for (let i = 0; i < lvl.mat.length && bt < 0; i++) if (lvl.mat[i] === mat && !lvl.prot[i] && Math.abs(i - at) > lvl.w * 6) bt = i;
  if (bt >= 0) {
    const bx = bt % lvl.w, by = (bt - bx) / lvl.w;
    lvl.charges = [{ x: bx, y: by, fuse: 1, n: 1 }];
    explode(lvl, st, lvl.charges[0]);
    assert.ok(Math.abs(((st.level.dug[mat] || 0) - before) - ((st.backpack.items[mat] || 0) - pack0)) < 1e-6, 'blast pickups counted');
    assert.ok((st.level.dug[mat] || 0) > before);
  }
  // the home mine: nothing counted
  const home = { ...lvl, kind: 'home' }; const d0 = JSON.stringify(st.level.dug);
  let hm = -1; for (let i = 0; i < home.mat.length && hm < 0; i++) if (home.mat[i] && MATERIALS[home.mat[i]].price > 0 && !home.prot[i]) hm = i;
  hitCell(home, st, TOOLS.pickaxe, hm % home.w, Math.floor(hm / home.w), 1, 0);
  assert.equal(JSON.stringify(st.level.dug), d0);
});

test('review fix: on an island map a bridge built while a slot runs never moves its events (the slot is pinned to the bridges of its start)', () => {
  let checked = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const st = game(seed, 2);
    st.stats.playMs = 3 * EVENT.SLOT_MS + 1000;
    const before = activeEvents(st).map((e) => [e.key, e.q, e.r]);
    assert.ok(st.map.events['3'] && st.map.events['2'], 'the running slots are pinned');
    assert.deepEqual(st.map.events['3'], { bridges: 0 });
    // build bridges from the start island (whatever sites there are), as the game would
    for (let k = 0; k < 3; k++) {                                 // build real bridge sites out of the reached islands, as the game would
      const reached = reachedIslands(st), opts = [];
      for (const c of reached) for (const f of frontierCells(st)) { const key = bridgeKeyOf(c, f); if (key && siteOf(st, key)) opts.push(key); }
      if (!opts.length) break;
      st.map.bridges = [...(st.map.bridges || []), opts.sort()[0]];
    }
    const nb = st.map.bridges.length;
    const noPin = json(st); noPin.map.events = {};
    if (JSON.stringify(eventsAt(noPin, st.stats.playMs).map((e) => [e.key, e.q, e.r])) !== JSON.stringify(before)) checked++;   // without the pin they would have moved
    assert.deepEqual(activeEvents(st).map((e) => [e.key, e.q, e.r]), before, 'seed ' + seed);
    assert.deepEqual(eventsAt(json(st), st.stats.playMs).map((e) => [e.key, e.q, e.r]), before, 'a save round trip keeps the pin');
    // the next slot sees the new land
    st.stats.playMs = 4 * EVENT.SLOT_MS + 1000; activeEvents(st);
    assert.equal(st.map.events['4'].bridges, nb);
    // pins survive the sanitizer, junk pins are dropped, records unchanged
    const clean = sanitizeEvents({ ...st.map.events, '9': { bridges: -1 }, '10': { bridges: 'x' }, '11': null, '3.0': { visited: true, prize: true } });
    assert.deepEqual(clean['4'], { bridges: nb }); assert.ok(!('9' in clean) && !('10' in clean) && !('11' in clean)); assert.deepEqual(clean['3.0'], { visited: true, prize: true });
  }
  assert.ok(checked >= 4, 'without pins the bridges would move running events: ' + checked);
  // continents write no pins
  const c = game(3, 1); c.stats.playMs = 2 * EVENT.SLOT_MS; activeEvents(c); assert.deepEqual(c.map.events, {});
});
