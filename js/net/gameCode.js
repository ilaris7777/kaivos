// Game codes (multiplayer join by code): a short human code names the host's peer on the signalling server. Pure, DOM-free.
// 6 characters from an alphabet without look-alikes (no I, L, O, 0, 1): 31^6 ≈ 890 million codes. Peer id = 'kaivos-' + code.
// There is no public game list: P2P has no directory, the host shares the code or the link (…/?mp=join&code=XXXXXX).

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 6;
export const PEER_PREFIX = 'kaivos-';
const CODE_RE = new RegExp('^[' + CODE_ALPHABET + ']{' + CODE_LEN + '}$');

/** A fresh code. rand(): 0..1 for tests; default crypto.getRandomValues (rejection sampling: every character equally likely). */
export function newGameCode(rand = null) {
  let s = '';
  while (s.length < CODE_LEN) {
    let x;
    if (rand) x = Math.floor(rand() * 256) & 255;
    else { const b = new Uint8Array(1); globalThis.crypto.getRandomValues(b); x = b[0]; }
    if (x < 248) s += CODE_ALPHABET[x % 31];           // 248 = 8 * 31: no bias
  }
  return s;
}
/** A typed or linked code -> the code (upper case, spaces and dashes dropped), or null when it is not 6 characters of the alphabet. */
export function normalizeCode(v) {
  if (typeof v !== 'string') return null;
  const s = v.toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(s) ? s : null;
}
export const isGameCode = (v) => typeof v === 'string' && CODE_RE.test(v);
/** Code -> the host's peer id on the signalling server; null for a bad code. */
export const peerIdOf = (code) => (isGameCode(code) ? PEER_PREFIX + code : null);
/** Peer id -> code, or null when it is not a host id of this game. */
export function codeOfPeerId(id) {
  if (typeof id !== 'string' || !id.startsWith(PEER_PREFIX)) return null;
  const c = id.slice(PEER_PREFIX.length);
  return isGameCode(c) ? c : null;
}
/** A guest's own peer id (never a code-shaped id: 'kaivos-g-' + 16 random lower-case characters). */
export function guestPeerId(rand = null) {
  const A = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  const b = new Uint8Array(16);
  if (rand) for (let i = 0; i < 16; i++) b[i] = Math.floor(rand() * 256) & 255; else globalThis.crypto.getRandomValues(b);
  for (const x of b) s += A[x & 31];
  return PEER_PREFIX + 'g-' + s;
}
/** The shareable link: base (the page, without query) + ?mp=join&code=CODE. */
export function joinLink(base, code) {
  const b = String(base || '').split('#')[0].split('?')[0];
  return b + '?mp=join&code=' + encodeURIComponent(code);
}
