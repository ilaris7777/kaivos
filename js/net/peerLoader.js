// Loads the vendored PeerJS bundle (js/vendor/peerjs/peerjs.min.js, MIT, see LICENSE.txt there) on demand: only when a multiplayer game goes online
// or a guest joins by code. Single player never loads it. No CDN: the file is served with the game.
let loading = null;

/** Resolves with the PeerJS class (window.Peer). Rejects with an Error whose .reason is 'browser' when it cannot be loaded or WebRTC is missing. */
export function loadPeer() {
  if (loading) return loading;
  loading = (async () => {
    if (typeof globalThis.RTCPeerConnection !== 'function') throw Object.assign(new Error('no WebRTC'), { reason: 'browser' });
    if (typeof globalThis.Peer !== 'function') {
      try { await import('../vendor/peerjs/peerjs.min.js'); }   // a classic IIFE bundle: run as a module it sets window.Peer
      catch (e) { console.error(e); }
    }
    if (typeof globalThis.Peer !== 'function') throw Object.assign(new Error('PeerJS did not load'), { reason: 'browser' });
    return globalThis.Peer;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}
