// Multiplayer sync protocol (M2/M4/M5): message types, versions, limits and the validators for everything a peer sends. DOM-free.
// Spec: docs/moninpeli-rakenne.md ("Protocol"). Every received field is untrusted: numbers are checked finite and clamped, strings capped, arrays bounded.
import { SAVE_VERSION } from '../shared/state.js';
import { GEN_VERSION } from '../mine/model/gen.js';
import { CH } from '../mine/model/sand.js';
import { rleEnc, rleDec } from '../mine/model/mine.js';
import { b64enc, b64dec } from '../mine/model/b64.js';

export const PROTO = 1;                 // wire format version (bump on any incompatible message change)
export const APP_VERSION = '0.43';      // the release; joining needs the same app, save and generator versions
export const VERSIONS = Object.freeze({ proto: PROTO, app: APP_VERSION, save: SAVE_VERSION, gen: GEN_VERSION });
export const MAX_PLAYERS = 4;           // host included
export const MIN_PLAYERS = 2;           // the smallest player cap a host can set
export const AUTH_PER_MIN = 5;          // password proofs checked per peer a minute (more -> refuse 'tooMany')
export const AUTH_ALL_PER_MIN = 30;     // ... and from all peers together for keys the world does not know (a P2P guest can make up new peer ids); a key in the party is exempt
export const TICK_HZ = 60, FRAME_EVERY = 4;   // frames at 15 Hz
export const KV_EVERY = 30;             // shared-state versions checked every 0.5 s
export const FOG_EVERY = 60;            // the fog mask every 1 s
export const GUEST_MAX_BYTES = 64 * 1024;     // a guest message over this is refused by the host
export const MAX_AIM = 64;              // cells from the chest: an aim farther out is pulled in (every tool's own reach is shorter; the hook's longest is 56)
export const INPUT_REDUNDANCY = 12;     // a guest re-sends its last unacknowledged inputs (up to this many) in every input message
export const JITTER_MAX = 8;            // the host keeps at most this many queued inputs per guest (older ones merge away)
export const GUEST_TIMEOUT_MS = 20000;  // a silent guest is dropped (told with kick { reason: 'timeout' }: it re-joins at once if it is still there)
export const JOIN_DEADLINE_MS = 10000;  // a connected peer that has not joined in this long is disconnected (frees the carrier's connection slot)
export const REPLACE_SILENT_MS = 2000;  // a rejoin with a key in use replaces the old connection when that one has been silent this long (or is in its grace)
export const REWELCOME_MS = 2000, REWELCOME_MAX_MS = 16000;   // a joined guest asking for the world again: re-welcomed at most this often, backing off
export const PAGE_CHARS = 256 * 1024;   // a welcome whose terrain delta is bigger is sent in pages ('wd') after a small welcome
export const HOST_TIMEOUT_MS = 10000;   // a guest whose host is silent this long gives up ("Isäntä poistui")
export const RATE = Object.freeze({ msgPerS: 60, msgBurst: 120, actPerS: 6, actBurst: 12, floodKick: 600 });

/** Host -> guest: hello reply 'welcome' | 'refuse', 'f' (frame), 'kv' (one shared key), 'me' (the guest's own slice), 'ck' (full chunks), 'res' (action result),
 *  'wd' (one page of a big welcome's terrain delta: ep, i, n, c chunks), 'auth' (the password challenge: n nonce, salt, it), 'toast', 'ping' (a hex ping), 'note' (a host-only flow's countdown: k kind, s seconds left, -1 = cancelled), 'reset' (new mine / level: rejoin), 'bye' (host left), 'kick'. Guest -> host: 'hello', 'in' (inputs), 'act' (action), 'bye'. */
export const HOST_MSG = new Set(['welcome', 'wd', 'refuse', 'auth', 'f', 'kv', 'me', 'ck', 'res', 'toast', 'ping', 'note', 'reset', 'bye', 'kick']);
export const GUEST_MSG = new Set(['hello', 'in', 'act', 'bye']);

/** Why a hello was refused (shown as t('net.refuse.' + reason)). */
export const REFUSE = Object.freeze(['version', 'full', 'kicked', 'closed', 'name', 'key', 'inUse', 'password', 'needPassword', 'tooMany', 'badAuth', 'insecure', 'rejoin']);

/** Compare a hello's versions with ours: null when they match, else the first mismatching field. */
export function versionMismatch(v) {
  if (!v || typeof v !== 'object') return 'proto';
  for (const k of ['proto', 'app', 'save', 'gen']) if (v[k] !== VERSIONS[k]) return k;
  return null;
}

// ---- small validators
export const num = (v, lo, hi, def = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);
export const int = (v, lo, hi, def = null) => (Number.isInteger(v) && v >= lo && v <= hi ? v : def);
export const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '');
/** A display name: plain text, 1-16 characters (shown with textContent only). Control, line-separator and format characters (\p{Cf}: bidi overrides,
 *  zero-width joiners / spaces) are stripped, so two names that look the same are the same string. = shared/mpWorld.js cleanName. */
export const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Cf}/gu, '').slice(0, 16).trim() : '');
/** The comparable form of a name (case and Unicode normalisation folded): two names with the same fold are taken as the same name. */
export const nameFold = (v) => cleanName(v).normalize('NFKC').toLocaleLowerCase('fi').replace(/\s+/g, ' ');
/**
 * A guest's name made unique: a name that folds like one in `taken` (the host's own name, 'Isäntä', the other players) gets a number: 'Aino 2', 'Aino 3', ...
 * (the base is shortened to keep 16 characters).
 */
export function uniqueName(name, taken) {
  const set = new Set([...taken].map(nameFold));
  if (!set.has(nameFold(name))) return name;
  for (let i = 2; i < 100; i++) {
    const suf = ' ' + i, cand = name.slice(0, 16 - suf.length).trim() + suf;
    if (!set.has(nameFold(cand))) return cand;
  }
  return name.slice(0, 12) + ' ' + Math.floor(Math.random() * 900 + 100);
}
const pt = (v) => (v && typeof v === 'object' && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: v.x, y: v.y } : null);

/** The input fields a guest may send for one tick (world-cell aim; everything else is booleans or an axis). */
const BOOL_IN = ['jump', 'jumpKey', 'crouch', 'jumpHeld', 'use', 'precise', 'hook', 'hookRelease', 'scan', 'tap'];
/** Edge fields: a repeated (missing) input must not repeat them. */
export const EDGE_IN = ['jump', 'jumpKey', 'hook', 'hookRelease', 'scan', 'tap'];
/** Sanitise one received tick input. Returns a fresh object the model can take. */
export function cleanInput(raw, hotbarLen = 10) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const o = { moveX: num(r.moveX, -1, 1), moveY: num(r.moveY, -1, 1), aim: pt(r.aim), tapAim: pt(r.tapAim), hotbar: int(r.hotbar, 0, hotbarLen - 1), touch: false };
  for (const k of BOOL_IN) o[k] = r[k] === true;
  return o;
}
/** Compact wire form of an input (what a guest sends): defaults left out, aim rounded to 1/100 cell. */
export function packInput(i) {
  const o = {};
  if (i.moveX) o.moveX = Math.round(i.moveX * 1000) / 1000;
  if (i.moveY) o.moveY = Math.round(i.moveY * 1000) / 1000;
  if (i.aim) o.aim = { x: Math.round(i.aim.x * 100) / 100, y: Math.round(i.aim.y * 100) / 100 };
  if (i.tapAim) o.tapAim = { x: Math.round(i.tapAim.x * 100) / 100, y: Math.round(i.tapAim.y * 100) / 100 };
  if (i.hotbar != null) o.hotbar = i.hotbar;
  for (const k of BOOL_IN) if (i[k]) o[k] = true;
  return o;
}
/** Pull an aim point in to MAX_AIM cells from the body's chest. Returns { aim, far }. */
export function clampAim(aim, p) {
  if (!aim) return { aim, far: false };
  const ox = p.x, oy = p.y - 5, dx = aim.x - ox, dy = aim.y - oy, d = Math.hypot(dx, dy);
  if (d <= MAX_AIM) return { aim, far: false };
  return { aim: { x: ox + dx * MAX_AIM / d, y: oy + dy * MAX_AIM / d }, far: true };
}

// ---- terrain on the wire
const N = CH * CH;
/** Read one chunk (mat + den + build, 3 x 1024 bytes, cells past the mine edge are 0) as 'r:' + base64(RLE). */
export function encodeChunk(mine, k) {
  const buf = new Uint8Array(N * 3), x0 = (k % mine.cx) * CH, y0 = ((k / mine.cx) | 0) * CH;
  for (let ly = 0; ly < CH && y0 + ly < mine.h; ly++) for (let lx = 0; lx < CH && x0 + lx < mine.w; lx++) {
    const i = (y0 + ly) * mine.w + x0 + lx, o = ly * CH + lx;
    buf[o] = mine.mat[i]; buf[N + o] = mine.den[i]; buf[2 * N + o] = mine.build[i];
  }
  return 'r:' + b64enc(rleEnc(buf));
}
/** Decode a chunk string from the wire: the 3072-byte buffer, or null when it is malformed. */
export function decodeChunk(s) {
  if (typeof s !== 'string' || !s.startsWith('r:') || s.length > 9000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s.slice(2)) || (s.length - 2) % 4) return null;
  const rle = b64dec(s.slice(2));
  if (rle.length % 2) return null;
  let n = 0; for (let i = 0; i < rle.length; i += 2) { if (!rle[i]) return null; n += rle[i]; }
  return n === N * 3 ? rleDec(rle, N * 3) : null;
}
/** Write a decoded chunk buffer into the mine (cells inside the mine only). */
export function writeChunk(mine, k, buf) {
  const x0 = (k % mine.cx) * CH, y0 = ((k / mine.cx) | 0) * CH;
  for (let ly = 0; ly < CH && y0 + ly < mine.h; ly++) for (let lx = 0; lx < CH && x0 + lx < mine.w; lx++) {
    const i = (y0 + ly) * mine.w + x0 + lx, o = ly * CH + lx;
    mine.mat[i] = buf[o]; mine.den[i] = buf[N + o]; mine.build[i] = buf[2 * N + o];
  }
}
/** Cell list of one chunk: [local index lo, hi, mat, den, build] per cell, base64. */
export function encodeCells(list) { return b64enc(Uint8Array.from(list)); }
/** Decode a cell list: [[local, mat, den, build], ...] or null when malformed (at most a whole chunk). */
export function decodeCells(s) {
  if (typeof s !== 'string' || s.length > 7000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) return null;
  const b = b64dec(s);
  if (b.length % 5) return null;
  const out = [];
  for (let i = 0; i < b.length; i += 5) { const o = b[i] | (b[i + 1] << 8); if (o >= N) return null; out.push(o, b[i + 2], b[i + 3], b[i + 4]); }
  return out;
}
/** Mark a written chunk for the save delta and the renderer (its neighbours need a fresh outline). */
export function markChunk(mine, k) {
  mine.changed[k] = 1;
  const cx = k % mine.cx, cy = (k / mine.cx) | 0;
  for (let y = Math.max(0, cy - 1); y <= Math.min(mine.cy - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(mine.cx - 1, cx + 1); x++) mine.dirtyChunk[y * mine.cx + x] = 1;
}

// ---- player snapshots: [id, x, y, vx, vy, facing, flags, swing, aimAng, stun, item, hook?, energy?]
const F = { ground: 1, climb: 2, hold: 4, use: 8, jam: 16, sputter: 32 };
const r3 = (v) => Math.round((v || 0) * 1000) / 1000;
export function packBody(p, item, lastUse) {
  const fl = (p.onGround ? F.ground : 0) | (p.climbing ? F.climb : 0) | (p.holding ? F.hold : 0) | (lastUse ? F.use : 0) | (p.jam ? F.jam : 0) | (p.sputter ? F.sputter : 0);
  const s = [p.id, r3(p.x), r3(p.y), r3(p.vx), r3(p.vy), p.facing < 0 ? -1 : 1, fl, r3(p.swing), r3(p.aimAng), r3(p.stun), item || null];
  s.push(p.hook ? [r3(p.hook.ax), r3(p.hook.ay), r3(p.hook.len)] : 0);
  s.push((p.heat || 0) > 0 || (p.air != null && p.air < 1) ? [r3(p.heat), r3(p.air == null ? 1 : p.air)] : 0);
  return s;
}
/** Parse a snapshot array: an object, or null when malformed. */
export function unpackBody(a, w, h) {
  if (!Array.isArray(a) || a.length < 11 || typeof a[0] !== 'string' || a[0].length > 24) return null;
  const x = num(a[1], -4, w + 4, NaN), y = num(a[2], -64, h + 4, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const fl = int(a[6], 0, 255, 0), hk = Array.isArray(a[11]) && a[11].length === 3 && a[11].every(Number.isFinite) ? { ax: a[11][0], ay: a[11][1], len: Math.max(0, a[11][2]) } : null;
  const en = Array.isArray(a[12]) && a[12].length === 2 && a[12].every(Number.isFinite) ? a[12] : null;
  return { id: a[0], x, y, vx: num(a[3], -200, 200), vy: num(a[4], -200, 200), facing: a[5] < 0 ? -1 : 1, onGround: !!(fl & F.ground), climbing: !!(fl & F.climb), holding: !!(fl & F.hold),
    lastUse: !!(fl & F.use), jam: !!(fl & F.jam), sputter: !!(fl & F.sputter), swing: num(a[7], 0, 5), aimAng: num(a[8], -4, 4), stun: num(a[9], 0, 10), item: typeof a[10] === 'string' ? a[10].slice(0, 20) : null,
    hook: hk, heat: en ? num(en[0], 0, 2) : 0, air: en ? num(en[1], 0, 1) : 1 };
}
