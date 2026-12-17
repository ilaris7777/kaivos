// Multiplayer world persistence (M3, local): a multiplayer world is a save slot of its own kind ('mp') on the HOST's machine. Pure and DOM-free.
//
// Blob of an mp slot (save.js writes it): { v, kind: 'mp', party: { [guestKey]: { name, player, backpack } }, cash: [cash log entries], state, mineDelta }.
//  - state / mineDelta: exactly the single-player shape (the host's own player is state.player / state.backpack).
//  - party: every guest who has played in this world, keyed by the guest's stable key (a random id the guest's browser keeps in localStorage and
//    sends in hello). The name is display only. A slice holds the per-player keys of state.player (hotbar, sel, upgrades, owned, gadgets, steps)
//    and the backpack; the team-wide keys (beacons, relics, gear, elevator: party.js SHARED_PLAYER_KEYS) are never saved in a slice.
//  - cash: the team cash log (shared/cashLog.js), the last 100 purchases.
//  - lobby (optional, since the network step; no SAVE_VERSION bump: a blob without it is a world with no password, 4 players, offline):
//    { code: the game code ('ABC234', reused while free), lock: { salt, key, it } | null (net/crypto.js: the PBKDF2-derived key, never the password),
//      max: 2..4 players with the host, online: true when the world was last hosted on the internet (hosting it again opens it online at once) }.
// Single-player slots never carry these fields, and an mp slot is never opened as a single-player game (main.js): the two never mix.
import { migrate } from './migrate.js';
import { SHARED_PLAYER_KEYS } from './party.js';
import { sanitizeCashLog } from './cashLog.js';
import { cleanLock } from '../net/crypto.js';
import { normalizeCode } from '../net/gameCode.js';

export const MP_KIND = 'mp';
export const PARTY_MAX = 32;                              // guests remembered per world (a key beyond this is not saved: the oldest stay)
export const GUEST_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const GUEST_KEY_STORE = 'kaivos:guestKey';         // localStorage key of a guest browser's own key

/** A guest key as received (hello) or stored: the key itself when it is well-formed, else null. */
export const cleanGuestKey = (k) => (typeof k === 'string' && GUEST_KEY_RE.test(k) ? k : null);
/** A fresh random guest key (22 url-safe characters). rand(): bytes source for tests; default crypto.getRandomValues. */
export function newGuestKey(rand = null) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = new Uint8Array(22);
  if (rand) for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(rand() * 256) & 255;
  else if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let s = ''; for (const b of bytes) s += A[b & 63];
  return s;
}
/** The guest key of this browser: read from `store` (localStorage-like), created and kept on first use. `suffix` lets extra dev tabs of one browser be other guests. */
export function guestKeyFrom(store, suffix = '') {
  const k = GUEST_KEY_STORE + (suffix ? ':' + String(suffix).replace(/[^A-Za-z0-9]/g, '').slice(0, 8) : '');
  let key = null;
  try { key = cleanGuestKey(store && store.getItem(k)); } catch (e) { key = null; }
  if (!key) { key = newGuestKey(); try { if (store) store.setItem(k, key); } catch (e) { /* private mode: a key for this session only */ } }
  return key;
}

const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, 16).trim() : '');   // = net/protocol.js cleanName
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const perPlayer = (pl) => { const o = {}; if (isObj(pl)) for (const k of Object.keys(pl)) if (!SHARED_PLAYER_KEYS.includes(k)) o[k] = pl[k]; return o; };

/** The party as saved: { key: { name, player (per-player keys only), backpack } }. `party` is a Map(key -> { name, player, backpack }) of live slices. */
export function partyToSave(party) {
  const out = {};
  if (!party) return out;
  for (const [key, s] of party) {
    if (!cleanGuestKey(key) || !s || !isObj(s.player) || !isObj(s.backpack)) continue;
    if (Object.keys(out).length >= PARTY_MAX) break;
    out[key] = { name: cleanName(s.name) || 'Vieras', player: perPlayer(s.player), backpack: s.backpack };
  }
  return out;
}

/**
 * Read a saved party back: Map(key -> { name, player, backpack }). Each slice is validated exactly like the host's own player and backpack: it is put into a
 * copy of the world's (unmigrated) state in place of the host's per-player keys and run through migrate() (the same migrations, sanitizers and caps), then
 * taken back out. Junk keys, junk entries and anything past PARTY_MAX are dropped. rawState: the blob's state BEFORE migration (a JSON string or an object
 * that is not changed), v: the blob's version.
 */
export function sanitizeParty(raw, rawState, v) {
  const out = new Map();
  if (!isObj(raw)) return out;
  const base = typeof rawState === 'string' ? rawState : JSON.stringify(rawState || {});
  for (const key of Object.keys(raw)) {
    if (out.size >= PARTY_MAX) break;
    const e = raw[key];
    if (!cleanGuestKey(key) || !isObj(e) || !isObj(e.player)) continue;
    try {
      const st = JSON.parse(base);
      const team = {}; if (isObj(st.player)) for (const k of SHARED_PLAYER_KEYS) if (st.player[k] !== undefined) team[k] = st.player[k];
      st.player = { ...JSON.parse(JSON.stringify(perPlayer(e.player))), ...team };
      st.backpack = isObj(e.backpack) ? JSON.parse(JSON.stringify(e.backpack)) : { items: {} };
      const m = migrate({ v, state: st });
      out.set(key, { name: cleanName(e.name) || 'Vieras', player: perPlayer(m.player), backpack: m.backpack });
    } catch (err) { /* a slice that does not load is dropped: that guest starts fresh */ }
  }
  return out;
}

/** A world's lobby settings, cleaned (anything malformed falls back to the default: no code yet, no password, 4 players, offline). */
export function cleanLobby(o) {
  const src = isObj(o) ? o : {};
  const max = Number.isInteger(src.max) && src.max >= 2 && src.max <= 4 ? src.max : 4;
  return { code: normalizeCode(src.code), lock: cleanLock(src.lock), max, online: src.online === true };
}

/** The mp extras of a parsed blob: { party: Map, cash: [], lobby } (empty for a single-player blob). rawState as for sanitizeParty. */
export function readMpExtras(saved, rawState) {
  if (!saved || saved.kind !== MP_KIND) return { party: new Map(), cash: [], lobby: cleanLobby(null) };
  return { party: sanitizeParty(saved.party, rawState, saved.v | 0 || 1), cash: sanitizeCashLog(saved.cash), lobby: cleanLobby(saved.lobby) };
}

/** A single-player blob (string) -> the blob of a NEW multiplayer world: the same state and mine, kind 'mp', nobody in the party yet, an empty cash log. */
export function mpBlobFrom(raw) {
  const saved = JSON.parse(raw);
  if (!isObj(saved) || !isObj(saved.state)) throw new Error('bad save');
  if (saved.kind === MP_KIND) throw new Error('already mp');
  return JSON.stringify({ v: saved.v, kind: MP_KIND, party: {}, cash: [], state: saved.state, mineDelta: saved.mineDelta || { chunks: {} } });
}
