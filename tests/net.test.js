// Multiplayer networking (M2 host/guest sync, M4 shared rules, M5 robustness) over the in-memory fake hub: several clients in one process on a
// virtual clock, with latency, jitter, drops and reordering. The host runs the real simulation; guests predict, interpolate and apply frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeHub, encodeMessage, decodeMessage, createBroadcastTransport } from '../js/net/transport.js';
import { createHost } from '../js/net/host.js';
import { createGuest } from '../js/net/guest.js';
import { VERSIONS, MAX_AIM, cleanInput, decodeChunk, encodeChunk, decodeCells, packBody, unpackBody } from '../js/net/protocol.js';
import { runAction, HOST_ONLY } from '../js/net/actions.js';
import { createMine, nearShop, teleportToShop } from '../js/mine/model/mine.js';
import { playerIndex } from '../js/mine/model/players.js';
import { newGame } from '../js/shared/state.js';
import { playerCtx, HOST_ID, addPartyMember, actorOf } from '../js/shared/party.js';
import { cashLog, enableCashLog, CASH_LOG_MAX } from '../js/shared/cashLog.js';
import { mulberry32 } from '../js/shared/rng.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import * as E from '../js/shop/model/economy.js';
import { donate, GRANTS, GRANT_EVERY, specimensFor } from '../js/shop/model/museum.js';

const STEP = 1 / 60, MS = 1000 / 60;
const IN = (o = {}) => ({ moveX: 0, moveY: 0, jump: false, jumpKey: false, crouch: false, jumpHeld: false, use: false, aim: null, hotbar: null, ...o });
const flush = () => new Promise((r) => setImmediate(r));
async function freshMine(seed) { return createMine({ seed }); }

/** A host and n guests on one fake hub. run(n, hostIn(i, mine), guestIn(i, guestIndex, client)) steps everyone once per 60 Hz tick. */
async function session({ guests = 1, seed = 99, hub: hubOpts = {}, money = 0, names } = {}) {
  const hub = createFakeHub({ latency: 40, jitter: 10, seed: 5, ...hubOpts });
  const state = newGame(seed); state.money = money;
  const mine = await freshMine(seed);
  const s = { hub, state, mine, clients: [] };
  s.host = createHost({ transport: hub.connect('H'), getState: () => s.state, getMine: () => s.mine, now: () => hub.now, name: 'Ilari' });
  for (let g = 0; g < guests; g++) s.clients.push(createGuest({ transport: hub.connect('G' + g), name: (names && names[g]) || 'Vieras' + (g + 1), key: 'test-key-' + g, now: () => hub.now }));
  let tick = 0;
  s.run = async (n, hostIn = () => IN(), guestIn = () => IN()) => {
    for (let i = 0; i < n; i++, tick++) {
      s.host.step(hostIn(tick, s.mine), STEP);
      for (let g = 0; g < s.clients.length; g++) { const c = s.clients[g]; s.clients[g].step(c.status === 'ready' ? guestIn(tick, g, c) : null, STEP); }
      hub.advance(MS);
      if (s.clients.some((c) => c.status === 'joining' || c.status === 'connecting')) await flush();
    }
  };
  s.ready = async (max = 600) => { for (let i = 0; i < max && s.clients.some((c) => c.status !== 'ready'); i++) await s.run(1); };
  s.hostBody = (id) => s.mine.players[playerIndex(s.mine, id)];
  return s;
}
const sameTerrain = (a, b) => { for (const k of ['mat', 'den', 'build']) { if (a[k].length !== b[k].length) return k + ' length'; for (let i = 0; i < a[k].length; i++) if (a[k][i] !== b[k][i]) return k + ' @' + i; } return null; };
const aimAt = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });

// ---------------------------------------------------------------- transport
test('fake hub: delivers JSON only, to one peer or all, with latency, drops (seeded) and peer events; decode rejects junk', () => {
  const hub = createFakeHub({ latency: 30 });
  const a = hub.connect('a'), b = hub.connect('b'), c = hub.connect('c');
  const got = { b: [], c: [] }, peers = [];
  b.onMessage((f, m) => got.b.push([f, m])); c.onMessage((f, m) => got.c.push([f, m])); a.onPeer((p, w) => peers.push(p + ':' + w));
  a.send('*', { t: 'x', n: 1 }); a.send('b', { t: 'y', d: [1, 2] });
  hub.advance(29); assert.equal(got.b.length, 0, 'not before the latency');
  hub.advance(1); assert.deepEqual(got.b, [['a', { t: 'x', n: 1 }], ['a', { t: 'y', d: [1, 2] }]]); assert.deepEqual(got.c, [['a', { t: 'x', n: 1 }]]);
  assert.throws(() => a.send('b', { t: 'z', f: 1n }), 'a BigInt is not JSON');
  assert.throws(() => a.send('b', ['t']), 'arrays are not messages');
  c.close(); assert.deepEqual(peers, ['c:leave']);
  const hub2 = createFakeHub({ drop: 0.2, seed: 3 }), x = hub2.connect('x'), y = hub2.connect('y'); let n = 0; y.onMessage(() => n++);
  for (let i = 0; i < 5000; i++) x.send('y', { t: 'p' });
  hub2.advance(1); assert.ok(n > 3800 && n < 4200, 'about 20 % dropped: ' + n);
  for (const raw of ['', 'nope', '[]', '{"t":5}', '{"a":1}', 'null', '{"t":"' + 'x'.repeat(20) + '"}']) assert.equal(decodeMessage(raw), null, raw);
  assert.equal(decodeMessage('{"t":"ok"}', 5), null, 'size cap');
  assert.deepEqual(decodeMessage(encodeMessage({ t: 'ok', v: 1 })), { t: 'ok', v: 1 });
});

test('fake hub: jitter and reordering deliver out of order; BroadcastChannel transport works between two instances', async () => {
  const hub = createFakeHub({ latency: 10, jitter: 40, reorder: 0.3, seed: 9 });
  const a = hub.connect('a'), b = hub.connect('b'), seq = [];
  b.onMessage((f, m) => seq.push(m.n));
  for (let i = 0; i < 50; i++) { a.send('b', { t: 'n', n: i }); hub.advance(5); }
  hub.advance(500);
  assert.equal(seq.length, 50); assert.ok(seq.some((v, i) => i > 0 && v < seq[i - 1]), 'some arrive out of order');
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = 'kaivos-test-2', u = createBroadcastTransport(ch, 'u'), v = createBroadcastTransport(ch, 'v');
  const got = [], joined = [];
  v.onMessage((f, m) => got.push([f, m])); v.onPeer((id, w) => joined.push(id + ':' + w));
  u.send('v', { t: 'hey', n: 1 }); u.send('w', { t: 'not-for-v' }); u.send('*', { t: 'all' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(got, [['u', { t: 'hey', n: 1 }], ['u', { t: 'all' }]]); assert.ok(joined.includes('u:join'));
  u.close(); await new Promise((r) => setTimeout(r, 30)); assert.ok(joined.includes('u:leave'));
  v.close();
});

test('protocol: chunk / cell codecs round-trip and refuse malformed data; inputs and snapshots are sanitised', async () => {
  const m = await freshMine(3);
  for (const k of [0, 5, m.cx * m.cy - 1]) { const s = encodeChunk(m, k), buf = decodeChunk(s); assert.equal(buf.length, 3072); assert.equal(encodeChunk(m, k), s); }
  for (const bad of ['', 'r:', 'r:AAAA', 'x:AAAA', 'r:@@@@', 'r:' + 'A'.repeat(9001), 42]) assert.equal(decodeChunk(bad), null, String(bad).slice(0, 10));
  assert.equal(decodeCells('AAAA'), null, 'not a multiple of 5 bytes'); assert.deepEqual(decodeCells(''), []);
  const ci = cleanInput({ moveX: 9, moveY: 'up', use: 1, jump: true, aim: { x: 'a', y: 2 }, hotbar: 99, evil: true, __proto__: { use: true } });
  assert.deepEqual([ci.moveX, ci.moveY, ci.use, ci.jump, ci.aim, ci.hotbar, ci.evil], [1, 0, false, true, null, null, undefined]);
  const b = { id: 'g1', x: 10.12345, y: 20, vx: 1, vy: -2, facing: -1, onGround: true, climbing: false, swing: 0.2, aimAng: 0.5, stun: 0, hook: { ax: 5, ay: 6, len: 7 }, heat: 0.4, air: 0.9 };
  const u = unpackBody(packBody(b, 'drill', true), 100, 100);
  assert.deepEqual([u.id, u.x, u.facing, u.onGround, u.lastUse, u.item, u.hook.len, u.heat], ['g1', 10.123, -1, true, true, 'drill', 7, 0.4]);
  assert.equal(unpackBody(['g1', NaN, 1], 100, 100), null); assert.equal(unpackBody('x', 1, 1), null);
});

// ---------------------------------------------------------------- join and consistency
test('join mid-game: a guest joining after the host has dug reproduces the terrain, the shared state and the cash log exactly', async () => {
  const s = await session({ guests: 0, money: 500 });
  const dig = (i, m) => { const p = m.players[0]; return IN({ use: true, hotbar: 0, moveX: i % 240 < 120 ? 1 : -1, aim: aimAt(p, (i % 7) - 3, 3) }); };
  await s.run(900, dig);
  assert.ok(E.buyWood(s.state, 3).ok, 'the host buys something before anyone joins');
  s.clients.push(createGuest({ transport: s.hub.connect('late'), name: 'Myöhäinen', now: () => s.hub.now }));
  await s.ready();
  const c = s.clients[0];
  assert.equal(c.status, 'ready'); assert.equal(c.pid, 'g1');
  assert.equal(sameTerrain(s.mine, c.mine), null, 'terrain identical right after joining');
  assert.equal(c.state.money, s.state.money); assert.deepEqual(c.state.storage, s.state.storage); assert.deepEqual(c.state.market, s.state.market);
  assert.deepEqual(cashLog(c.state), cashLog(s.state)); assert.equal(cashLog(s.state).length, 1);
  assert.deepEqual(c.mine.trees.map((t) => !!t.cut), s.mine.trees.map((t) => !!t.cut));
  await s.run(600, dig);
  await s.run(300);
  assert.equal(sameTerrain(s.mine, c.mine), null, 'and still identical while the host keeps digging');
});

test('3 players, 10 000 ticks, 20 % of messages dropped, jitter and reordering: terrain, money, backpacks and positions converge exactly', async () => {
  const s = await session({ guests: 2, money: 2000, hub: { drop: 0.2, latency: 45, jitter: 30, reorder: 0.05, seed: 21 } });
  await s.ready();
  const rnd = [0, 1, 2].map((i) => mulberry32(100 + i)), plan = [{}, {}, {}];
  const script = (who, t, p) => {   // random walks: move / dig in a direction / jump / ladder, a new choice every 30-90 ticks
    const P = plan[who], r = rnd[who];
    if (!P.until || t >= P.until) {
      P.until = t + 30 + Math.floor(r() * 60);
      P.mx = [-1, 0, 1][Math.floor(r() * 3)]; P.use = r() < 0.7; P.dx = Math.round(r() * 8 - 4); P.dy = Math.round(r() * 6 - 1); P.jump = r() < 0.2; P.slot = r() < 0.1 ? 3 : r() < 0.3 ? 1 : 0;
    }
    return IN({ moveX: P.mx, use: P.use, hotbar: P.slot, aim: P.use ? aimAt(p, P.dx, P.dy) : null, jump: P.jump && t % 40 === 0, jumpHeld: P.jump });
  };
  let acts = 0;
  await s.run(10000, (t, m) => script(0, t, m.players[0]), (t, g, c) => {
    if (t % 2000 === 1000 + g * 7) { acts++; c.act('buyWood', { n: 2 }); }   // at the shop or not: refused 'notThere' away from it
    if (t % 2500 === 0 && g === 0) c.act('sellAll', {});
    return script(g + 1, t, c.mine.player);
  });
  await s.run(400);      // everyone idle, drops still on: the absolute re-sends and version checks heal every gap
  for (const c of s.clients) {
    assert.equal(c.status, 'ready');
    assert.equal(sameTerrain(s.mine, c.mine), null, c.pid + ' terrain');
    assert.equal(c.state.money, s.state.money, c.pid + ' money'); assert.deepEqual(c.state.storage, s.state.storage);
    assert.deepEqual(c.state.backpack, playerCtx(s.state, c.pid).backpack, c.pid + ' own backpack');
    assert.deepEqual(cashLog(c.state), cashLog(s.state));
    for (const b of s.mine.players) {
      const q = c.mine.players[playerIndex(c.mine, b.id)];
      assert.ok(q, c.pid + ' sees ' + b.id);
      assert.ok(Math.abs(q.x - b.x) < 0.01 && Math.abs(q.y - b.y) < 0.01, c.pid + ' position of ' + b.id + ': ' + [q.x, q.y, b.x, b.y]);
    }
    assert.deepEqual(c.staleChunks(), []);
  }
  const dug = s.mine.mat.reduce((n, v, i) => n + (v === 0 && i > 50 * s.mine.w ? 1 : 0), 0);
  assert.ok(dug > 500, 'the run really dug: ' + dug);
  assert.ok(s.hub.stats.dropped > 1000, 'and really dropped messages: ' + s.hub.stats.dropped);
});

test('prediction: the guest moves at once and converges on the host\'s body without snaps; others are drawn about 100 ms behind', async () => {
  const s = await session({ guests: 1, hub: { latency: 60, jitter: 15 } });
  await s.ready();
  const c = s.clients[0], me = () => c.mine.player;
  const x0 = me().x;
  await s.run(1, () => IN(), () => IN({ moveX: 1 }));
  assert.ok(me().x > x0, 'moved on the first tick, before any round trip');
  await s.run(120, () => IN({ moveX: -1 }), (t) => IN({ moveX: 1, jump: t % 50 === 0, jumpHeld: true }));
  const hb = s.hostBody(c.pid);
  assert.ok(Math.abs(me().x - hb.x) < 6, 'ahead of the host copy by about one round trip of movement');
  await s.run(60);
  assert.equal(c.stats.snaps, 0); assert.ok(c.stats.maxErr < 1.5, 'error stays small: ' + c.stats.maxErr);
  assert.ok(Math.abs(me().x - hb.x) < 1e-3 && Math.abs(me().y - hb.y) < 1e-3, 'converged');
  const other = c.mine.players.find((p) => p.id === HOST_ID), host = s.mine.players[0];
  assert.ok(Math.abs(other.x - host.x) < 1e-3, 'the host is drawn where it stopped');
  assert.equal(other.look.player.hotbar[0], 'pickaxe', 'with its tool');
});

// ---------------------------------------------------------------- authority: illegal guest actions
test('illegal guest actions are refused: dig out of reach, buy without money, host-only actions, not at the shop, junk', async () => {
  const s = await session({ guests: 1, money: 0 });
  await s.ready();
  const c = s.clients[0], gb = () => s.hostBody(c.pid);
  // out of reach: aim far away into the ground. The model only ever digs within the tool's reach of the body; past MAX_AIM the host pulls the aim in.
  const before = s.mine.mat.slice(), b0 = { x: gb().x, y: gb().y };
  await s.run(240, () => IN(), () => IN({ use: true, hotbar: 0, aim: { x: b0.x + 200, y: b0.y + 150 } }));
  assert.ok(s.host.stats.rejected.reach > 0, 'aim past ' + MAX_AIM + ' cells counted as a reach violation');
  const ox = b0.x, oy = b0.y - 5, L = Math.hypot(200, 150), ux = 200 / L, uy = 150 / L;   // along the aim line, past every tool's reach: untouched
  for (let d = 24; d <= MAX_AIM + 10; d += 0.5) for (let side = -3; side <= 3; side++) {
    const x = Math.floor(ox + ux * d - uy * side), y = Math.floor(oy + uy * d + ux * side), i = y * s.mine.w + x;
    if (x >= 0 && y >= 0 && x < s.mine.w && y < s.mine.h) assert.equal(s.mine.mat[i], before[i], 'cell ' + [x, y] + ' out of reach is untouched');
  }
  teleportToShop(s.mine, gb());
  await s.run(30);
  assert.ok(nearShop(s.mine, gb()));
  const cash = s.state.money;
  assert.deepEqual(await actRun(s, c, 'buyTool', { id: 'drill' }), { ok: false, reason: 'money' });
  assert.deepEqual(await actRun(s, c, 'buyBeacon', {}), { ok: false, reason: 'money' });
  for (const a of ['newMine', 'buySteps', 'enterLevel', 'mapMove', 'buildBridge', 'museumGrant']) assert.deepEqual(await actRun(s, c, a, {}), { ok: false, reason: 'hostOnly' }, a);
  assert.deepEqual(await actRun(s, c, 'hack', {}), { ok: false, reason: 'unknown' });
  assert.deepEqual(await actRun(s, c, 'sell', { mat: 'gold' }), { ok: false, reason: 'param' });
  assert.deepEqual(await actRun(s, c, 'buyWood', { n: -5 }), { ok: false, reason: 'param' });
  assert.equal(s.state.money, cash); assert.deepEqual(cashLog(s.state), []);
  gb().x += 40; await s.run(10);
  assert.deepEqual(await actRun(s, c, 'sellAll', {}), { ok: false, reason: 'notThere' }, 'the shop serves only the player at it');
  assert.ok(HOST_ONLY.every((a) => runAction(s.state, s.mine, HOST_ID, a, {}).reason !== 'hostOnly'), 'the host itself is never refused as host-only');
});
async function actRun(s, c, a, p) { const pr = c.act(a, p); let r = null; pr.then((v) => { r = v; }); for (let i = 0; i < 120 && !r; i++) { await s.run(1); await flush(); } return r; }

test('junk and forged messages: the host ignores garbage and non-members; a guest ignores frames from anyone but its host', async () => {
  const s = await session({ guests: 1 });
  await s.ready();
  const c = s.clients[0], evil = s.hub.connect('evil');
  for (const raw of ['{', '[1,2]', '{"t":"in","ep":1,"s":1,"l":"x"}', JSON.stringify({ t: 'in', ep: 1, s: 1, l: new Array(5000).fill({ moveX: 1 }) }), JSON.stringify({ t: 'f', ep: 1 }), JSON.stringify({ t: 'act', id: 1, a: 'buyBeacon' })]) evil.sendRaw('H', raw);
  evil.send('G0', { t: 'f', ep: c.ep, seq: 1e9, tick: 1, p: [], c: [[0, 0, 1e9, 'AAAAAAA=']] });
  evil.send('G0', { t: 'bye' });
  const t0 = s.mine.mat.slice();
  await s.run(30);
  assert.equal(c.status, 'ready', 'a forged bye from another peer does not end the session');
  assert.equal(s.host.guests.length, 1, 'the evil peer never joined');
  assert.equal(sameTerrain(s.mine, c.mine), null); assert.deepEqual(s.mine.mat, t0);
  // a guest sending broken inputs and actions: dropped, the session goes on
  const g = s.hub.connect('G9'), late = createGuest({ transport: g, name: 'X', now: () => s.hub.now }); s.clients.push(late);
  await s.ready();
  g.send('H', { t: 'in', ep: late.ep, s: 'one', l: [{ moveX: 'fast' }] }); g.send('H', { t: 'act', id: -1, a: { evil: 1 } }); g.send('H', { t: 'in', ep: late.ep, s: 1, l: [{ moveX: 1e9, aim: { x: Infinity, y: 0 } }] });
  await s.run(30);
  assert.equal(late.status, 'ready'); assert.ok(Number.isFinite(s.hostBody(late.pid).x));
});

test('rate limits: a flooding guest is throttled, then kicked; versions are checked in hello; at most 4 players', async () => {
  const s = await session({ guests: 1 });
  await s.ready();
  const c = s.clients[0], tr = s.hub.connect('flood');
  const f = createGuest({ transport: tr, name: 'Tulva', now: () => s.hub.now }); s.clients.push(f);
  await s.ready();
  for (let i = 0; i < 400; i++) tr.send('H', { t: 'act', id: 1000 + i, a: 'sellAll', p: {} });
  await s.run(5);
  assert.ok(s.host.stats.rejected.rate > 200, 'over the burst: dropped ' + JSON.stringify(s.host.stats));
  for (let k = 0; k < 10; k++) { for (let i = 0; i < 300; i++) tr.send('H', { t: 'in', ep: f.ep, s: 1, l: [] }); await s.run(1); }
  assert.equal(f.status, 'left'); assert.equal(f.reason, 'kick'); assert.equal(s.host.guests.length, 1, 'the flooder is gone, the other guest stays');
  assert.equal(c.status, 'ready');
  // a stale tab: refused with the field that differs
  const old = createGuest({ transport: s.hub.connect('old'), name: 'Vanha', now: () => s.hub.now, versions: { ...VERSIONS, app: '0.40' } });
  s.clients.push(old);
  for (let i = 0; i < 120 && old.status === 'connecting'; i++) await s.run(1);
  assert.equal(old.status, 'refused'); assert.equal(old.reason, 'version');
  s.clients.pop();
  // max 4: host + 3 guests
  const more = ['a', 'b', 'c'].map((n) => createGuest({ transport: s.hub.connect('m' + n), name: 'M' + n, now: () => s.hub.now }));
  s.clients.push(...more);
  for (let i = 0; i < 300 && more.some((m) => m.status === 'connecting' || m.status === 'joining'); i++) await s.run(1);
  assert.deepEqual(more.map((m) => m.status).sort(), ['ready', 'ready', 'refused']);
  assert.equal(more.find((m) => m.status === 'refused').reason, 'full');
  assert.equal(s.mine.players.length, 4);
});

// ---------------------------------------------------------------- shared rules (M4)
test('cash log: who bought what, how much and when; the guest sees it; kept to the last 100; never in the save', async () => {
  const s = await session({ guests: 1, money: 100000 });
  await s.ready();
  const c = s.clients[0];
  teleportToShop(s.mine, s.hostBody(c.pid)); await s.run(20);
  assert.deepEqual((await actRun(s, c, 'buyWood', { n: 5 })).ok, true);
  assert.equal(E.buyBeacon(s.state).ok, true, 'the host buys from its own shop UI (the real state)');
  assert.equal((await actRun(s, c, 'buyTool', { id: 'drill' })).ok, true);
  await s.run(60);
  const log = cashLog(s.state);
  assert.deepEqual(log.map((e) => [e.by, e.what, e.amount]), [[c.pid, 'item:wood', 5 * E.WOOD_PRICE], [HOST_ID, 'beacon', E.BEACON_PRICE], [c.pid, 'tool:drill', E.TOOL_PRICES.drill]]);
  assert.ok(log.every((e) => Number.isInteger(e.t)));
  assert.deepEqual(cashLog(c.state), log, 'the guest\'s copy');
  assert.ok(playerCtx(s.state, c.pid).player.owned.includes('drill') && !s.state.player.owned.includes('drill'), 'the tool is the buyer\'s own');
  for (let i = 0; i < 150; i++) E.buyRope(playerCtx(s.state, c.pid).state, 1);
  assert.equal(cashLog(s.state).length, CASH_LOG_MAX);
  assert.ok(!JSON.stringify(s.state).includes('item:rope'), 'the log is not in the save');
  assert.ok(!Object.keys({ ...s.state }).some((k) => /cash/i.test(k)));
  const sp = newGame(1); sp.money = 100; E.buyWood(sp, 1); assert.equal(cashLog(sp), null, 'single player keeps no log'); assert.equal(sp.money, 98);
});

test('shared rules: one beacon set per team, a museum grant once per world, team sell pressure, the shop serves the player at it', async () => {
  const st = newGame(4); st.money = 10000; enableCashLog(st);
  const g = addPartyMember(st, 'g1').state;
  assert.equal(actorOf(g), 'g1'); assert.equal(actorOf(st), HOST_ID);
  assert.equal(E.buyBeacon(g).ok, true, 'a guest buys the team\'s beacon');
  assert.deepEqual(E.buyBeacon(st), { ok: false, reason: 'max' }, 'the host cannot buy a second one for the same team');
  // museum: donations by two players; each grant paid once
  const ids = specimensFor(st).slice(0, GRANT_EVERY * 2);
  ids.forEach((m, i) => { (i % 2 ? g : st).storage.items[m] = 2; });
  const m0 = st.money;
  ids.forEach((m, i) => { assert.equal(donate(i % 2 ? g : st, m).ok, true); });
  ids.forEach((m) => assert.equal(donate(g, m).ok, false, 'a mineral is donated once per world'));
  assert.equal(st.money - m0, GRANTS[0] + GRANTS[1], 'grants for 5 and 10 donations, once');
  // sell pressure: host 10 + guest 10 iron moves the market like one player selling 20
  const iron = MAT_INDEX.iron, a = newGame(9), b = newGame(9);
  const ga = addPartyMember(a, 'g1').state;
  a.backpack.items[iron] = 10; ga.backpack.items[iron] = 10; b.backpack.items[iron] = 20;
  const r1 = E.sell(a, 'backpack', iron, 10), r2 = E.sell(ga, 'backpack', iron, 10), r3 = E.sell(b, 'backpack', iron, 20);
  assert.ok(Math.abs(r1.gained + r2.gained - r3.gained) < 0.02, 'same money');
  assert.deepEqual(a.market.supply, b.market.supply, 'same supply pressure');
  assert.equal(a.backpack.items[iron] || 0, 0); assert.equal(ga.backpack.items[iron] || 0, 0);
  // the shop serves the player standing at it: a guest's sale empties the guest's backpack only
  const s = await session({ guests: 1 });
  await s.ready();
  const c = s.clients[0], gctx = playerCtx(s.state, c.pid);
  gctx.backpack.items[iron] = 5; s.state.backpack.items[iron] = 7;
  teleportToShop(s.mine, s.hostBody(c.pid)); await s.run(20);
  const r = await actRun(s, c, 'sellAll', {});
  assert.ok(r.ok && r.gained > 0);
  assert.equal(gctx.backpack.items[iron] || 0, 0); assert.equal(s.state.backpack.items[iron], 7);
  await s.run(60);
  assert.equal(c.state.money, s.state.money); assert.equal(c.state.backpack.items[iron] || 0, 0);
});

// ---------------------------------------------------------------- session life
test('host leaves: guests are told; a silent host times out; a guest leaving frees its body and a rejoin with its key gets its slice back', async () => {
  const s = await session({ guests: 2, names: ['Aino', 'Eero'] });
  await s.ready();
  const [a, b] = s.clients;
  playerCtx(s.state, a.pid).backpack.items[MAT_INDEX.coal] = 3;
  a.leave(); s.clients.shift();
  await s.run(30);
  assert.equal(s.host.guests.length, 1); assert.equal(s.mine.players.length, 2);
  const back = createGuest({ transport: s.hub.connect('A2'), name: 'Aino 2', key: 'test-key-0', now: () => s.hub.now }); s.clients.push(back);
  await s.ready();
  assert.equal(back.state.backpack.items[MAT_INDEX.coal], 3, 'the same key gets its backpack back (the name is display only)');
  // silence: every message from the host dropped
  s.hub.setLink('H', 'G1', { drop: 1 });
  await s.run(60 * 11);
  assert.equal(b.status, 'left'); assert.equal(b.reason, 'timeout');
  s.host.close();
  await s.run(5);
  assert.equal(back.status, 'left'); assert.equal(back.reason, 'hostLeft');
  assert.equal(s.mine.players.length, 1, 'the guests\' bodies are gone from the host\'s mine');
});

test('a new mine on the host (Uusi kaivos, a level): every guest rebuilds it and stays in sync', async () => {
  const s = await session({ guests: 1 });
  await s.ready();
  const c = s.clients[0];
  await s.run(200, (t, m) => IN({ use: true, hotbar: 0, aim: aimAt(m.players[0], 1, 3) }));
  const ep0 = c.ep;
  s.mine = await freshMine(1234);
  for (let i = 0; i < 300 && c.ep === ep0; i++) { await s.run(1); await flush(); }
  assert.ok(c.ep > ep0, 'the guest re-joined the new world');
  assert.equal(s.mine.players.length, 2, 'the guest\'s body was re-added');
  await s.run(200, (t, m) => IN({ use: true, hotbar: 0, aim: aimAt(m.players[0], -1, 3) }));
  await s.run(60);
  assert.equal(sameTerrain(s.mine, c.mine), null);
  assert.equal(c.mine.seed, 1234);
});

test('host kick: the guest is told and cannot come back this session', async () => {
  const s = await session({ guests: 1 });
  await s.ready();
  const c = s.clients[0];
  assert.equal(s.host.kick(c.pid), true);
  await s.run(10);
  assert.equal(c.status, 'left'); assert.equal(c.reason, 'kick'); assert.equal(s.mine.players.length, 1);
});
