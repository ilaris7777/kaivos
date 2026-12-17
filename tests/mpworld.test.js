// Multiplayer M3/M4 (transport-independent): the multiplayer world as a local host save slot (kind 'mp': party + cash log), stable guest keys,
// "Pohjaksi yksinpelin tallennus", the v25 -> v26 migration, the guest's shop through the economy port, and the host-only countdowns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeHub } from '../js/net/transport.js';
import { createHost } from '../js/net/host.js';
import { createGuest } from '../js/net/guest.js';
import { remoteEconomy, localEconomy } from '../js/net/econPort.js';
import { createMine, applyDelta, getDelta, teleportToShop } from '../js/mine/model/mine.js';
import { playerIndex } from '../js/mine/model/players.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import { playerCtx } from '../js/shared/party.js';
import { cashLog, enableCashLog } from '../js/shared/cashLog.js';
import { createSaver } from '../js/shared/save.js';
import { createSlots, slotKey } from '../js/shared/slots.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { MP_KIND, PARTY_MAX, partyToSave, sanitizeParty, trimParty, emptySlice, cleanGuestKey, newGuestKey, guestKeyFrom, mpBlobFrom } from '../js/shared/mpWorld.js';
import { VERSIONS } from '../js/net/protocol.js';
import { parseImport } from '../js/shared/saveFile.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import * as E from '../js/shop/model/economy.js';

const STEP = 1 / 60, MS = 1000 / 60;
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, crouch: false, jumpHeld: false, use: false, aim: null, hotbar: null, ...o });
const flush = () => new Promise((r) => setImmediate(r));
const KEY_A = 'aino-key-0001', KEY_B = 'eero-key-0002';

/** Host + guests on a fake hub; party = the world's saved guests (Map). */
async function session({ state, mine, party, guests = [] } = {}) {
  const hub = createFakeHub({ latency: 30, jitter: 0, seed: 3 });
  const s = { hub, state: state || newGame(77), mine: mine || await createMine({ seed: 77 }), clients: [] };
  s.host = createHost({ transport: hub.connect('H'), getState: () => s.state, getMine: () => s.mine, now: () => hub.now, name: 'Ilari', party });
  s.add = (name, key, peer = 'G' + s.clients.length) => { const c = createGuest({ transport: hub.connect(peer), name, key, now: () => hub.now }); s.clients.push(c); return c; };
  for (const [name, key] of guests) s.add(name, key);
  s.run = async (n, hostIn = () => IN(), guestIn = () => IN()) => {
    for (let i = 0; i < n; i++) {
      s.host.step(hostIn(i, s.mine), STEP);
      for (let g = 0; g < s.clients.length; g++) { const c = s.clients[g]; c.step(c.status === 'ready' ? guestIn(i, g, c) : null, STEP); }
      hub.advance(MS);
      if (s.clients.some((c) => c.status === 'joining' || c.status === 'connecting')) await flush();
    }
  };
  s.ready = async (max = 600) => { for (let i = 0; i < max && s.clients.some((c) => c.status === 'connecting' || c.status === 'joining'); i++) await s.run(1); };
  s.body = (id) => s.mine.players[playerIndex(s.mine, id)];
  s.act = async (c, a, p) => { const pr = c.act(a, p); let r = null; pr.then((v) => { r = v; }); for (let i = 0; i < 120 && !r; i++) { await s.run(1); await flush(); } return r; };
  s.wait = async (pr) => { let r = null, done = false; pr.then((v) => { r = v; done = true; }); for (let i = 0; i < 120 && !done; i++) { await s.run(1); await flush(); } return r; };
  return s;
}
const sameTerrain = (a, b) => { for (const k of ['mat', 'den', 'build']) { if (a[k].length !== b[k].length) return k + ' length'; for (let i = 0; i < a[k].length; i++) if (a[k][i] !== b[k][i]) return k + ' @' + i; } return null; };
const dig = (i, m) => { const p = m.players[0]; return IN({ use: true, hotbar: 0, moveX: i % 200 < 100 ? 1 : -1, aim: { x: p.x + (i % 5) - 2, y: p.y + 3 } }); };

// ---------------------------------------------------------------- keys
test('guest keys: well-formed only; a browser keeps its key in storage; extra dev tabs get their own', () => {
  assert.equal(cleanGuestKey('abc'), null); assert.equal(cleanGuestKey('x'.repeat(65)), null); assert.equal(cleanGuestKey('a b c d e f g h'), null); assert.equal(cleanGuestKey(42), null);
  assert.equal(cleanGuestKey('Abc-123_xyz'), 'Abc-123_xyz');
  const k = newGuestKey(); assert.ok(cleanGuestKey(k)); assert.notEqual(newGuestKey(), k);
  const m = new Map(), store = { getItem: (x) => (m.has(x) ? m.get(x) : null), setItem: (x, v) => m.set(x, v) };
  const a = guestKeyFrom(store); assert.equal(guestKeyFrom(store), a, 'the same key next time');
  assert.notEqual(guestKeyFrom(store, '2'), a, 'a second dev tab is another guest');
  m.set('kaivos:guestKey', 'junk!'); assert.notEqual(guestKeyFrom(store), 'junk!', 'a broken stored key is replaced');
  assert.ok(cleanGuestKey(guestKeyFrom({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } })), 'no storage: a key for this session');
});

test('host: a guest without a key is refused, the same key twice at once is refused, an unknown key gets a fresh slice', async () => {
  const s = await session({ guests: [['Aino', KEY_A]] });
  await s.ready();
  const twin = s.add('Aino2', KEY_A), keyless = s.add('Nokey', undefined);
  // a guest with no key gets a random one (createGuest), so make one that sends none at all
  const raw = s.hub.connect('raw'); let refused = null; raw.onMessage((f, m) => { if (m.t === 'refuse') refused = m.reason; });
  raw.send('H', { t: 'hello', v: { proto: 1, app: '0.43', save: SAVE_VERSION, gen: 7 }, name: 'X' });
  await s.run(200);                                              // (the twin is refused once the first one has kept talking for ~2.5 s)
  assert.equal(twin.status, 'refused'); assert.equal(twin.reason, 'inUse');
  assert.equal(keyless.status, 'ready', 'createGuest without a key makes one up: a new player');
  assert.equal(refused, 'key');
  const ctx = playerCtx(s.state, keyless.pid);
  assert.deepEqual(ctx.backpack.items, {}); assert.deepEqual(ctx.player.owned, []);
});

// ---------------------------------------------------------------- save / load
async function playedWorld() {
  const state = newGame(4242); state.money = 20000;
  const s = await session({ state, party: new Map(), guests: [['Aino', KEY_A], ['Eero', KEY_B]] });
  await s.ready();
  await s.run(400, dig, (i, g, c) => dig(i, c.mine));          // everyone digs: terrain, backpacks
  const [a, b] = s.clients;
  teleportToShop(s.mine, s.body(a.pid)); await s.run(10);
  assert.equal((await s.act(a, 'buyTool', { id: 'drill' })).ok, true);
  assert.equal((await s.act(a, 'buyWood', { n: 5 })).ok, true);
  playerCtx(s.state, b.pid).backpack.items[MAT_INDEX.coal] = 9;
  playerCtx(s.state, b.pid).player.upgrades.pickPower = 3;
  E.buyRope(s.state, 1);                                         // the host spends too
  await s.run(60);
  return s;
}

test('an mp world saved and loaded is identical: state, terrain, party (backpacks, tools, upgrades) and the cash log; the slot card says mp', async () => {
  const s = await playedWorld();
  const [a, b] = s.clients;
  const storage = createMemoryBackend(), slots = createSlots({ storage }), saver = createSaver({ storage, getDelta, slot: 's1', slots });
  await slots.createSlot({ id: 's1', name: 'Yhteinen', state: s.state, kind: MP_KIND });
  const party = s.host.party();
  assert.deepEqual([...party.keys()].sort(), [KEY_A, KEY_B]);
  await saver.save(s.state, s.mine, { mp: { party, cash: cashLog(s.state) } });
  const blob = JSON.parse(await storage.get(slotKey('s1')));
  assert.equal(blob.kind, 'mp'); assert.equal(blob.v, SAVE_VERSION);
  assert.ok(!('beacons' in blob.party[KEY_A].player) && !('relics' in blob.party[KEY_A].player), 'the team keys are never saved in a slice');
  assert.equal(blob.party[KEY_A].name, 'Aino');
  assert.ok(blob.cash.every((e) => typeof e.n === 'string' && e.n), 'every cash entry carries the buyer\'s name');
  assert.ok(blob.cash.some((e) => e.n === 'Aino' && e.what === 'tool:drill') && blob.cash.some((e) => e.n === 'Ilari' && e.what === 'item:rope'));
  const { list } = await slots.listSlots();
  assert.equal(list[0].kind, 'mp');

  const loaded = await saver.load();
  assert.equal(loaded.kind, 'mp');
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.state)), JSON.parse(JSON.stringify(migrate(JSON.parse(JSON.stringify({ v: SAVE_VERSION, state: s.state }))))), 'the state is what a single-player load gives');
  assert.equal(loaded.state.money, s.state.money);
  const m2 = await createMine(s.mine.createArgs); applyDelta(m2, loaded.mineDelta);
  assert.equal(sameTerrain(s.mine, m2), null, 'the terrain comes back cell for cell');
  for (const [key, c] of [[KEY_A, a], [KEY_B, b]]) {
    const live = playerCtx(s.state, c.pid), got = loaded.party.get(key);
    assert.deepEqual(got.backpack, JSON.parse(JSON.stringify(live.backpack)), key + ' backpack');
    for (const k of ['hotbar', 'owned', 'gadgets', 'steps']) assert.deepEqual(got.player[k], JSON.parse(JSON.stringify(live.player[k])), key + ' ' + k);
    for (const k of new Set([...Object.keys(got.player.upgrades), ...Object.keys(live.player.upgrades)])) assert.equal(got.player.upgrades[k], live.player.upgrades[k] || 0, key + ' upgrade ' + k);   // a fresh slice lacks the newest lines: the load fills them with 0
  }
  assert.ok(loaded.party.get(KEY_A).player.owned.includes('drill'));
  assert.equal(loaded.party.get(KEY_B).player.upgrades.pickPower, 3);
  assert.deepEqual(loaded.cash, JSON.parse(JSON.stringify(cashLog(s.state))));
  // a second save of the loaded world writes the same blob (stable round trip)
  const st2 = loaded.state; enableCashLog(st2, loaded.cash);
  await saver.save(st2, m2, { mp: { party: loaded.party, cash: cashLog(st2) } });
  const blob2 = JSON.parse(await storage.get(slotKey('s1')));
  assert.deepEqual(blob2.party, blob.party); assert.deepEqual(blob2.cash, blob.cash); assert.deepEqual(blob2.mineDelta, blob.mineDelta);
});

test('rejoin from a saved world: a returning key gets its backpack and tools back (under any name), an unknown key starts fresh', async () => {
  const s = await playedWorld();
  const [a] = s.clients;
  const storage = createMemoryBackend(), saver = createSaver({ storage, getDelta, slot: 's1' });
  const aBag = JSON.parse(JSON.stringify(playerCtx(s.state, a.pid).backpack));
  s.host.close(); await s.run(5);
  assert.equal(a.status, 'left'); assert.equal(a.reason, 'hostLeft');
  await saver.save(s.state, s.mine, { mp: { party: s.host.party(), cash: cashLog(s.state) } });
  // the next day: load, rebuild, host again
  const loaded = await saver.load();
  const mine = await createMine(s.mine.createArgs); applyDelta(mine, loaded.mineDelta); enableCashLog(loaded.state, loaded.cash);
  const s2 = await session({ state: loaded.state, mine, party: loaded.party, guests: [['Aino (kone 2)', KEY_A], ['Uusi', 'brand-new-key-9']] });
  await s2.ready();
  const [back, fresh] = s2.clients;
  assert.deepEqual(back.state.backpack, aBag, 'the backpack is back');
  assert.ok(back.state.player.owned.includes('drill'), 'the bought drill is back');
  assert.deepEqual(fresh.state.backpack.items, {}); assert.deepEqual(fresh.state.player.owned, []);
  assert.equal(s2.host.party().get(KEY_A).name, 'Aino (kone 2)', 'the name is display only: the newest one is kept');
  assert.equal(s2.host.party().size, 3, 'Eero stays in the world though not playing');
  assert.equal(cashLog(back.state).length, cashLog(loaded.state).length, 'the guest sees the saved cash log');
});

test('saved party slices are validated like the host\'s own player: junk keys / entries dropped, amounts cleaned, unowned tools off the hotbar', () => {
  const st = newGame(5); st.player.beacons.owned = 2;
  const raw = {
    'good-key-001': { name: '  Aino\u0007  ', player: { hotbar: ['pickaxe', 'drill', null], sel: 1, upgrades: { pickPower: 999, nope: 3 }, owned: ['drill', 'laser'], beacons: { owned: 99 } }, backpack: { items: { [MAT_INDEX.coal]: '4', bad: -1, x: 'zz' } } },
    'bad key!': { name: 'x', player: {}, backpack: { items: {} } },
    'no-player-002': { name: 'x' },
    'empty-3-aaaa': { player: {}, backpack: 'junk' },
  };
  const p = sanitizeParty(raw, JSON.stringify(st), SAVE_VERSION);
  assert.deepEqual([...p.keys()], ['good-key-001', 'empty-3-aaaa']);
  const g = p.get('good-key-001');
  assert.equal(g.name, 'Aino');
  assert.deepEqual(g.backpack.items, { [MAT_INDEX.coal]: 4 });
  assert.deepEqual(g.player.owned, ['drill']);
  assert.equal(g.player.hotbar[1], 'drill'); assert.equal(g.player.hotbar.length, 10);
  assert.ok(g.player.upgrades.pickPower <= 50 && g.player.upgrades.pickPower > 0);
  assert.ok(!('beacons' in g.player), 'team keys are not part of a slice');
  const e = p.get('empty-3-aaaa');
  assert.equal(e.name, 'Vieras'); assert.deepEqual(e.backpack.items, {}); assert.deepEqual(e.player.owned, []);
  assert.deepEqual(e.player.upgrades.pickPower, 0, 'a missing field gets the default, never the host\'s value');
  // partyToSave drops what cannot be a slice
  const out = partyToSave(new Map([['ok-key-12345', { name: 'A', player: { hotbar: [], beacons: {} }, backpack: { items: {} } }], ['bad', { name: 'B', player: {}, backpack: {} }]]));
  assert.deepEqual(Object.keys(out), ['ok-key-12345']); assert.ok(!('beacons' in out['ok-key-12345'].player));
});

test('migration v25 -> v26: a v25 save loads as a single-player game with no party; the state is unchanged apart from the version', async () => {
  const st = newGame(9); st.money = 1234; st.backpack.items[MAT_INDEX.iron] = 2; st.v = 25;
  const v25 = JSON.stringify({ v: 25, state: st, mineDelta: { chunks: {} } });
  const out = migrate(JSON.parse(v25));
  assert.equal(out.v, 26);
  const want = JSON.parse(v25).state; want.v = 26;
  assert.deepEqual(JSON.parse(JSON.stringify(out)), JSON.parse(JSON.stringify(migrate({ v: 26, state: want }))));
  const storage = createMemoryBackend(); await storage.set(slotKey('s1'), v25);
  const saver = createSaver({ storage, getDelta, slot: 's1' });
  const loaded = await saver.load();
  assert.equal(loaded.kind, 'sp'); assert.equal(loaded.party, undefined); assert.equal(loaded.cash, undefined);
  assert.equal(loaded.state.money, 1234);
  await saver.save(loaded.state, null);
  const blob = JSON.parse(await storage.get(slotKey('s1')));
  assert.equal(blob.v, 26); assert.ok(!('kind' in blob) && !('party' in blob) && !('cash' in blob), 'a single-player blob keeps its old shape');
  // an mp blob of an older version: its slices are migrated with it
  const mp = JSON.parse(v25); mp.kind = 'mp'; mp.party = { 'old-guest-01': { name: 'Vanha', player: { hotbar: ['pickaxe'], upgrades: {} }, backpack: { items: { [MAT_INDEX.coal]: 1 } } } }; mp.cash = [{ by: 'g1', what: 'tool:drill', amount: 5000, t: 3 }, { junk: 1 }];
  await storage.set(slotKey('s1'), JSON.stringify(mp));
  const l2 = await saver.load();
  assert.equal(l2.kind, 'mp'); assert.equal(l2.party.get('old-guest-01').backpack.items[MAT_INDEX.coal], 1); assert.equal(l2.party.get('old-guest-01').player.hotbar.length, 10);
  assert.deepEqual(l2.cash, [{ by: 'g1', what: 'tool:drill', amount: 5000, t: 3 }]);
});

test('"Pohjaksi yksinpelin tallennus": a new mp slot from a copy of a single-player slot; the source is untouched; an mp slot cannot be copied again; import keeps the kind', async () => {
  const storage = createMemoryBackend(), slots = createSlots({ storage }), saver = createSaver({ storage, getDelta, slot: 's1', slots });
  const st = newGame(31, { name: 'Oma' }); st.money = 777;
  const mine = await createMine({ seed: st.mine.seed });
  await slots.createSlot({ id: 's1', name: 'Oma', state: st });
  await saver.save(st, mine);
  const before = await storage.get(slotKey('s1')), beforeIdx = (await slots.listSlots()).list.find((m) => m.id === 's1');
  const meta = await slots.copyToMp('s1');
  assert.equal(meta.kind, 'mp'); assert.equal(meta.name, 'Oma (moninpeli)'); assert.notEqual(meta.id, 's1');
  assert.equal(await storage.get(slotKey('s1')), before, 'the single-player blob is byte for byte the same');
  const after = (await slots.listSlots()).list.find((m) => m.id === 's1');
  assert.deepEqual({ ...after }, { ...beforeIdx }, 'and its card');
  assert.ok(!('kind' in after));
  saver.setSlot(meta.id);
  const l = await saver.load();
  assert.equal(l.kind, 'mp'); assert.equal(l.party.size, 0); assert.deepEqual(l.cash, []);
  assert.equal(l.state.money, 777);
  saver.setSlot('s1');
  assert.equal((await saver.load()).kind, 'sp');
  await assert.rejects(slots.copyToMp(meta.id), /bad kind/);
  await assert.rejects(slots.copyToMp('s9'), /missing/);
  assert.throws(() => mpBlobFrom('{"v":26,"kind":"mp","state":{}}'), /already mp/);
  // export / import of an mp world: it comes back as an mp world
  const imp = parseImport(await slots.readRaw(meta.id));
  assert.equal(imp.ok, true); assert.equal(imp.kind, 'mp');
  const m2 = await slots.importSlot(imp);
  assert.equal(m2.kind, 'mp');
  const sp = parseImport(before); assert.equal(sp.kind, null);
});

// ---------------------------------------------------------------- the guest's shop through the economy port
test('guest shop (remote economy port): buys from the team cash with and without enough money, sells move the shared market, store / drop / hotbar go to the host', async () => {
  const state = newGame(55); state.money = 6000;
  const s = await session({ state, guests: [['Aino', KEY_A]] });
  await s.ready();
  const c = s.clients[0], econ = remoteEconomy(c), ctx = () => playerCtx(s.state, c.pid);
  assert.equal(econ.remote, true); assert.equal(econ.can('buySteps'), false);
  // not at the shop: refused
  s.body(c.pid).x = 5; await s.run(5);
  const far = await s.wait(econ.buyWood(5));
  assert.equal(far.ok, false); assert.equal(far.reason, 'notThere');
  teleportToShop(s.mine, s.body(c.pid)); await s.run(20);
  // a tool with enough team cash: the money is the team's, the tool is the guest's
  const r1 = await s.wait(econ.buyTool('drill'));
  assert.equal(r1.ok, true);
  assert.equal(s.state.money, 6000 - E.TOOL_PRICES.drill);
  assert.ok(ctx().player.owned.includes('drill')); assert.ok(!s.state.player.owned.includes('drill'), 'the host does not get the guest\'s tool');
  assert.ok(c.state.player.owned.includes('drill'), 'the guest\'s copy has it when the answer arrives');
  assert.equal(c.state.money, s.state.money, 'and the team cash');
  // not enough: refused, nothing spent
  const money = s.state.money;
  const r2 = await s.wait(econ.buyTool('dynamite'));
  assert.equal(r2.ok, false); assert.equal(r2.reason, 'money'); assert.equal(s.state.money, money);
  const r3 = await s.wait(econ.buySteps(1));
  assert.equal(r3.ok, false); assert.equal(r3.reason, 'hostOnly');
  // selling moves the shared market exactly like a local sale of the same amount
  const iron = MAT_INDEX.iron, twin = JSON.parse(JSON.stringify(s.state));
  ctx().backpack.items[iron] = 20; await s.run(40);
  assert.equal(c.state.backpack.items[iron], 20);
  const sold = await s.wait(econ.sell('backpack', iron, 10));
  assert.ok(sold.ok && sold.sold === 10 && sold.gained > 0);
  twin.backpack.items = { [iron]: 20 }; twin.money = money;
  const local = E.sell(twin, 'backpack', iron, 10);
  assert.equal(sold.gained, local.gained, 'same money as a local sale');
  assert.deepEqual(s.state.market, twin.market, 'the shared market moved exactly like the local one');
  const all = await s.wait(econ.sellAll('backpack'));
  assert.ok(all.ok && all.sold === 10);
  assert.equal(c.state.backpack.items[iron] || 0, 0); assert.equal(c.state.money, s.state.money);
  // store one, store all at the shop
  ctx().backpack.items[MAT_INDEX.coal] = 3; ctx().backpack.items[MAT_INDEX.copper] = 2; await s.run(40);
  const st1 = await s.wait(econ.storeOne(MAT_INDEX.coal));
  assert.equal(st1.moved, 3); assert.equal(s.state.storage.items[MAT_INDEX.coal], 3);
  assert.equal((await s.wait(econ.storeAll())).ok, true); assert.equal(s.state.storage.items[MAT_INDEX.copper], 2);
  // drop and hotbar
  ctx().backpack.items[MAT_INDEX.coal] = 4; await s.run(40);
  assert.equal((await s.wait(econ.drop(MAT_INDEX.coal))).dropped, 4); assert.equal(ctx().backpack.items[MAT_INDEX.coal], undefined);
  const hb = ctx().player.hotbar.slice(); [hb[0], hb[1]] = [hb[1], hb[0]]; const di = hb.indexOf('drill'); if (di >= 0) hb[di] = null; hb[9] = 'drill';
  assert.equal((await s.wait(econ.setHotbar(hb, 9))).ok, true); assert.deepEqual(ctx().player.hotbar, hb);
  const bad = hb.slice(); bad[8] = 'dynamite';
  assert.equal((await s.wait(econ.setHotbar(bad, 0))).reason, 'param', 'a tool the guest does not own cannot go on its hotbar');
  const dup = hb.slice(); dup[8] = dup[0];
  assert.equal((await s.wait(econ.setHotbar(dup, 0))).reason, 'param');
  await s.run(40);
  assert.deepEqual(c.state.player.hotbar, hb);
  // the cash log says who bought
  assert.ok(cashLog(s.state).some((e) => e.by === c.pid && e.what === 'tool:drill' && e.n === 'Aino'));
  // the local port gives the same shapes at once
  const lp = localEconomy(newGame(1));
  assert.deepEqual(lp.storeOne(MAT_INDEX.coal), { ok: true, moved: 0 }); assert.equal(lp.can('buySteps'), true);
});

test('upgrades and museum through the port; a deliver with nothing to give answers given 0', async () => {
  const state = newGame(56); state.money = 1e6;
  const s = await session({ state, guests: [['Aino', KEY_A]] });
  await s.ready();
  const c = s.clients[0], econ = remoteEconomy(c);
  teleportToShop(s.mine, s.body(c.pid)); await s.run(20);
  const line = E.visibleLines(s.state)[0];
  const r = await s.wait(econ.buyUpgradesMax(line, []));
  const lvl = playerCtx(s.state, c.pid).player.upgrades[line];
  assert.equal(r.level, lvl); assert.equal(s.state.player.upgrades[line], 0, 'the host\'s own level is untouched');
  assert.equal(c.state.player.upgrades[line], lvl);
  const o = s.state.orders.list[0];
  if (o) { const d = await s.wait(econ.deliver(o.id)); assert.equal(d.given, 0); }
});

// ---------------------------------------------------------------- host-only flows
test('countdown: the guests see 10 ... 1, 0, then the host\'s new mine; the guest rebuilds it; a cancelled countdown says -1', async () => {
  const s = await session({ guests: [['Aino', KEY_A]] });
  await s.ready();
  const c = s.clients[0], seen = [], hostSeen = [];
  const notes = [];
  // listen through a second guest built with an onEvent
  const g2 = createGuest({ transport: s.hub.connect('G9'), name: 'Eero', key: KEY_B, now: () => s.hub.now, onEvent: (type, d) => { if (type === 'notice') notes.push(d); } });
  s.clients.push(g2);
  await s.ready();
  const ep0 = c.ep;
  let fired = 0;
  s.host.countdown('newMine', 10, async () => { fired++; s.mine = await createMine({ seed: 1234 }); });
  for (let i = 0; i < 11 * 60 && !fired; i++) { await s.run(1); if (s.host.counting) hostSeen.push(s.host.counting.left); }
  assert.equal(fired, 1);
  for (let i = 0; i < 300 && (c.ep === ep0 || c.status !== 'ready'); i++) { await s.run(1); await flush(); }
  const lefts = notes.filter((n) => n.kind === 'newMine').map((n) => n.left);
  assert.deepEqual(lefts, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], 'one notice per whole second, in order');
  assert.ok(hostSeen[0] === 10 && hostSeen.includes(1));
  assert.ok(c.ep > ep0, 'the guest joined the new world');
  assert.equal(c.mine.createArgs ? c.mine.createArgs.seed : 1234, 1234);
  assert.equal(c.mine.w, s.mine.w);
  // cancel
  notes.length = 0;
  s.host.countdown('level', 10, () => { fired++; });
  await s.run(70);
  s.host.cancelCountdown();
  await s.run(700);
  assert.equal(fired, 1, 'a cancelled flow never runs');
  assert.deepEqual(notes.map((n) => n.left), [10, 9, -1]);
  seen.length = 0;
});

test('the guests see where the host is (the map or the mine) and the host\'s map hex', async () => {
  const s = await session({ guests: [['Aino', KEY_A]] });
  await s.ready();
  const c = s.clients[0];
  s.state.scene = 'map'; s.state.map.pos = { q: 2, r: -1 };
  await s.run(90);
  assert.deepEqual(c.state.where, { scene: 'map', level: null });
  assert.deepEqual(c.state.map.pos, { q: 2, r: -1 });
});

// ---------------------------------------------------------------- review fixes: the newest guests are kept
test('party cap: the save keeps the NEWEST 32 guests; the live party drops the oldest absent ones, empty slices first; a returning guest is never cut', async () => {
  const slice = (coal) => ({ name: 'x', player: { hotbar: [], upgrades: {}, owned: [] }, backpack: { items: coal ? { [MAT_INDEX.coal]: coal } : {} } });
  const m = new Map(); for (let i = 0; i < 40; i++) m.set('guestkey-' + String(i).padStart(3, '0'), slice(i % 2));
  const saved = partyToSave(m);
  assert.equal(Object.keys(saved).length, PARTY_MAX);
  assert.ok('guestkey-039' in saved && !('guestkey-007' in saved), 'the newest kept, the oldest cut');
  assert.deepEqual(Object.keys(saved), [...m.keys()].slice(-PARTY_MAX), 'oldest first, as joined');
  assert.deepEqual([...sanitizeParty({ ...Object.fromEntries([...m].map(([k, v]) => [k, v])) }, newGame(1), SAVE_VERSION).keys()], [...m.keys()].slice(-PARTY_MAX), 'loading keeps the newest too');
  assert.equal(emptySlice(slice(0)), true); assert.equal(emptySlice(slice(2)), false);
  assert.equal(emptySlice({ player: { owned: ['drill'] }, backpack: { items: {} } }), false);
  const live = new Map(m), dropped = trimParty(live, new Set(['guestkey-000']));
  assert.equal(live.size, PARTY_MAX); assert.equal(dropped.length, 8);
  assert.ok(live.has('guestkey-000'), 'a guest playing right now stays');
  assert.ok(dropped.every((k) => Number(k.slice(-3)) % 2 === 0), 'empty slices go first: ' + dropped.join(','));
  // over the host: one guest with a full backpack, then 33 quick visitors; the first comes back and keeps its things
  const party = new Map();
  const s = await session({ party, guests: [['Aino', KEY_A]] });
  await s.ready();
  playerCtx(s.state, s.clients[0].pid).backpack.items[MAT_INDEX.coal] = 5;
  s.clients[0].leave(); s.clients.length = 0; await s.run(10);
  for (let i = 0; i < 33; i++) {
    const r = s.hub.connect('V' + i); r.send('H', { t: 'hello', v: VERSIONS, name: 'V' + i, key: 'visitor-' + String(i).padStart(4, '0') });
    await s.run(4); r.send('H', { t: 'bye' }); await s.run(2);
  }
  assert.ok(party.size <= PARTY_MAX, 'the live map is capped (' + party.size + ')');
  assert.ok(party.has(KEY_A), 'the guest with something in the backpack was kept over the empty visitors');
  const back = s.add('Aino', KEY_A, 'A2'); await s.ready();
  assert.equal(back.state.backpack.items[MAT_INDEX.coal], 5);
  assert.ok(KEY_A in partyToSave(s.host.party()), 'and saved');
});
