// The internet side of a multiplayer session (DOM-free): the host's "online" switch (a WebRTC carrier added to the host's mux transport under the
// world's game code) and the guest's connect-by-code. The carrier itself is js/net/rtcTransport.js; PeerJS is loaded on demand (peerLoader.js).
// Everything here is swappable: another carrier only needs to give the same transport interface.
import { createRtcTransport } from './rtcTransport.js';
import { newGameCode, normalizeCode, joinLink } from './gameCode.js';
import { loadPeer } from './peerLoader.js';
import { GUEST_MAX_BYTES } from './protocol.js';

export const RTC_TAG = 'r';

/**
 * createOnlineHost({ mux, lobby, onChange(), base, Peer?, peerOptions?, timing? }) -> { status, reason, code, link, start(), stop(), rtt(muxPeerId) }.
 * lobby: the world's lobby settings object (mpWorld.cleanLobby), kept up to date here: code (the code that worked last; reused while free), online.
 * status: 'off' | 'connecting' | 'open' | 'reconnecting' | 'error' (reason: one of rtcTransport RTC_ERRORS).
 */
export function createOnlineHost(opts) {
  const { mux, lobby } = opts;
  const changed = () => { try { if (opts.onChange) opts.onChange(); } catch (e) { console.error(e); } };
  let status = 'off', reason = null, tr = null, run = 0;
  const api = {
    get status() { return status; }, get reason() { return reason; },
    get code() { return status === 'open' || status === 'reconnecting' ? lobby.code : null; },
    get link() { return api.code ? joinLink(opts.base || '', api.code) : null; },
    async start() {
      if (status === 'connecting' || status === 'open' || status === 'reconnecting') return true;
      const my = ++run;
      status = 'connecting'; reason = null; changed();
      let Peer;
      try { Peer = opts.Peer || await loadPeer(); }
      catch (e) { if (my === run) { status = 'error'; reason = e.reason || 'browser'; changed(); } return false; }
      for (let tries = 0; tries < 4 && my === run; tries++) {
        const code = normalizeCode(lobby.code) || newGameCode();
        const t = createRtcTransport({ Peer, role: 'host', code, maxIn: GUEST_MAX_BYTES, peerOptions: opts.peerOptions, timing: opts.timing,
          onStatus: (s, r) => {
            if (tr !== t || my !== run) return;
            if (s === 'error' || s === 'closed') { mux.remove(RTC_TAG); tr = null; }   // the carrier died: its guests leave (the host saves their slices)
            status = s === 'closed' ? 'error' : s; reason = s === 'closed' ? 'closed' : r; changed();
          } });
        try { await t.ready; }
        catch (e) {
          t.close();
          if (my !== run) return false;
          if (e.reason === 'codeTaken') { lobby.code = newGameCode(); continue; }   // someone has this code right now: a new one
          status = 'error'; reason = e.reason || 'signaling'; changed(); return false;
        }
        if (my !== run) { t.close(); return false; }
        tr = t; lobby.code = code; lobby.online = true;
        mux.add(RTC_TAG, t);
        status = 'open'; reason = null; changed();
        return true;
      }
      if (my === run) { status = 'error'; reason = 'codeTaken'; changed(); }
      return false;
    },
    /** Off the internet: the online guests leave (the world is saved by the caller); the same-browser dev carrier stays. The world stays offline next time. */
    stop() { api.close(); lobby.online = false; changed(); },
    /** The session ends (Lopeta moninpeli, leaving): the carrier closes, the world's online choice is kept for the next time it is hosted. */
    close() {
      run++;
      if (tr) { const t = tr; tr = null; mux.remove(RTC_TAG); try { t.close(); } catch (e) { /* gone */ } }
      status = 'off'; reason = null;
    },
    rtt(peer) { return mux.rtt ? mux.rtt(peer) : null; },
  };
  return api;
}

/**
 * The guest's way in: load PeerJS, connect to the host of `code`. Resolves with the transport once the data channel is open; rejects with an Error
 * whose .reason is one of rtcTransport RTC_ERRORS (notFound, signaling, ice, browser, invalid, ...). onStatus(status, reason) follows the transport.
 */
export async function connectByCode(code, { onStatus, Peer, peerOptions, timing } = {}) {
  const c = normalizeCode(code);
  if (!c) throw Object.assign(new Error('bad code'), { reason: 'invalid' });
  const P = Peer || await loadPeer();
  const tr = createRtcTransport({ Peer: P, role: 'guest', code: c, peerOptions, timing, onStatus });
  await tr.ready;
  return tr;
}
