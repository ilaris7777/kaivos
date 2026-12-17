// Multiplayer password lock (vaihe3 decision 3, adapted to P2P): pure WebCrypto, DOM-free, works in browsers and in node (globalThis.crypto.subtle).
//
//  - The host keeps only { salt, key, it } in its world save: salt = 16 random bytes, key K = PBKDF2-HMAC-SHA-256(password in Unicode NFC, salt, it, 256 bits),
//    it = 310 000 iterations. The password itself is never stored or sent.
//  - Handshake: a joining guest gets { nonce, salt, it } from the host, derives the same K from the typed password and answers
//    proof = HMAC-SHA-256(K, nonce ‖ guestKey). The host checks it with its stored K. A nonce is used once (a captured proof cannot be replayed) and is
//    per peer; the guest key in the proof binds it to that player.
//  - Limits (said in the UI too): this is a lock for friends. Whoever has the world save (or an export of it) has K and can pass the handshake; a host who
//    gets a proof can try to guess a weak password offline (the slow hash only makes guessing expensive). Never reuse a password from elsewhere.
// Binary values travel as base64url without padding.

export const PBKDF2_ITER = 310000;
export const IT_MIN = 310000, IT_MAX = 2000000;   // a host asking for fewer (cheap to guess) or far more (a CPU trap) iterations is refused
export const SALT_BYTES = 16, KEY_BYTES = 32, NONCE_BYTES = 16;
export const PASSWORD_MAX = 128;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_RE = /^[A-Za-z0-9_-]*$/;
const enc = new TextEncoder();

function subtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('crypto: WebCrypto (crypto.subtle) is not available');
  return c.subtle;
}

/** WebCrypto is there (browsers give crypto.subtle only to secure pages: https or localhost; GitHub Pages and the artifact are https). */
export const hasSubtle = () => !!(globalThis.crypto && globalThis.crypto.subtle);

/** base64url (no padding) of bytes. */
export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0), left = b.length - i;
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (left > 1 ? B64[(n >> 6) & 63] : '') + (left > 2 ? B64[n & 63] : '');
  }
  return s;
}
/** bytes of a base64url string; null for anything malformed. */
export function b64uDec(s) {
  if (typeof s !== 'string' || !B64_RE.test(s) || s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor(s.length * 3 / 4));
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const c = [0, 1, 2, 3].map((j) => (i + j < s.length ? B64.indexOf(s[i + j]) : 0));
    const n = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3], left = s.length - i;
    out[o++] = (n >> 16) & 255;
    if (left > 2) out[o++] = (n >> 8) & 255;
    if (left > 3) out[o++] = n & 255;
  }
  return out;
}
export const hex = (bytes) => [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('');

/** n random bytes (crypto.getRandomValues). */
export function randomBytes(n) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}
export const newSalt = () => b64u(randomBytes(SALT_BYTES));
export const newNonce = () => b64u(randomBytes(NONCE_BYTES));

/** The password as hashed: Unicode NFC, at most PASSWORD_MAX characters. '' = no password. */
export const normPassword = (p) => (typeof p === 'string' ? p.normalize('NFC').slice(0, PASSWORD_MAX) : '');

/** Raw PBKDF2-HMAC-SHA-256 bytes (tests use it with the RFC vectors). */
export async function pbkdf2(passwordBytes, saltBytes, iterations, bytes = KEY_BYTES) {
  const base = await subtle().importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, base, bytes * 8);
  return new Uint8Array(bits);
}
/** Raw HMAC-SHA-256 bytes. */
export async function hmacSha256(keyBytes, dataBytes) {
  const k = await subtle().importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, dataBytes));
}

/** K from a password: base64url of PBKDF2-HMAC-SHA-256(NFC password, salt, it, 256 bits). salt: base64url. */
export async function deriveKey(password, salt, it = PBKDF2_ITER) {
  const s = b64uDec(salt);
  if (!s || !s.length) throw new Error('crypto: bad salt');
  return b64u(await pbkdf2(enc.encode(normPassword(password)), s, it));
}

/** A new lock for the world save: { salt, key, it }. An empty password gives null (no lock). */
export async function makeLock(password, it = PBKDF2_ITER) {
  if (!normPassword(password)) return null;
  const salt = newSalt();
  return { salt, key: await deriveKey(password, salt, it), it };
}

/** A lock as stored / received: { salt, key, it } with the right sizes, else null. withKey false: only the public part { salt, it } (what a guest gets). */
export function cleanLock(o, withKey = true) {
  if (!o || typeof o !== 'object') return null;
  const salt = b64uDec(o.salt), it = o.it;
  if (!salt || salt.length !== SALT_BYTES || !Number.isInteger(it) || it < IT_MIN || it > IT_MAX) return null;
  if (!withKey) return { salt: o.salt, it };
  const key = b64uDec(o.key);
  if (!key || key.length !== KEY_BYTES) return null;
  return { salt: o.salt, key: o.key, it };
}

/** The guest's answer to a challenge: base64url HMAC-SHA-256(K, nonce ‖ guestKey). The nonce has a fixed length, so the join is unambiguous. */
export async function makeProof(key, nonce, guestKey) {
  const k = b64uDec(key);
  if (!k || k.length !== KEY_BYTES) throw new Error('crypto: bad key');
  return b64u(await hmacSha256(k, enc.encode(String(nonce) + String(guestKey))));
}

/** Constant-time string equality (same length strings). */
export function sameString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** The host's check of a proof: true only for HMAC(K, nonce ‖ guestKey) with the host's K. Malformed input is false, never a throw. */
export async function verifyProof(key, nonce, guestKey, proof) {
  if (typeof proof !== 'string' || proof.length !== 43 || typeof nonce !== 'string' || typeof guestKey !== 'string') return false;
  try { return sameString(await makeProof(key, nonce, guestKey), proof); } catch (e) { return false; }
}
