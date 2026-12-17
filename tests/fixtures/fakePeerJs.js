// An in-process stand-in for the PeerJS API (Peer, DataConnection) for node tests of js/net/rtcTransport.js: the signalling server and the data
// channels are simulated with timers in one process. It follows what rtcTransport relies on: Peer(id, opts) emits 'open' (or 'error' { type }),
// 'connection' (conn), 'disconnected', 'close'; peer.connect(id, opts) -> conn; conn emits 'open', 'data', 'close', 'error'; conn.send(string);
// conn.close(); peer.destroy(); peer.reconnect().
// Knobs: net.signalDown (no signalling: 'network' error), net.blockIce(a, b) (the data channel never opens: strict NAT), net.cut(a, b) (an open
// channel closes), net.frames (every string sent, for size checks), net.maxFrame (the largest).

class Emitter {
  constructor() { this._l = new Map(); }
  on(ev, fn) { if (!this._l.has(ev)) this._l.set(ev, []); this._l.get(ev).push(fn); return this; }
  emit(ev, ...a) { for (const fn of [...(this._l.get(ev) || [])]) fn(...a); }
}

export function createFakePeerNet({ delay = 1 } = {}) {
  const peers = new Map();         // id -> FakePeer (registered on the "server")
  const blocked = new Set();
  const net = { signalDown: false, frames: 0, maxFrame: 0, conns: [], peers,
    blockIce(a, b) { blocked.add(a + '|' + b); blocked.add(b + '|' + a); },
    unblock() { blocked.clear(); },
    cut(a, b) { for (const c of net.conns) if (c.open && ((c._self === a && c.peer === b) || (c._self === b && c.peer === a))) c._drop(); },
  };
  const later = (fn, ms = delay) => setTimeout(fn, ms);

  class FakeConn extends Emitter {
    constructor(self, remote, opts) { super(); this._self = self; this.peer = remote; this.open = false; this.options = opts || {}; this.serialization = (opts && opts.serialization) || 'binary'; this.reliable = !!(opts && opts.reliable); this._other = null; net.conns.push(this); }
    send(d) {
      if (!this.open) { this.emit('error', { type: 'not-open-yet' }); return; }
      if (typeof d !== 'string') throw new Error('fake: raw strings only');
      net.frames++; net.maxFrame = Math.max(net.maxFrame, Buffer.byteLength(d, 'utf8'));
      const o = this._other;
      later(() => { if (o && o.open) o.emit('data', d); });
    }
    close() { this._drop(); }
    _drop() {
      const both = [this, this._other].filter(Boolean);
      for (const c of both) if (c.open) { c.open = false; later(() => c.emit('close')); }
    }
  }

  class FakePeer extends Emitter {
    constructor(id, opts) {
      super();
      this.id = id; this.options = opts || {}; this.destroyed = false; this.disconnected = true; this.open = false;
      later(() => this._register());
    }
    _register() {
      if (this.destroyed) return;
      if (net.signalDown) { this.emit('error', { type: 'network' }); return; }
      if (peers.has(this.id) && peers.get(this.id) !== this) { this.emit('error', { type: 'unavailable-id' }); return; }
      peers.set(this.id, this); this.disconnected = false; this.open = true;
      this.emit('open', this.id);
    }
    connect(dst, opts) {
      const c = new FakeConn(this.id, dst, opts);
      later(() => {
        if (this.destroyed) return;
        if (net.signalDown) { this.emit('error', { type: 'network' }); return; }
        const p = peers.get(dst);
        if (!p || p.destroyed) { this.emit('error', { type: 'peer-unavailable' }); return; }
        const r = new FakeConn(dst, this.id, opts);
        c._other = r; r._other = c;
        p.emit('connection', r);
        if (blocked.has(this.id + '|' + dst)) return;          // ICE never finds a path: neither end opens
        later(() => { if (this.destroyed || p.destroyed) return; c.open = true; r.open = true; r.emit('open'); c.emit('open'); });
      });
      return c;
    }
    /** The signalling socket drops (the open data connections stay). */
    _lose() { if (this.disconnected) return; this.disconnected = true; this.open = false; if (peers.get(this.id) === this) peers.delete(this.id); this.emit('disconnected', this.id); }
    reconnect() { if (this.destroyed) return; later(() => this._register()); }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      if (peers.get(this.id) === this) peers.delete(this.id);
      for (const c of net.conns) if (c._self === this.id && c.open) c._drop();
      this.disconnected = true; this.open = false;
      later(() => this.emit('close'));
    }
  }
  net.Peer = FakePeer;
  return net;
}
