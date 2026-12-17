// Network transport (multiplayer M1/M2): the minimal interface the host and guest code talk through, independent of the real carrier
// (the artifact room, WebRTC, ... not chosen yet). DOM-free; BroadcastChannel is used only when it exists.
//
//   transport = { id, send(toId | '*', msg), onMessage(fn(fromId, msg)), onPeer(fn(peerId, 'join' | 'leave')), close() }
//
// Messages are plain JSON objects. Every carrier serialises them, and the receiving side parses them with decodeMessage(): a size cap, JSON only, a
// plain object with a short string `t`. Everything received is untrusted: the host and guest validate each field again (js/net/protocol.js).
// Delivery is best effort: messages can drop, arrive late or out of order (the sync protocol heals that with absolute state and versions).
import { mulberry32 } from '../shared/rng.js';

export const MAX_MSG_BYTES = 4 * 1024 * 1024;   // hard cap of any one message (a join snapshot of a deep, well-dug mine is the biggest)

/** Serialise a message (throws on a non-JSON value or one over the cap). */
export function encodeMessage(msg, max = MAX_MSG_BYTES) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') throw new Error('net: message must be an object with a string t');
  const s = JSON.stringify(msg);
  if (s.length > max) throw new Error('net: message too big (' + s.length + ')');
  return s;
}
/** Parse a received message: null for anything that is not a JSON object with a short string `t` within `max` characters. */
export function decodeMessage(raw, max = MAX_MSG_BYTES) {
  if (typeof raw !== 'string' || raw.length > max || raw.length < 2) return null;
  let m;
  try { m = JSON.parse(raw); } catch (e) { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string' || m.t.length > 12) return null;
  return m;
}

function listeners() {
  const msg = new Set(), peer = new Set();
  return {
    msg, peer,
    onMessage(fn) { msg.add(fn); return () => msg.delete(fn); },
    onPeer(fn) { peer.add(fn); return () => peer.delete(fn); },
    fireMsg(from, m) { for (const fn of [...msg]) { try { fn(from, m); } catch (e) { console.error(e); } } },
    firePeer(id, what) { for (const fn of [...peer]) { try { fn(id, what); } catch (e) { console.error(e); } } },
  };
}

/**
 * In-memory hub for tests: several clients in one process, on a virtual clock that the test advances (hub.advance(ms)).
 * opts: latency (ms, one way), jitter (ms, uniform 0..jitter added per message: reorders), drop (0..1 per message), reorder (0..1: share of messages
 * that get an extra jitter-sized delay), seed (drops and jitter are seeded: a run is reproducible), maxBytes (per message).
 * hub.connect(id) -> transport; hub.stats = { sent, dropped, delivered }; hub.setLink(from, to, { drop, latency }) overrides one direction.
 */
export function createFakeHub(opts = {}) {
  const rnd = mulberry32((opts.seed >>> 0) || 1);
  const conf = { latency: 0, jitter: 0, drop: 0, reorder: 0, maxBytes: MAX_MSG_BYTES, ...opts };
  const clients = new Map(), links = new Map(), queue = [];
  let now = 0, order = 0;
  const hub = {
    stats: { sent: 0, dropped: 0, delivered: 0 },
    get now() { return now; },
    get pending() { return queue.length; },
    set(o) { Object.assign(conf, o); },
    setLink(from, to, o) { links.set(from + '>' + to, o); },
    connect(id) {
      id = String(id);
      if (clients.has(id)) throw new Error('net: id taken ' + id);
      const L = listeners(); let open = true;
      const tr = {
        id,
        send(to, msg) {
          if (!open) return false;
          const s = encodeMessage(msg, conf.maxBytes);
          const targets = to === '*' ? [...clients.keys()].filter((k) => k !== id) : [String(to)];
          for (const k of targets) {
            if (!clients.has(k)) continue;
            hub.stats.sent++;
            const ln = links.get(id + '>' + k) || {};
            const drop = ln.drop != null ? ln.drop : conf.drop, lat = ln.latency != null ? ln.latency : conf.latency;
            if (drop > 0 && rnd() < drop) { hub.stats.dropped++; continue; }
            let at = now + lat + (conf.jitter > 0 ? rnd() * conf.jitter : 0);
            if (conf.reorder > 0 && rnd() < conf.reorder) at += conf.jitter + lat;
            queue.push({ at, n: order++, from: id, to: k, s });
          }
          return true;
        },
        onMessage: L.onMessage, onPeer: L.onPeer,
        close() {
          if (!open) return; open = false; clients.delete(id);
          for (const c of clients.values()) c.L.firePeer(id, 'leave');
        },
        /** Test hook: put a raw string on the wire as if this client sent it (garbage, oversized, forged). */
        sendRaw(to, s) { if (open && clients.has(to)) queue.push({ at: now + conf.latency, n: order++, from: id, to, s }); },
      };
      for (const c of clients.values()) { c.L.firePeer(id, 'join'); L.firePeer(c.tr.id, 'join'); }
      clients.set(id, { tr, L });
      return tr;
    },
    /** Advance the virtual clock and deliver everything due (in time order; equal times keep send order). */
    advance(ms) {
      now += ms;
      queue.sort((a, b) => a.at - b.at || a.n - b.n);
      while (queue.length && queue[0].at <= now) {
        const e = queue.shift(), c = clients.get(e.to);
        if (!c) continue;
        const m = decodeMessage(e.s, conf.maxBytes);
        if (!m) continue;
        hub.stats.delivered++;
        c.L.fireMsg(e.from, m);
      }
    },
  };
  return hub;
}

/**
 * Same-browser transport over BroadcastChannel (tabs of one origin): a real carrier for local testing (?mp=join in a second tab). Peers announce
 * themselves ('hi', every second) and leave with 'bye' (or by going quiet for 4 s). The envelope's `from` is self-declared: fine between one's own tabs,
 * no authentication. Returns null where BroadcastChannel does not exist.
 */
export function createBroadcastTransport(channel = 'kaivos-mp', id = null, opts = {}) {
  if (typeof BroadcastChannel === 'undefined') return null;
  id = id || 'c' + Math.random().toString(36).slice(2, 10);
  const bc = new BroadcastChannel(channel), L = listeners(), seen = new Map(), maxBytes = opts.maxBytes || MAX_MSG_BYTES;
  let open = true;
  const post = (o) => { try { bc.postMessage(o); } catch (e) { console.error(e); } };
  const touch = (p) => { const known = seen.has(p); seen.set(p, Date.now()); if (!known) L.firePeer(p, 'join'); };
  bc.onmessage = (ev) => {
    const d = ev.data;
    if (!open || !d || typeof d !== 'object' || typeof d.from !== 'string' || d.from === id || d.from.length > 40) return;
    if (d.k === 'hi') { touch(d.from); if (d.ask) post({ k: 'hi', from: id }); return; }
    if (d.k === 'bye') { if (seen.delete(d.from)) L.firePeer(d.from, 'leave'); return; }
    if (d.k !== 'm' || (d.to !== '*' && d.to !== id)) return;
    touch(d.from);
    const m = decodeMessage(d.s, maxBytes);
    if (m) L.fireMsg(d.from, m);
  };
  const beat = setInterval(() => {
    post({ k: 'hi', from: id });
    const old = Date.now() - 4000;
    for (const [p, at] of seen) if (at < old) { seen.delete(p); L.firePeer(p, 'leave'); }
  }, 1000);
  post({ k: 'hi', from: id, ask: true });
  return {
    id,
    send(to, msg) { if (!open) return false; post({ k: 'm', from: id, to: String(to), s: encodeMessage(msg, maxBytes) }); return true; },
    onMessage: L.onMessage, onPeer: L.onPeer,
    close() { if (!open) return; post({ k: 'bye', from: id }); open = false; clearInterval(beat); try { bc.close(); } catch (e) { /* closed */ } },
  };
}

/**
 * Several carriers as one transport (the host listens on the BroadcastChannel dev carrier AND on WebRTC at once). Peer ids get the carrier's tag
 * ('b:c1x2', 'r:kaivos-g-...'), so a peer of one carrier can never speak as a peer of another. add(tag, transport) / remove(tag) while running;
 * removing a carrier makes its peers leave. Extra methods of a carrier (rtt, disconnect) are reached through the tagged id.
 */
export function createMuxTransport(id = 'mux') {
  const L = listeners(), subs = new Map();   // tag -> { tr, offs, peers: Set }
  let open = true;
  const split = (pid) => { const s = String(pid), i = s.indexOf(':'); return i < 0 ? null : { tag: s.slice(0, i), id: s.slice(i + 1) }; };
  return {
    id,
    add(tag, tr) {
      if (!open || !tr || subs.has(tag) || /[:*]/.test(tag)) return false;
      const e = { tr, peers: new Set(), offs: [] };
      e.offs.push(tr.onMessage((from, m) => L.fireMsg(tag + ':' + from, m)));
      e.offs.push(tr.onPeer((p, what) => { if (what === 'join') e.peers.add(p); else e.peers.delete(p); L.firePeer(tag + ':' + p, what); }));
      subs.set(tag, e);
      return true;
    },
    remove(tag) {
      const e = subs.get(tag);
      if (!e) return;
      subs.delete(tag);
      for (const off of e.offs) off();
      try { e.tr.close(); } catch (err) { /* gone */ }
      for (const p of e.peers) L.firePeer(tag + ':' + p, 'leave');
    },
    get(tag) { const e = subs.get(tag); return e ? e.tr : null; },
    send(to, msg) {
      if (!open) return false;
      if (to === '*') { let ok = false; for (const e of subs.values()) ok = e.tr.send('*', msg) || ok; return ok; }
      const p = split(to), e = p && subs.get(p.tag);
      return e ? e.tr.send(p.id, msg) : false;
    },
    onMessage: L.onMessage, onPeer: L.onPeer,
    rtt(to) { const p = split(to), e = p && subs.get(p.tag); return e && e.tr.rtt ? e.tr.rtt(p.id) : null; },
    disconnect(to) { const p = split(to), e = p && subs.get(p.tag); if (e && e.tr.disconnect) e.tr.disconnect(p.id); },
    linkState(to) { const p = split(to), e = p && subs.get(p.tag); return e && e.tr.linkState ? e.tr.linkState(p.id) : null; },
    close() { if (!open) return; for (const tag of [...subs.keys()]) this.remove(tag); open = false; },
  };
}
