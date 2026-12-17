// Multiplayer over the internet (network step): the password lock (js/net/crypto.js, PBKDF2 + HMAC handshake), game codes (js/net/gameCode.js),
// chunking / reassembly and the WebRTC transport (js/net/rtcTransport.js) against an in-process fake of the PeerJS API, the mux transport, the
// handshake in host.js / guest.js over the fake hub, and the world's lobby settings in the mp save.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync, createHmac } from 'node:crypto';
import * as C from '../js/net/crypto.js';
import { CODE_ALPHABET, newGameCode, normalizeCode, peerIdOf, codeOfPeerId, guestPeerId, joinLink, isGameCode } from '../js/net/gameCode.js';
import { frameMessage, createReassembler, createRtcTransport, CHUNK_ASCII, reasonOf } from '../js/net/rtcTransport.js';
import { createFakeHub, createMuxTransport, decodeMessage } from '../js/net/transport.js';
import { createHost } from '../js/net/host.js';
import { createGuest } from '../js/net/guest.js';
import { AUTH_PER_MIN, GUEST_MAX_BYTES } from '../js/net/protocol.js';
import { createMine, getDelta } from '../js/mine/model/mine.js';
import { newGame } from '../js/shared/state.js';
import { createSaver } from '../js/shared/save.js';
import { createSlots, slotKey } from '../js/shared/slots.js';
import { createMemoryBackend } from '../js/shared/storage.js';
import { MP_KIND, cleanLobby, mpBlobFrom } from '../js/shared/mpWorld.js';
import { mulberry32 } from '../js/shared/rng.js';
import { touch } from '../js/mine/model/sand.js';
import { createFakePeerNet } from './fixtures/fakePeerJs.js';

const STEP = 1 / 60, MS = 1000 / 60;
const flush = () => new Promise((r) => setImmediate(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unhex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
const enc = new TextEncoder();
async function until(fn, ms = 3000, what = 'condition') { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await sleep(2); } }

// one real 310 000-round key per (password, salt): the handshake tests reuse it
const memo = new Map();
const memoDerive = async (pw, salt, it) => { const k = pw + '|' + salt + '|' + it; if (!memo.has(k)) memo.set(k, await C.deriveKey(pw, salt, it)); return memo.get(k); };

// ---------------------------------------------------------------- crypto
test('crypto: PBKDF2-HMAC-SHA-256 and HMAC-SHA-256 match the RFC vectors and node:crypto; 310 000 rounds; NFC; base64url', async () => {
  // RFC 7914 section 11 (PBKDF2-HMAC-SHA-256)
  assert.equal(C.hex(await C.pbkdf2(enc.encode('passwd'), enc.encode('salt'), 1, 64)),
    '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783');
  assert.equal(C.hex(await C.pbkdf2(enc.encode('Password'), enc.encode('NaCl'), 80000, 64)),
    '4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d');
  // RFC 4231 test cases 1 and 2
  assert.equal(C.hex(await C.hmacSha256(new Uint8Array(20).fill(0x0b), enc.encode('Hi There'))), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  assert.equal(C.hex(await C.hmacSha256(enc.encode('Jefe'), enc.encode('what do ya want for nothing?'))), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  // the game's derivation = node's own PBKDF2 at 310 000 rounds over the NFC password
  const salt = C.newSalt(), pw = 'Kaivos-Åke 42';
  const t0 = Date.now(), k = await C.deriveKey(pw, salt);
  const ms = Date.now() - t0;
  assert.equal(C.PBKDF2_ITER, 310000);
  assert.equal(k, C.b64u(pbkdf2Sync(Buffer.from(pw.normalize('NFC')), Buffer.from(C.b64uDec(salt)), 310000, 32, 'sha256')));
  assert.equal(await C.deriveKey('Kaivos-A\u030ake 42', salt), k, 'a decomposed Å gives the same key (NFC)');
  assert.notEqual(await C.deriveKey('kaivos-Åke 42', salt), k);
  console.log('    PBKDF2 310 000 rounds in node: ' + ms + ' ms');
  // base64url round trip
  for (const n of [0, 1, 2, 3, 16, 31, 32, 33]) { const b = C.randomBytes(n); assert.deepEqual(C.b64uDec(C.b64u(b)), b); }
  assert.equal(C.b64uDec('a+b/'), null); assert.equal(C.b64uDec('abcde'), null); assert.equal(C.b64uDec(7), null);
  assert.equal(C.newSalt().length, 22); assert.equal(C.newNonce().length, 22);
});

test('crypto: a lock keeps no password; proofs pass only with the right password, nonce and guest key; malformed input is false', async () => {
  const lock = await C.makeLock('sala-kana');
  assert.deepEqual(Object.keys(lock).sort(), ['it', 'key', 'salt']);
  assert.ok(!JSON.stringify(lock).includes('sala-kana'), 'no plain text');
  assert.equal(await C.makeLock(''), null, 'empty password = no lock');
  assert.deepEqual(C.cleanLock(lock), lock);
  assert.deepEqual(C.cleanLock(lock, false), { salt: lock.salt, it: lock.it });
  for (const bad of [null, {}, { ...lock, it: 1000 }, { ...lock, it: 1e9 }, { ...lock, salt: 'x' }, { ...lock, key: lock.key.slice(1) }, { ...lock, key: 5 }]) assert.equal(C.cleanLock(bad), null);
  const nonce = C.newNonce(), gk = 'aino-key-0001';
  const right = await C.makeProof(await memoDerive('sala-kana', lock.salt, lock.it), nonce, gk);
  assert.equal(right, C.b64u(createHmac('sha256', Buffer.from(C.b64uDec(lock.key))).update(nonce + gk).digest()), 'HMAC(K, nonce ‖ guestKey)');
  assert.equal(await C.verifyProof(lock.key, nonce, gk, right), true);
  const wrong = await C.makeProof(await memoDerive('sala-kala', lock.salt, lock.it), nonce, gk);
  assert.equal(await C.verifyProof(lock.key, nonce, gk, wrong), false, 'wrong password');
  assert.equal(await C.verifyProof(lock.key, C.newNonce(), gk, right), false, 'another nonce (a replay)');
  assert.equal(await C.verifyProof(lock.key, nonce, 'eero-key-0002', right), false, 'another guest key');
  for (const p of [null, '', 'x', right + 'A', 12]) assert.equal(await C.verifyProof(lock.key, nonce, gk, p), false);
  assert.equal(await C.verifyProof('junk', nonce, gk, right), false);
  assert.equal(C.sameString('abc', 'abc'), true); assert.equal(C.sameString('abc', 'abd'), false); assert.equal(C.sameString('abc', 'ab'), false);
});

// ---------------------------------------------------------------- codes
test('game codes: 6 characters of an alphabet without look-alikes; typed codes normalised; code <-> peer id; guest ids never look like codes; link', () => {
  assert.equal(CODE_ALPHABET.length, 31);
  for (const ch of 'ILO01') assert.ok(!CODE_ALPHABET.includes(ch), ch + ' is not used');
  const rnd = mulberry32(9), seen = new Map();
  for (let i = 0; i < 2000; i++) { const c = newGameCode(rnd); assert.ok(isGameCode(c), c); for (const ch of c) seen.set(ch, (seen.get(ch) || 0) + 1); }
  assert.equal(seen.size, 31, 'every character is used');
  assert.ok(Math.max(...seen.values()) / Math.min(...seen.values()) < 1.6, 'roughly uniform');
  assert.ok(isGameCode(newGameCode()));
  assert.equal(normalizeCode(' abc-234 '), 'ABC234');
  assert.equal(normalizeCode('abc 2 3 4'), 'ABC234');
  for (const bad of ['ABC23', 'ABC2345', 'ABCI23', 'ABC0O1', '', null, 42, 'ÄBC234']) assert.equal(normalizeCode(bad), null, String(bad));
  assert.equal(peerIdOf('ABC234'), 'kaivos-ABC234');
  assert.equal(codeOfPeerId('kaivos-ABC234'), 'ABC234');
  assert.equal(peerIdOf('abc234'), null);
  assert.equal(codeOfPeerId('kaivos-g-abcdefgh'), null); assert.equal(codeOfPeerId('other-ABC234'), null);
  const g = guestPeerId(mulberry32(3));
  assert.match(g, /^kaivos-g-[a-z2-9]{16}$/); assert.equal(codeOfPeerId(g), null);
  assert.equal(joinLink('https://ilaris7777.github.io/kaivos/?x=1#y', 'ABC234'), 'https://ilaris7777.github.io/kaivos/?mp=join&code=ABC234');
});

// ---------------------------------------------------------------- chunking
test('chunking: small messages go whole, long ones in chunks under 16 KB (also non-ASCII), reassembled in any order; junk and floods are bounded', () => {
  let id = 0; const next = () => ++id;
  assert.deepEqual(frameMessage('{"t":"x"}', next), ['m{"t":"x"}']);
  const big = JSON.stringify({ t: 'welcome', d: 'x'.repeat(1_000_000) });
  const fr = frameMessage(big, next);
  assert.equal(fr.length, Math.ceil(big.length / CHUNK_ASCII));
  assert.ok(fr.every((f) => Buffer.byteLength(f, 'utf8') <= 16384), 'every chunk fits 16 KB');
  const re = createReassembler();
  const shuffled = fr.slice().reverse();
  let out = null; for (const f of shuffled) { const r = re.push(f); if (r) out = r; }
  assert.equal(out, big); assert.equal(re.pending, 0);
  const fin = JSON.stringify({ t: 'kv', d: 'äöå€😀'.repeat(20000) });
  const fr2 = frameMessage(fin, next);
  assert.ok(fr2.length > 1 && fr2.every((f) => Buffer.byteLength(f, 'utf8') <= 16384), 'non-ASCII chunks fit 16 KB too');
  let out2 = null; for (const f of fr2) { const r = re.push(f); if (r) out2 = r; }
  assert.equal(out2, fin);
  // a duplicate chunk is ignored; a message over the cap is dropped; bad headers; at most maxPending partials; old partials expire
  let t = 0; const small = createReassembler({ maxChars: 40000, maxPending: 2, ttlMs: 1000, now: () => t });
  const a = frameMessage(JSON.stringify({ t: 'a', d: 'a'.repeat(30000) }), next);
  assert.equal(small.push(a[0]), null); assert.equal(small.push(a[0]), null);
  assert.ok(small.push(a[1]));
  const huge = frameMessage(JSON.stringify({ t: 'h', d: 'h'.repeat(100000) }), next);
  assert.ok(huge.map((f) => small.push(f)).every((r) => r === null), 'over the cap: never delivered');
  for (const junk of ['c1.0.1|x', 'cx.0.2|x', 'c1.5.2|x', 'c1.0.99999|x', 'c1.0|x', 'c' + '9'.repeat(50) + '|x', 'zzz', '', 'm' + 'x'.repeat(50000)]) assert.equal(small.push(junk), null, junk.slice(0, 20));
  const p1 = frameMessage(JSON.stringify({ t: 'p', d: 'p'.repeat(20000) }), next), p2 = frameMessage(JSON.stringify({ t: 'q', d: 'q'.repeat(20000) }), next), p3 = frameMessage(JSON.stringify({ t: 'r', d: 'r'.repeat(20000) }), next);
  small.push(p1[0]); small.push(p2[0]); small.push(p3[0]);
  assert.equal(small.pending, 2, 'the oldest partial went');
  assert.equal(small.push(p1[1]), null, 'a dropped partial never completes');
  t += 5000; assert.equal(small.push(p2[1]), null, 'expired'); assert.equal(small.pending, 0);
});

// ---------------------------------------------------------------- the WebRTC transport against a fake PeerJS
const FAST = { connectMs: 150, graceMs: 120, retryMs: 20, retries: 3, pingMs: 30, signalRetryMs: 30 };

test('rtc transport: host + 2 guests by code; messages both ways and to all; a 2 MB welcome arrives whole in chunks; sender = the connection; latency', async () => {
  const net = createFakePeerNet();
  const st = [];
  const host = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'ABC234', timing: FAST, maxIn: GUEST_MAX_BYTES, onStatus: (s) => st.push(s) });
  await host.ready;
  assert.equal(host.status, 'open'); assert.equal(host.id, 'kaivos-ABC234'); assert.deepEqual(st, ['open']);
  const g1 = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'ABC234', timing: FAST, peerId: 'kaivos-g-one' });
  const g2 = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'ABC234', timing: FAST, peerId: 'kaivos-g-two' });
  const joins = [], hostGot = [], g1Got = [], g2Got = [];
  host.onPeer((p, w) => joins.push(p + ':' + w));
  host.onMessage((from, m) => hostGot.push([from, m]));
  g1.onMessage((from, m) => g1Got.push([from, m])); g2.onMessage((from, m) => g2Got.push([from, m]));
  await g1.ready; await g2.ready;
  await until(() => joins.length === 2, 1000, 'joins');
  assert.deepEqual(joins.sort(), ['kaivos-g-one:join', 'kaivos-g-two:join']);
  g1.send('*', { t: 'hello', name: 'Aino' }); g2.send(g2.hostPeer, { t: 'hello', name: 'Eero' });
  await until(() => hostGot.length === 2);
  assert.deepEqual(hostGot.map(([f, m]) => f + ':' + m.name).sort(), ['kaivos-g-one:Aino', 'kaivos-g-two:Eero'], 'the sender is the connection\'s peer');
  const welcome = { t: 'welcome', delta: 'r:' + 'A'.repeat(2_000_000), name: 'Ääkkönen ✓' };
  const before = net.frames;
  assert.equal(host.send('kaivos-g-one', welcome), true);
  host.send('*', { t: 'f', seq: 1 });
  await until(() => g1Got.length === 2 && g2Got.length === 1);
  assert.deepEqual(g1Got[0][1], welcome); assert.equal(g1Got[0][0], 'kaivos-ABC234');
  assert.deepEqual(g1Got[1][1], { t: 'f', seq: 1 }, 'order kept: the frame after the welcome');
  assert.deepEqual(g2Got[0][1], { t: 'f', seq: 1 });
  assert.ok(net.frames - before > 100, 'the welcome went as chunks'); assert.ok(net.maxFrame <= 16384, 'no frame over 16 KB (' + net.maxFrame + ')');
  assert.equal(host.send('kaivos-g-nobody', { t: 'x' }), false);
  // a guest message over the host's cap never arrives
  g1.send('*', { t: 'in', d: 'x'.repeat(GUEST_MAX_BYTES + 10) });
  await sleep(40);
  assert.equal(hostGot.length, 2);
  await until(() => host.rtt('kaivos-g-one') != null && g1.rtt() != null, 1000, 'rtt');
  assert.ok(host.rtt('kaivos-g-one') >= 0 && g1.rtt() >= 0);
  // a guest leaves: the host sees it after the grace time
  g2.close();
  await until(() => joins.includes('kaivos-g-two:leave'), 1000, 'leave');
  assert.deepEqual(host.peers(), ['kaivos-g-one']);
  // the host leaves: the guest is told
  const gLeft = []; g1.onPeer((p, w) => gLeft.push(p + ':' + w));
  host.close();
  await until(() => gLeft.includes('kaivos-ABC234:leave'), 2000, 'host gone');
  assert.equal(g1.status, 'error'); assert.equal(g1.reason, 'lost');
});

test('rtc transport: clear reasons: code not found, signalling unreachable, code taken, ICE blocked (strict NAT), bad code, no PeerJS', async () => {
  const net = createFakePeerNet();
  const nf = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'ZZZ999', timing: FAST });
  await assert.rejects(nf.ready, (e) => e.reason === 'notFound'); assert.equal(nf.status, 'error');
  net.signalDown = true;
  const down = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'ABC234', timing: FAST });
  await assert.rejects(down.ready, (e) => e.reason === 'signaling');
  net.signalDown = false;
  const h1 = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'ABC234', timing: FAST }); await h1.ready;
  const h2 = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'ABC234', timing: FAST });
  await assert.rejects(h2.ready, (e) => e.reason === 'codeTaken');
  net.blockIce('kaivos-g-nat', 'kaivos-ABC234');
  const nat = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'ABC234', timing: FAST, peerId: 'kaivos-g-nat' });
  await assert.rejects(nat.ready, (e) => e.reason === 'ice');
  assert.deepEqual(h1.peers(), [], 'the half-open connection never joined');
  await assert.rejects(createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'bad' }).ready, (e) => e.reason === 'invalid');
  await assert.rejects(createRtcTransport({ Peer: null, role: 'guest', code: 'ABC234' }).ready, (e) => e.reason === 'browser');
  assert.equal(reasonOf('socket-closed'), 'signaling'); assert.equal(reasonOf('webrtc'), 'ice');
  h1.close();
});

test('rtc transport: a dropped data channel reconnects quietly (no leave, messages go on); the host\'s signalling loss keeps the game; give up when the host is gone', async () => {
  const net = createFakePeerNet();
  const host = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'ABC234', timing: FAST }); await host.ready;
  const g = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'ABC234', timing: FAST, peerId: 'kaivos-g-one' }); await g.ready;
  const ev = [], got = [], gst = [];
  host.onPeer((p, w) => ev.push(w)); host.onMessage((f, m) => got.push(m.n));
  g.onPeer((p, w) => ev.push('g' + w));
  await until(() => host.peers().length === 1);
  net.cut('kaivos-g-one', 'kaivos-ABC234');
  await until(() => g.status === 'reconnecting', 500, 'reconnecting');
  await until(() => g.status === 'open', 1000, 'reopened');
  g.send('*', { t: 'in', n: 7 });
  await until(() => got.includes(7), 500, 'message after the reconnect');
  await sleep(FAST.graceMs + 50);
  assert.deepEqual(ev, [], 'nobody left or joined');
  // the host loses the signalling server: open games go on, it reconnects
  const hs = []; const host2 = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'DEF567', timing: FAST, onStatus: (s) => hs.push(s) }); await host2.ready;
  const g2 = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'DEF567', timing: FAST }); await g2.ready;
  const got2 = []; host2.onMessage((f, m) => got2.push(m.t));
  net.peers.get('kaivos-DEF567')._lose();
  await until(() => hs.includes('reconnecting') && host2.status === 'open', 1000, 'signalling back');
  g2.send('*', { t: 'still' }); await until(() => got2.includes('still'));
  // the host vanishes without a word: the guest's reconnect fails and it is told the host left
  const left = []; g.onPeer((p, w) => left.push(w));
  net.peers.get('kaivos-ABC234').destroy();
  await until(() => left.includes('leave'), 2000, 'gave up');
  assert.equal(g.reason, 'lost');
  host2.close(); g2.close(); host.close();
});

test('mux transport: two carriers as one, ids tagged per carrier, a removed carrier\'s peers leave', () => {
  const hubA = createFakeHub(), hubB = createFakeHub();
  const mux = createMuxTransport();
  mux.add('b', hubA.connect('H')); mux.add('r', hubB.connect('H'));
  const ga = hubA.connect('x'), gb = hubB.connect('x');
  const got = [], peers = [];
  mux.onMessage((f, m) => got.push(f + '=' + m.t)); mux.onPeer((p, w) => peers.push(p + ':' + w));
  ga.send('H', { t: 'a' }); gb.send('H', { t: 'b' }); hubA.advance(1); hubB.advance(1);
  assert.deepEqual(got, ['b:x=a', 'r:x=b'], 'the same raw id on two carriers stays two peers');
  const ra = [], rb = []; ga.onMessage((f, m) => ra.push(m.t)); gb.onMessage((f, m) => rb.push(m.t));
  mux.send('r:x', { t: 'one' }); mux.send('*', { t: 'all' }); hubA.advance(1); hubB.advance(1);
  assert.deepEqual(ra, ['all']); assert.deepEqual(rb, ['one', 'all']);
  assert.equal(mux.send('q:x', { t: 'no' }), false); assert.equal(mux.send('x', { t: 'no' }), false);
  const hubC = createFakeHub(); const late = createMuxTransport(); late.add('r', hubC.connect('H')); hubC.connect('y');
  const lp = []; late.onPeer((p, w) => lp.push(p + ':' + w));
  late.remove('r');
  assert.deepEqual(lp, ['r:y:leave']);
  assert.ok(peers.includes('b:x:join') || peers.length === 0);
});

// ---------------------------------------------------------------- handshake in host.js / guest.js
async function lockedSession({ password = 'sala-kana', lock, hubOpts = {} } = {}) {
  const hub = createFakeHub({ latency: 20, seed: 4, ...hubOpts });
  const state = newGame(31), mine = await createMine({ seed: 31 });
  const s = { hub, state, mine, clients: [] };
  s.lock = lock !== undefined ? lock : await C.makeLock(password);
  s.host = createHost({ transport: hub.connect('H'), getState: () => s.state, getMine: () => s.mine, now: () => hub.now, name: 'Ilari', lock: s.lock });
  s.add = (pw, peer, key, extra = {}) => { const c = createGuest({ transport: hub.connect(peer), name: 'G' + peer, key: key || 'key-of-' + peer + '-000', now: () => hub.now, password: pw, deriveKey: memoDerive, ...extra }); s.clients.push(c); return c; };
  s.run = async (n) => {
    for (let i = 0; i < n; i++) {
      s.host.step(null, STEP);
      for (const c of s.clients) c.step(null, STEP);
      hub.advance(MS);
      await flush(); await flush();
    }
  };
  s.settle = async (fn, ms = 8000) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < ms) { await s.run(1); await sleep(1); } };   // the WebCrypto work runs off-thread: wait in real time
  return s;
}

test('handshake: the right password joins, a wrong one gets "Väärä salasana", none asks for it; no password set = no challenge at all', async () => {
  const s = await lockedSession();
  const saw = [];
  const ok = s.add('sala-kana', 'A', null, { onEvent: (t) => saw.push(t) });
  const bad = s.add('sala-kala', 'B');
  const none = s.add('', 'C');
  await s.settle(() => ok.status === 'ready' && bad.status === 'refused' && none.status === 'refused');
  assert.equal(ok.status, 'ready'); assert.ok(saw.includes('auth') && saw.includes('ready'));
  assert.equal(bad.status, 'refused'); assert.equal(bad.reason, 'password');
  assert.equal(none.status, 'refused'); assert.equal(none.reason, 'needPassword');
  assert.deepEqual(s.host.guests.map((g) => g.name), ['GA']);
  assert.equal(s.host.locked, true);
  // an open world: nobody is challenged
  const open = await lockedSession({ lock: null });
  const evs = []; const g = open.add('', 'D', null, { onEvent: (t) => evs.push(t) });
  await open.settle(() => g.status === 'ready');
  assert.equal(g.status, 'ready'); assert.equal(open.host.locked, false); assert.ok(!evs.includes('auth'), 'no challenge');
  // the host changes the password: in-game guests stay, a newcomer needs the new one
  const nl = await C.makeLock('uusi-sana');
  s.host.setLock(nl);
  const old = s.add('sala-kana', 'E'), nw = s.add('uusi-sana', 'F');
  await s.settle(() => old.status === 'refused' && nw.status === 'ready');
  assert.equal(old.reason, 'password'); assert.equal(nw.status, 'ready'); assert.equal(ok.status, 'ready');
  s.host.setLock(null);
  const free = s.add('', 'G');
  await s.settle(() => free.status === 'ready' || free.status === 'refused');
  assert.equal(free.status, 'ready', 'no password any more');
  const fifth = s.add('', 'I');
  await s.settle(() => fifth.status === 'refused');
  assert.equal(fifth.reason, 'full', '4 players with the host');
});

test('handshake: a replayed proof never passes (own or another peer\'s), at most 5 tries a minute per peer, a cheap or junk challenge is refused by the guest', async () => {
  const s = await lockedSession();
  const raw = s.hub.connect('R'), got = [];
  raw.onMessage((f, m) => got.push(m));
  const v = (await import('../js/net/protocol.js')).VERSIONS, key = 'replay-key-0001';
  const hello = (x = {}) => raw.send('H', { t: 'hello', v, name: 'R', key, ...x });
  const last = (t) => [...got].reverse().find((m) => m.t === t);
  hello(); await s.run(8);
  const ch1 = last('auth'); assert.ok(ch1 && ch1.n && ch1.salt === s.lock.salt && ch1.it === 310000);
  const K = await memoDerive('sala-kana', ch1.salt, ch1.it);
  const proof1 = await C.makeProof(K, ch1.n, key);
  // the proof captured by someone else is useless to another peer (its own nonce differs)
  const spy = s.hub.connect('S'), spyGot = []; spy.onMessage((f, m) => spyGot.push(m));
  spy.send('H', { t: 'hello', v, name: 'S', key, n: ch1.n, proof: proof1 }); await s.run(8); await flush();
  assert.ok(!spyGot.some((m) => m.t === 'welcome'), 'another peer cannot use it');
  assert.ok(spyGot.some((m) => m.t === 'auth'), 'it only gets its own challenge');
  hello({ n: ch1.n, proof: proof1 }); await s.settle(() => got.some((m) => m.t === 'welcome'));
  assert.ok(got.some((m) => m.t === 'welcome'), 'the real answer joins');
  // the same proof again after leaving: the nonce was used once
  raw.send('H', { t: 'bye' }); await s.run(8);
  got.length = 0;
  hello({ n: ch1.n, proof: proof1 }); await s.settle(() => got.some((m) => m.t === 'auth')); await s.run(10);
  assert.ok(!got.some((m) => m.t === 'welcome'), 'a replayed proof never joins');
  assert.ok(last('auth') && last('auth').n !== ch1.n, 'a fresh challenge instead');
  // rate limit: wrong answers, 5 a minute
  const brute = s.hub.connect('B'), bg = []; brute.onMessage((f, m) => bg.push(m));
  let refusals = 0;
  for (let i = 0; i < AUTH_PER_MIN + 2; i++) {
    bg.length = 0;
    brute.send('H', { t: 'hello', v, name: 'B', key: 'brute-key-0001' }); await s.run(8);
    const ch = [...bg].reverse().find((m) => m.t === 'auth');
    brute.send('H', { t: 'hello', v, name: 'B', key: 'brute-key-0001', n: ch.n, proof: await C.makeProof(await memoDerive('guess' + i, ch.salt, ch.it), ch.n, 'brute-key-0001') });
    await s.settle(() => bg.some((m) => m.t === 'refuse'));
    const r = bg.find((m) => m.t === 'refuse');
    if (i < AUTH_PER_MIN) { assert.equal(r && r.reason, 'password', 'try ' + i); refusals++; } else assert.equal(r && r.reason, 'tooMany', 'try ' + i);
  }
  assert.equal(refusals, AUTH_PER_MIN);
  // a "host" asking for a cheap hash (or junk) is not answered
  const hub = createFakeHub(); const fake = hub.connect('H');
  for (const [ch, why] of [[{ t: 'auth', n: C.newNonce(), salt: C.newSalt(), it: 1000 }, 'cheap'], [{ t: 'auth', n: 'x', salt: C.newSalt(), it: 310000 }, 'junk nonce']]) {
    const c = createGuest({ transport: hub.connect('V' + why), name: 'V', key: 'victim-key-001', now: () => hub.now, password: 'sala-kana', deriveKey: () => { throw new Error('must not derive'); } });
    c.step(null, STEP); hub.advance(1);
    fake.send('V' + why, ch); hub.advance(1); await flush();
    assert.equal(c.status, 'refused', why); assert.equal(c.reason, 'badAuth', why);
  }
});

test('host: max players 2..4 is honoured and can change while hosting', async () => {
  const s = await lockedSession({ lock: null });
  s.host.setMaxPlayers(2);
  assert.equal(s.host.maxPlayers, 2);
  const a = s.add('', 'A'), b = s.add('', 'B');
  await s.settle(() => a.status === 'ready' && b.status === 'refused');
  assert.equal(b.reason, 'full');
  s.host.setMaxPlayers(9); assert.equal(s.host.maxPlayers, 4);
  s.host.setMaxPlayers(1); assert.equal(s.host.maxPlayers, 2);
});

// ---------------------------------------------------------------- a whole session over the WebRTC transport (fake PeerJS)
test('rtc + host/guest: a guest joins a locked world by code over the fake PeerJS, the paged welcome builds the same terrain', async () => {
  const net = createFakePeerNet();
  const state = newGame(55), mine = await createMine({ seed: 55 });
  const rnd = mulberry32(2);
  for (let x = 20; x < 200; x++) for (let y = 30; y < 150; y++) if (rnd() < 0.5) mine.mat[y * mine.w + x] = 0;   // a lot of ragged digging: a big delta
  touch(mine, 20, 30, 199, 149);
  const lock = await C.makeLock('kaveri');
  const htr = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'KAV234', timing: FAST, maxIn: GUEST_MAX_BYTES });
  await htr.ready;
  const host = createHost({ transport: htr, getState: () => state, getMine: () => mine, name: 'Isäntä', lock });
  const gtr = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'KAV234', timing: FAST });
  await gtr.ready;
  const g = createGuest({ transport: gtr, name: 'Aino', key: 'aino-key-0001', password: 'kaveri', deriveKey: memoDerive });
  try {
  const t0 = Date.now();
  while (g.status !== 'ready' && Date.now() - t0 < 8000) { host.step(null, STEP); g.step(null, STEP); await sleep(2); }
  assert.equal(g.status, 'ready');
  for (let i = 0; i < 30; i++) { host.step(null, STEP); g.step(null, STEP); await sleep(2); }
  for (let i = 0; i < 150; i++) { host.step(null, STEP, false); g.step(null, STEP); await sleep(2); }   // the world holds still: the guest catches up (sand fell meanwhile)
  let diff = 0; for (let i = 0; i < mine.mat.length; i++) if (g.mine.mat[i] !== mine.mat[i]) diff++;
  assert.equal(diff, 0, 'same terrain');
  assert.ok(JSON.stringify(getDelta(mine)).length > 16384, 'the welcome needed chunking');
  assert.ok(net.maxFrame <= 16384);
  assert.equal(host.guests[0].peer, gtr.id, 'the host knows the guest by its connection');
  } finally { host.close(); g.leave(); }
});

// ---------------------------------------------------------------- lobby settings in the world save
test('mp save: the lobby (code, lock, max players, online) round-trips; only salt + derived key are stored; old blobs and junk get defaults; no SAVE bump', async () => {
  const storage = createMemoryBackend(), slots = createSlots({ storage }), saver = createSaver({ storage, getDelta, slot: 's1', slots });
  const state = newGame(8), mine = await createMine({ seed: 8 });
  await slots.createSlot({ id: 's1', name: 'Lukittu', state, kind: MP_KIND });
  const lock = await C.makeLock('salainen-sana');
  await saver.save(state, mine, { mp: { party: new Map(), cash: [], lobby: { code: 'ABC234', lock, max: 3, online: true } } });
  const raw = await storage.get(slotKey('s1'));
  assert.ok(!raw.includes('salainen-sana'), 'never the password');
  const blob = JSON.parse(raw);
  assert.deepEqual(blob.lobby, { code: 'ABC234', lock, max: 3, online: true });
  const loaded = await saver.load();
  assert.deepEqual(loaded.lobby, { code: 'ABC234', lock, max: 3, online: true });
  // a blob from before this step (no lobby) and junk
  assert.deepEqual(cleanLobby(undefined), { code: null, lock: null, max: 4, online: false });
  assert.deepEqual(cleanLobby({ code: 'x', lock: { salt: 'a', key: 'b', it: 1 }, max: 9, online: 'yes', extra: 1 }), { code: null, lock: null, max: 4, online: false });
  delete blob.lobby; await storage.set(slotKey('s1'), JSON.stringify(blob));
  assert.deepEqual((await saver.load()).lobby, { code: null, lock: null, max: 4, online: false });
  // a copy of a single-player game starts unlocked
  const sp = JSON.stringify({ v: blob.v, state: blob.state, mineDelta: blob.mineDelta });
  assert.equal(JSON.parse(mpBlobFrom(sp)).lobby, undefined);
  // a single-player save never gets a lobby
  const s2 = createSaver({ storage, getDelta, slot: 's2', slots });
  await s2.save(state, mine);
  assert.ok(!('lobby' in JSON.parse(await storage.get(slotKey('s2')))));
  assert.equal(decodeMessage('{"t":"x"}').t, 'x');
});

// ---------------------------------------------------------------- review fixes: connection slots, intake limits, auth lock-out
test('rtc host: opening connections hold a slot (max players + 2 by default) and give it back when they never open; a grace link says so', async () => {
  const { MAX_CONNS } = await import('../js/net/rtcTransport.js');
  const { MAX_PLAYERS } = await import('../js/net/protocol.js');
  assert.equal(MAX_CONNS, MAX_PLAYERS + 2);
  const net = createFakePeerNet();
  const host = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'SKT234', timing: FAST, maxConns: 3 }); await host.ready;
  let peak = 0; const watch = setInterval(() => { peak = Math.max(peak, host.conns); }, 1);
  const gs = [];
  for (let i = 0; i < 5; i++) { const id = 'kaivos-g-blk' + i; net.blockIce(id, 'kaivos-SKT234'); gs.push(createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'SKT234', timing: FAST, peerId: id })); }
  await Promise.allSettled(gs.map((g) => g.ready));
  clearInterval(watch);
  assert.ok(peak >= 1 && peak <= 3, 'never more than maxConns, opening ones included (' + peak + ')');
  await until(() => host.conns === 0, 1000, 'opening slots freed');
  net.unblock();
  const ok = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'SKT234', timing: FAST, peerId: 'kaivos-g-real' });
  await ok.ready;
  await until(() => host.peers().includes('kaivos-g-real'), 500, 'a real guest still gets in');
  assert.equal(host.linkState('kaivos-g-real'), 'open');
  net.cut('kaivos-g-real', 'kaivos-SKT234');
  await until(() => host.linkState('kaivos-g-real') === 'grace', 500, 'grace');
  ok.close(); host.close();
});

test('rtc host: a flooding connection is metered before parsing (pings and chunks too) and closed when it keeps on', async () => {
  const net = createFakePeerNet();
  const host = createRtcTransport({ Peer: net.Peer, role: 'host', code: 'FKD234', timing: { ...FAST, pingMs: 60000 }, inRate: { framesPerS: 10, framesBurst: 20, dropKick: 150 } }); await host.ready;
  const g = createRtcTransport({ Peer: net.Peer, role: 'guest', code: 'FKD234', timing: { ...FAST, pingMs: 60000 }, peerId: 'kaivos-g-flood' }); await g.ready;
  const got = [], ev = []; host.onMessage((f, m) => got.push(m.n)); host.onPeer((p, w) => ev.push(w));
  try {
  await until(() => host.peers().length === 1);
  const conn = net.conns.find((c) => c._self === 'kaivos-g-flood' && c.open);
  let pongs = 0; conn.on('data', (d) => { if (d[0] === 'q') pongs++; });
  for (let i = 0; i < 60; i++) conn.send('p' + i);                 // pings are frames too
  for (let i = 0; i < 60; i++) g.send('*', { t: 'in', n: i });
  await sleep(40);
  assert.ok(pongs + got.length <= 22 && pongs > 10, 'at most the burst got through, pings included (' + pongs + ' pongs, ' + got.length + ' messages)');
  assert.deepEqual(ev, [], 'not closed yet');
  for (let i = 0; i < 200; i++) g.send('*', { t: 'in', n: 1000 + i });
  await until(() => ev.includes('leave'), 1000, 'closed for flooding');
  assert.ok(!got.some((n) => n >= 1100), 'the rest of the flood was never parsed');
  } finally { g.close(); host.close(); }
});

test('auth: strangers using up the shared try budget do not lock out a key the world knows; a new key is held up', async () => {
  const hub = createFakeHub({ latency: 5, seed: 4 });
  const state = newGame(31), mine = await createMine({ seed: 31 });
  const lock = await C.makeLock('sala-kana');
  const host = createHost({ transport: hub.connect('H'), getState: () => state, getMine: () => mine, now: () => hub.now, lock, party: new Map() });
  const v = (await import('../js/net/protocol.js')).VERSIONS, { AUTH_ALL_PER_MIN } = await import('../js/net/protocol.js');
  const run = async (n) => { for (let i = 0; i < n; i++) { host.step(null, STEP); hub.advance(MS); await flush(); } };
  // the world knows Aino: she joins once, then leaves
  const clients = [];
  const add = (peer, key, pw = 'sala-kana') => { const c = createGuest({ transport: hub.connect(peer), name: peer, key, now: () => hub.now, password: pw, deriveKey: memoDerive }); clients.push(c); return c; };
  const settle = async (fn) => { const t0 = Date.now(); while (!fn() && Date.now() - t0 < 8000) { host.step(null, STEP); for (const c of clients) c.step(null, STEP); hub.advance(MS); await flush(); await sleep(1); } };
  const a = add('A', 'aino-key-0001'); await settle(() => a.status === 'ready'); assert.equal(a.status, 'ready');
  a.leave(); clients.length = 0; await run(10);
  // strangers burn the shared budget with junk proofs from fresh peer ids
  for (let i = 0; i < AUTH_ALL_PER_MIN + 5; i++) {
    const r = hub.connect('S' + i), got = []; r.onMessage((f, m) => got.push(m));
    r.send('H', { t: 'hello', v, name: 'S', key: 'stranger-' + String(i).padStart(4, '0') }); await run(3);
    const ch = got.find((m) => m.t === 'auth');
    r.send('H', { t: 'hello', v, name: 'S', key: 'stranger-' + String(i).padStart(4, '0'), n: ch.n, proof: 'junk' }); await run(3);
  }
  const late = add('N', 'newcomer-key-01'); await settle(() => late.status === 'refused');
  assert.equal(late.reason, 'tooMany', 'a key the world does not know waits a minute');
  const back = add('A2', 'aino-key-0001'); await settle(() => back.status === 'ready' || back.status === 'refused');
  assert.equal(back.status, 'ready', 'a known key still gets in');
  host.close();
});
