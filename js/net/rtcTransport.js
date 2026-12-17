// WebRTC transport (multiplayer over the internet): the transport interface of js/net/transport.js on PeerJS data channels. DOM-free apart from what
// PeerJS itself needs; the PeerJS class is passed in (js/net/peerLoader.js loads the vendored bundle on demand, tests pass a fake).
//
//   host:  one Peer with the id 'kaivos-' + code on the signalling server; every guest opens one reliable, ordered DataConnection to it.
//   guest: one Peer with a random id ('kaivos-g-...'), one DataConnection to the host's id.
//
// The signalling server (PeerJS's free public server 0.peerjs.com by default) only introduces the peers; the game data goes browser to browser. STUN finds
// each side's public address; there is no TURN relay, so two strict NATs (some mobile / corporate networks) cannot connect: that ends as reason 'ice'.
//
// Wire (strings on the data channel, serialization 'raw'):
//   'm' + json                       one whole message
//   'c' + id + '.' + i + '.' + n + '|' + part    one of n chunks of a long message (chunks are at most ~16 KB, the safe SCTP size; a big welcome is paged this way)
//   'p' + t / 'q' + t                latency ping / its echo
// Sender id = the connection's remote peer id: a message is attributed to the connection it came on, never to a field inside it.
// Every reassembled message goes through decodeMessage (size cap, JSON object with a short string t); the host and guest validate the rest.
import { encodeMessage, decodeMessage, MAX_MSG_BYTES } from './transport.js';
import { peerIdOf, guestPeerId } from './gameCode.js';
import { MAX_PLAYERS } from './protocol.js';

export const CHUNK_ASCII = 16000;    // characters per chunk when the text is plain ASCII (= bytes)
export const CHUNK_ANY = 5000;       // otherwise: at most 3 bytes per UTF-16 unit -> under 16 KB
export const STUN = Object.freeze([{ urls: 'stun:stun.l.google.com:19302' }]);
export const MAX_CONNS = MAX_PLAYERS + 2;   // data connections a host keeps, OPENING ones included (the game admits up to 3 guests; 2 spare for a re-join or a
                                     // refusal to get through). host.js disconnects a peer that has not joined within JOIN_DEADLINE_MS, so a slot never stays taken.
/** Per connection, what a host takes in from a guest (frames of any kind, pings and chunks included; and characters): over it frames are dropped unread. */
export const IN_RATE = Object.freeze({ framesPerS: 90, framesBurst: 180, charsPerS: 192 * 1024, charsBurst: 512 * 1024, dropKick: 2000 });
/** Why the transport failed or stopped (shown as t('net.rtc.err.' + reason)). */
export const RTC_ERRORS = Object.freeze(['signaling', 'notFound', 'codeTaken', 'ice', 'browser', 'lost', 'invalid', 'closed']);

/** PeerJS error type -> our reason. */
export function reasonOf(type) {
  switch (type) {
    case 'peer-unavailable': return 'notFound';
    case 'unavailable-id': return 'codeTaken';
    case 'browser-incompatible': return 'browser';
    case 'invalid-id': case 'invalid-key': return 'invalid';
    case 'webrtc': case 'negotiation-failed': return 'ice';
    case 'network': case 'server-error': case 'socket-error': case 'socket-closed': case 'ssl-unavailable': case 'disconnected': return 'signaling';
    default: return 'signaling';
  }
}

/** One message (its JSON text) -> the data channel frames. nextId(): a fresh chunk id. */
export function frameMessage(s, nextId) {
  const lim = /^[\x00-\x7f]*$/.test(s) ? CHUNK_ASCII : CHUNK_ANY;
  if (s.length <= lim) return ['m' + s];
  const id = nextId(), n = Math.ceil(s.length / lim), out = [];
  for (let i = 0; i < n; i++) out.push('c' + id + '.' + i + '.' + n + '|' + s.slice(i * lim, (i + 1) * lim));
  return out;
}

/**
 * Reassembles chunked messages of one connection. push(frame) -> the whole JSON text when a message completes, else null.
 * Bounded: at most maxPending partial messages (the oldest is dropped), a message over maxChars is dropped, partials older than ttlMs are dropped.
 */
export function createReassembler({ maxChars = MAX_MSG_BYTES, maxPending = 4, ttlMs = 30000, now = () => Date.now() } = {}) {
  const parts = new Map(), dead = new Set();
  const maxN = Math.ceil(maxChars / CHUNK_ANY) + 1;
  const stats = { dropped: 0 };
  return {
    stats,
    get pending() { return parts.size; },
    push(frame) {
      if (typeof frame !== 'string' || frame.length < 1) return null;
      const k = frame[0];
      if (k === 'm') return frame.length - 1 <= maxChars ? frame.slice(1) : (stats.dropped++, null);
      if (k !== 'c') return null;
      const bar = frame.indexOf('|');
      if (bar < 0 || bar > 40) { stats.dropped++; return null; }
      const head = frame.slice(1, bar).split('.');
      if (head.length !== 3) { stats.dropped++; return null; }
      const id = head[0], i = Number(head[1]), n = Number(head[2]);
      if (!/^\d{1,10}$/.test(id) || !Number.isInteger(i) || !Number.isInteger(n) || n < 2 || n > maxN || i < 0 || i >= n) { stats.dropped++; return null; }
      const t = now();
      for (const [pid, p] of parts) if (t - p.at > ttlMs) { parts.delete(pid); dead.add(pid); stats.dropped++; }
      if (dead.has(id)) { stats.dropped++; return null; }
      let p = parts.get(id);
      if (!p) {
        if (parts.size >= maxPending) { const old = parts.keys().next().value; parts.delete(old); dead.add(old); stats.dropped++; }
        p = { n, got: 0, len: 0, list: new Array(n), at: t };
        parts.set(id, p);
      }
      if (p.n !== n || p.list[i] !== undefined) { stats.dropped++; return null; }
      const part = frame.slice(bar + 1);
      p.list[i] = part; p.got++; p.len += part.length;
      if (p.len > maxChars) { parts.delete(id); dead.add(id); stats.dropped++; return null; }
      if (dead.size > 64) dead.delete(dead.values().next().value);
      if (p.got < n) return null;
      parts.delete(id);
      return p.list.join('');
    },
  };
}

function listeners() {
  const msg = new Set(), peer = new Set();
  return {
    onMessage(fn) { msg.add(fn); return () => msg.delete(fn); },
    onPeer(fn) { peer.add(fn); return () => peer.delete(fn); },
    fireMsg(from, m) { for (const fn of [...msg]) { try { fn(from, m); } catch (e) { console.error(e); } } },
    firePeer(id, what) { for (const fn of [...peer]) { try { fn(id, what); } catch (e) { console.error(e); } } },
  };
}

/**
 * createRtcTransport(opts) -> transport + { role, status, reason, code, hostPeer, ready (Promise: resolves when the host is listening / the guest is
 * connected, rejects with an Error whose .reason is one of RTC_ERRORS), rtt(peerId) (ms, null before the first echo), peers() }.
 * opts:
 *   Peer         the PeerJS class (required)
 *   role         'host' | 'guest'
 *   code         the game code (host: its own; guest: the host's)
 *   peerOptions  extra PeerJS options (host / port / path / key of another signalling server); config.iceServers defaults to STUN
 *   maxIn        the largest message accepted from a peer (host: guest messages are small; guest: the welcome can be MBs)
 *   onStatus(status, reason)  'connecting' | 'open' | 'reconnecting' | 'error' | 'closed'
 *   timing       { connectMs 15000, graceMs 6000, retryMs 1500, retries 3, pingMs 2000, signalRetryMs 3000 } (tests shorten them)
 *   maxConns     host: connections kept at once, opening ones included (default MAX_CONNS)
 *   inRate       host: the per-connection intake limit (default IN_RATE; frames over it are dropped before they are parsed or reassembled, and a
 *                connection that keeps flooding is closed)
 *   now()        ms clock
 */
export function createRtcTransport(opts) {
  const Peer = opts.Peer, role = opts.role === 'host' ? 'host' : 'guest', now = opts.now || (() => Date.now());
  const T = { connectMs: 15000, graceMs: 6000, retryMs: 1500, retries: 3, pingMs: 2000, signalRetryMs: 3000, ...(opts.timing || {}) };
  const maxIn = opts.maxIn || MAX_MSG_BYTES, maxConns = opts.maxConns || MAX_CONNS, R = { ...IN_RATE, ...(opts.inRate || {}) };
  const opening = new Set();    // host: connections offered but not open yet (they count against maxConns)
  const hostPeer = peerIdOf(opts.code);
  const L = listeners();
  const links = new Map();      // remote peer id -> { conn, re, rtt, gone (leave timer) }
  const timers = new Set();
  let status = 'connecting', reason = null, open = true, chunkId = 0, peer = null, everOpen = false;
  let readyRes, readyRej;
  const ready = new Promise((res, rej) => { readyRes = res; readyRej = rej; });
  ready.catch(() => {});        // a caller that never awaits it does not get an unhandled rejection

  const later = (fn, ms) => { const h = setTimeout(() => { timers.delete(h); if (open) fn(); }, ms); timers.add(h); return h; };
  const cancel = (h) => { if (h) { clearTimeout(h); timers.delete(h); } };
  const setStatus = (s, r = null) => { if (status === s && reason === r) return; status = s; reason = r; try { if (opts.onStatus) opts.onStatus(s, r); } catch (e) { console.error(e); } };
  function fail(r) {             // the transport cannot go on
    if (!open) return;
    const err = new Error('rtc: ' + r); err.reason = r;
    readyRej(err);
    setStatus('error', r);
    shutdown();
  }


  const raw = (conn, s) => { try { if (conn && conn.open) conn.send(s); } catch (e) { console.error(e); } };

  function attach(conn) {
    const id = conn.peer;
    let ln = links.get(id);
    if (ln && ln.conn !== conn) {                 // the same peer again (a reconnect): the new connection takes over, nobody left
      const old = ln.conn; ln.conn = conn; cancel(ln.gone); ln.gone = null;
      try { if (old !== conn) old.close(); } catch (e) { /* gone */ }
    } else if (!ln) {
      ln = { conn, re: createReassembler({ maxChars: maxIn, now }), rtt: null, gone: null, f: R.framesBurst, c: R.charsBurst, t: now(), dropped: 0 };
      links.set(id, ln);
      L.firePeer(id, 'join');
    }
    conn.on('data', (d) => {
      if (!open || ln.conn !== conn || typeof d !== 'string' || !d.length) return;
      if (role === 'host' && !metered(ln, d.length)) { if (ln.dropped > R.dropKick) drop(id); return; }   // a flood: dropped unread (pings too)
      const k = d[0];
      if (k === 'p') { raw(conn, 'q' + d.slice(1, 24)); return; }
      if (k === 'q') { const t = Number(d.slice(1)); if (Number.isFinite(t)) { const r = now() - t; if (r >= 0 && r < 60000) ln.rtt = ln.rtt == null ? r : Math.round(ln.rtt * 0.7 + r * 0.3); } return; }
      const s = ln.re.push(d);
      if (s == null) return;
      const m = decodeMessage(s, maxIn);
      if (m) L.fireMsg(id, m);
    });
    conn.on('close', () => onClose(id, conn));
    raw(conn, 'p' + now());                       // a first latency sample at once
    conn.on('error', (e) => { if (e && e.type) console.warn('rtc: connection', id, e.type); });
  }
  /** Host: take one frame of n characters from a guest's budget (token buckets refilled over time). false = over the limit. */
  function metered(ln, n) {
    const t = now(), dt = Math.max(0, (t - ln.t) / 1000); ln.t = t;
    ln.f = Math.min(R.framesBurst, ln.f + dt * R.framesPerS); ln.c = Math.min(R.charsBurst, ln.c + dt * R.charsPerS);
    if (ln.f < 1 || ln.c < n) { ln.dropped++; ln.dropAt = t; return false; }
    if (ln.dropped && t - ln.dropAt > 10000) ln.dropped = 0;   // a burst long ago is forgiven: only a flood that keeps on closes the connection
    ln.f -= 1; ln.c -= n; return true;
  }
  function drop(id) {                             // the peer is gone for good
    const ln = links.get(id);
    if (!ln) return;
    links.delete(id); cancel(ln.gone);
    try { ln.conn.close(); } catch (e) { /* gone */ }
    L.firePeer(id, 'leave');
  }

  // ---- host
  function startHost() {
    let retry = null;
    peer = new Peer(hostPeer, { debug: 0, ...(opts.peerOptions || {}), config: { iceServers: STUN, ...((opts.peerOptions && opts.peerOptions.config) || {}) } });
    peer.on('open', () => { everOpen = true; setStatus('open'); readyRes(); });
    peer.on('connection', (conn) => {
      if (!open) { try { conn.close(); } catch (e) { /* gone */ } return; }
      if (links.size + opening.size >= maxConns && !links.has(conn.peer)) { try { conn.close(); } catch (e) { /* gone */ } return; }
      if (conn.open) { attach(conn); return; }
      opening.add(conn);                          // a slot is held while it opens, for connectMs at most
      const h = later(() => { if (opening.delete(conn)) { try { conn.close(); } catch (e) { /* gone */ } } }, T.connectMs);
      const settle = () => { opening.delete(conn); cancel(h); };
      conn.on('open', () => { settle(); if (open) attach(conn); else conn.close(); });
      conn.on('close', settle);
    });
    peer.on('disconnected', () => {               // the signalling server went away: the open games go on (data is peer to peer); new guests cannot find us until it is back
      if (!open || !everOpen) return;
      setStatus('reconnecting', 'signaling');
      const again = () => { if (!open || !peer || peer.destroyed) return; try { peer.reconnect(); } catch (e) { /* tried */ } retry = later(() => { if (peer && peer.disconnected) again(); }, T.signalRetryMs); };
      cancel(retry); retry = later(again, 200);
    });
    peer.on('error', (e) => {
      const r = reasonOf(e && e.type);
      if (!everOpen) { fail(r); return; }         // before the code is ours: the caller shows why (codeTaken: try another code)
      if (r === 'signaling') { setStatus('reconnecting', 'signaling'); return; }
      console.warn('rtc: host', e && e.type);
    });
    peer.on('close', () => { if (open) fail('closed'); });
    const tick = () => { for (const ln of links.values()) raw(ln.conn, 'p' + now()); later(tick, T.pingMs); };
    later(tick, T.pingMs);
  }
  function onClose(id, conn) {
    const ln = links.get(id);
    if (!ln || ln.conn !== conn || !open) return;
    if (role === 'guest') { guestLost(); return; }
    cancel(ln.gone);
    ln.gone = later(() => { const cur = links.get(id); if (cur && cur.conn === conn) drop(id); }, T.graceMs);   // a guest has a moment to reconnect with the same id
  }

  // ---- guest
  let attempt = 0, connTimer = null, reconnecting = false;
  function startGuest() {
    peer = new Peer(opts.peerId || guestPeerId(), { debug: 0, ...(opts.peerOptions || {}), config: { iceServers: STUN, ...((opts.peerOptions && opts.peerOptions.config) || {}) } });
    peer.on('open', () => { if (!links.has(hostPeer)) dial(); });
    peer.on('disconnected', () => { if (open && peer && !peer.destroyed) later(() => { try { if (peer && peer.disconnected) peer.reconnect(); } catch (e) { /* tried */ } }, T.signalRetryMs); });
    peer.on('error', (e) => {
      const r = reasonOf(e && e.type);
      if (r === 'notFound') { if (reconnecting) giveUp('lost'); else fail('notFound'); return; }
      if (!everOpen && !reconnecting) { fail(r); return; }
      if (reconnecting && r !== 'signaling') giveUp('lost');
    });
    const tick = () => { const ln = links.get(hostPeer); if (ln) raw(ln.conn, 'p' + now()); later(tick, T.pingMs); };
    later(tick, T.pingMs);
  }
  function dial() {
    if (!open || !peer) return;
    attempt++;
    let conn;
    try { conn = peer.connect(hostPeer, { reliable: true, serialization: 'raw' }); } catch (e) { fail('ice'); return; }
    if (!conn) { fail('signaling'); return; }
    cancel(connTimer);
    connTimer = later(() => {                     // no data channel in time: ICE could not find a path (strict NAT / firewall) or the host is not answering
      try { conn.close(); } catch (e) { /* gone */ }
      if (attempt < (reconnecting ? T.retries : 2)) dial(); else if (reconnecting) giveUp('lost'); else fail('ice');
    }, T.connectMs);
    conn.on('open', () => {
      cancel(connTimer); connTimer = null;
      if (!open) { conn.close(); return; }
      attempt = 0;
      const back = reconnecting; reconnecting = false;
      attach(conn);
      everOpen = true;
      setStatus('open');
      if (!back) readyRes();
    });
    conn.on('error', (e) => { if (e && (e.type === 'negotiation-failed' || e.type === 'webrtc') && !everOpen) { cancel(connTimer); if (attempt < 2) later(dial, T.retryMs); else fail('ice'); } });
  }
  function guestLost() {                          // the data channel to the host closed: try again a few times quietly (the sync heals the gap)
    if (reconnecting || !open) return;
    reconnecting = true; attempt = 0;
    setStatus('reconnecting', 'lost');
    later(dial, T.retryMs);
  }
  function giveUp(r) {
    if (!open) return;
    cancel(connTimer);
    reconnecting = false;
    setStatus('error', r);
    if (links.has(hostPeer)) drop(hostPeer); else L.firePeer(hostPeer, 'leave');
    shutdown();
  }

  function shutdown() {
    if (!open) return;
    open = false;
    for (const h of timers) clearTimeout(h);
    timers.clear();
    for (const ln of links.values()) { cancel(ln.gone); try { ln.conn.close(); } catch (e) { /* gone */ } }
    links.clear();
    for (const c of opening) { try { c.close(); } catch (e) { /* gone */ } }
    opening.clear();
    try { if (peer && !peer.destroyed) peer.destroy(); } catch (e) { /* gone */ }
  }

  if (!hostPeer) fail('invalid');
  else if (typeof Peer !== 'function') fail('browser');
  else { try { if (role === 'host') startHost(); else startGuest(); } catch (e) { console.error(e); fail('browser'); } }

  return {
    get id() { return peer && peer.id ? peer.id : (role === 'host' ? hostPeer : ''); },
    role, code: opts.code, hostPeer, ready,
    get status() { return status; }, get reason() { return reason; },
    send(to, msg) {
      if (!open) return false;
      const s = encodeMessage(msg);
      const targets = to === '*' ? [...links.values()] : (links.has(String(to)) ? [links.get(String(to))] : []);
      if (!targets.length) return false;
      const frames = frameMessage(s, () => ++chunkId);
      for (const ln of targets) for (const f of frames) raw(ln.conn, f);
      return true;
    },
    onMessage: L.onMessage, onPeer: L.onPeer,
    /** Round-trip time to a peer in ms (smoothed), or null. Guest: rtt() is the host's. */
    rtt(id = hostPeer) { const ln = links.get(id); return ln ? ln.rtt : null; },
    peers() { return [...links.keys()]; },
    /** Host: connections held right now (open + opening), for tests and the panel. */
    get conns() { return links.size + opening.size; },
    /** 'open' | 'grace' (the channel closed: the peer may still reconnect) | null (unknown). */
    linkState(id) { const ln = links.get(String(id)); return !ln ? null : ln.gone ? 'grace' : 'open'; },
    /** Drop one peer's connection (the host's kick, after the kick message went out). */
    disconnect(id) { if (links.has(id)) later(() => drop(id), 300); },
    close() { if (!open) return; setStatus('closed'); shutdown(); },
  };
}
