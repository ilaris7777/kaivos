// Multiplayer host (M2/M4/M5): the authoritative side. DOM-free; talks only through a transport (js/net/transport.js).
//
// The host runs the one real simulation: updateMine(mine, state, Map(playerId -> input)) with its own input and each guest's queued input, at the
// fixed 60 Hz step. Guests send inputs (sequence-numbered, redundant) and actions; the host checks them (versions, rates, parameters, aim distance,
// where the player stands; the model itself enforces reach, cooldowns, tool ownership and money) and answers with:
//  - frames at 15 Hz: player snapshots, the last input each guest's body has consumed, changed cells per chunk (absolute values with chunk versions),
//    a few full chunks re-sent after a change (drops heal), a rotating window of chunk versions (a guest that missed something asks for the chunk),
//    the versions of the shared state keys and of each guest's own slice, the elevator cabin and the live charges;
//  - 'kv' / 'me' / 'ck' replies to what a guest asks for (a key or chunk it is behind on), 'res' for actions, 'toast' for the guest's own messages.
// See docs/moninpeli-rakenne.md (Protocol) for every message.
import { updateMine, getDelta } from '../mine/model/mine.js';
import { teleportToShop } from '../mine/model/mine.js';
import { addPlayer, removePlayer, playerIndex, localPlayer } from '../mine/model/players.js';
import { chargesDelta } from '../mine/model/blast.js';
import { encodeFog } from '../mine/model/fog.js';
import { playerCtx, addPartyMember, removePartyMember, HOST_ID, SHARED_PLAYER_KEYS } from '../shared/party.js';
import { enableCashLog, cashLog } from '../shared/cashLog.js';
import { cleanGuestKey, trimParty } from '../shared/mpWorld.js';
import { bus } from '../shared/bus.js';
import { CH } from '../mine/model/sand.js';
import { runAction } from './actions.js';
import { cleanLock, newNonce, verifyProof } from './crypto.js';
import {
  VERSIONS, MAX_PLAYERS, MIN_PLAYERS, AUTH_PER_MIN, AUTH_ALL_PER_MIN, FRAME_EVERY, KV_EVERY, FOG_EVERY, GUEST_MAX_BYTES, JITTER_MAX, GUEST_TIMEOUT_MS, RATE, EDGE_IN,
  JOIN_DEADLINE_MS, REPLACE_SILENT_MS, REWELCOME_MS, REWELCOME_MAX_MS, PAGE_CHARS,
  versionMismatch, cleanInput, clampAim, cleanName, uniqueName, int, str, encodeChunk, encodeCells, packBody,
} from './protocol.js';

/** Top-level state keys that are never synced (per player, device-local or a pure clock). */
const NOT_SHARED = new Set(['player', 'backpack', 'settings', 'scene', 'stats']);
const IDLE = Object.freeze({ moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null });
const RESEND_FIRST = 30, RESEND_NEXT = 90;   // ticks after a change: full chunk re-sends (0.5 s, then 1.5 s later)
const WINDOW = 32;                            // chunk versions per frame (the rotating check)
const MAX_FULL_PER_FRAME = 6, MAX_ASK_PER_FRAME = 8, MAX_KV_PER_FRAME = 4;

/** The shared keys a guest gets: every top-level state key but NOT_SHARED, plus the team's parts of state.player, the cash log, trees, fog and names. */
function sharedValues(state, mine, roster, fog) {
  const out = {};
  for (const k of Object.keys(state)) {
    if (NOT_SHARED.has(k)) continue;
    out[k] = k === 'mine' && state.mine ? { ...state.mine, elevator: null } : state[k];   // the cabin moves every tick: it rides in the frames
  }
  const team = {};
  for (const k of SHARED_PLAYER_KEYS) if (state.player[k] !== undefined) team[k] = state.player[k];
  out.team = team;
  out.cash = cashLog(state) || [];
  out.trees = mine.trees.map((t) => (t.gone ? 2 : t.cut ? 1 : 0));
  out.roster = roster;
  out.where = { scene: state.scene === 'map' ? 'map' : 'mine', level: state.level && typeof state.level.kind === 'string' ? state.level.kind : null };   // where the host is (the guests' panel: "Isäntä on kartalla")
  if (fog !== undefined) out.fog = fog;
  return out;
}
/** A guest's own slice on the wire: hotbar, upgrades, tools, gadgets, exposure gear ... and the backpack (not the selection, which the guest drives). */
function meValue(ctx) {
  const pl = {};
  for (const k of Object.keys(ctx.player)) if (k !== 'sel' && !SHARED_PLAYER_KEYS.includes(k)) pl[k] = ctx.player[k];
  return { player: pl, backpack: ctx.backpack };
}

/**
 * Start hosting. opts: transport, getState(), getMine() (the live objects: a new mine or a level is noticed and every guest re-joins it),
 * name (the host's display name), now() (ms clock for timeouts and rates), versions (tests), onEvent(type, data) for the UI:
 * 'join' { pid, name, back }, 'leave' { pid, name, reason }, 'ping' { pid, name, q, r }, 'reject' { pid, reason }, 'countdown' { kind, left }.
 * party: Map(guestKey -> { name, player, backpack }), the world's saved guests (M3, shared/mpWorld.js). The host keeps it current: a joining guest whose
 * key is in it gets that slice back (backpack, tools, upgrades), a new key gets a fresh slice and an entry; the entries are the live slices, so saving
 * the map (partyToSave) always writes what the guests have now. Default: an empty map (the world keeps no guests).
 * lock: { salt, key, it } (js/net/crypto.js makeLock) = the world's password: a new guest must answer the challenge 'auth' { n, salt, it } with
 * hello { ..., n, proof: HMAC(K, n ‖ key) } before it is admitted (wrong -> refuse 'password'; at most AUTH_PER_MIN tries a minute per peer, AUTH_ALL_PER_MIN
 * for keys the world does not know -> 'tooMany'). null / missing = no password. maxPlayers: 2..4 with the host (default 4). Both can change while hosting
 * (setLock, setMaxPlayers). A kicked guest's KEY is banned for the session (banned()); a new password keeps out one who makes up a new key.
 * pageChars: a welcome whose terrain delta is longer goes in pages (tests shrink it). joinDeadlineMs: a connected peer that has not joined in this long
 * is disconnected (default JOIN_DEADLINE_MS).
 */
export function createHost(opts) {
  const tr = opts.transport, now = opts.now || (() => Date.now()), versions = opts.versions || VERSIONS, emit = opts.onEvent || (() => {});
  const hostName = cleanName(opts.name) || 'Isäntä', pageChars = opts.pageChars || PAGE_CHARS, joinDeadline = opts.joinDeadlineMs || JOIN_DEADLINE_MS;
  const guests = new Map();        // peerId -> guest record
  const buckets = new Map();       // peerId -> rate bucket (also for peers that have not joined; pruned when they leave or go quiet)
  const kicked = new Set(), party = opts.party instanceof Map ? opts.party : new Map();   // party: guest key -> slice (the world's guests; a rejoin with the same key gets its slice back)
  const banned = new Set(Array.isArray(opts.banned) ? opts.banned.map(cleanGuestKey).filter(Boolean) : []);   // guest keys kicked this session
  const waiting = new Map();       // peer -> when it connected (or left the game): one that has not joined within JOIN_DEADLINE_MS is disconnected
  const hinted = new Map();        // peer -> when it was last told to re-join (an input / action from a peer the host does not know)
  const stats = { frames: 0, rejected: {}, inputs: 0, dropped: 0 };
  const kv = new Map();            // key -> { v, json }
  let tick = 0, seq = 0, ep = 1, closed = false;
  let cur = null;                  // { mine, mat, den, build (shadows), ver (chunk versions), due, left (re-sends), sweep, win }
  let lastEl = '', lastCh = '';
  let cd = null;                   // a running countdown { kind, end (tick), left (last whole second sent), fn }
  let lock = cleanLock(opts.lock), maxPlayers = clampPlayers(opts.maxPlayers);
  const authed = new Set();        // peers that passed the password check (until they leave)
  const nonces = new Map();        // peer -> { n, at }: the open challenge (used once)
  const tries = new Map();         // peer -> [times of proof checks in the last minute]
  const verifying = new Set();
  let allTries = [];
  const offs = [];

  const reject = (g, reason) => { stats.rejected[reason] = (stats.rejected[reason] || 0) + 1; if (g) emit('reject', { pid: g.pid, reason }); };
  const send = (to, m) => { try { tr.send(to, m); } catch (e) { console.error(e); } };
  const refuseTo = (peer, m) => { send(peer, { t: 'refuse', ...m }); if (tr.disconnect) tr.disconnect(peer); };   // a real carrier also frees the connection slot
  const roster = () => [[HOST_ID, hostName], ...[...guests.values()].map((g) => [g.pid, g.name])];

  // ---- terrain bookkeeping for the current mine
  function adopt(mine) {
    const n = mine.cx * mine.cy;
    cur = { mine, mat: mine.mat.slice(), den: mine.den.slice(), build: mine.build.slice(), ver: new Uint32Array(n), due: new Int32Array(n).fill(-1), left: new Uint8Array(n), sweep: 0, win: 0 };
    mine.netDirty = new Uint8Array(n);
  }
  function diffChunk(k, cells, full) {
    const m = cur.mine, x0 = (k % m.cx) * CH, y0 = ((k / m.cx) | 0) * CH, list = [];
    for (let ly = 0; ly < CH && y0 + ly < m.h; ly++) for (let lx = 0; lx < CH && x0 + lx < m.w; lx++) {
      const i = (y0 + ly) * m.w + x0 + lx;
      if (m.mat[i] !== cur.mat[i] || m.den[i] !== cur.den[i] || m.build[i] !== cur.build[i]) {
        const o = ly * CH + lx;
        list.push(o & 255, o >> 8, m.mat[i], m.den[i], m.build[i]);
        cur.mat[i] = m.mat[i]; cur.den[i] = m.den[i]; cur.build[i] = m.build[i];
      }
    }
    if (!list.length) return;
    const pv = cur.ver[k]; cur.ver[k] = seq;
    if (list.length > 400 * 5) full.push([k, seq, encodeChunk(m, k)]);   // most of the chunk changed (a blast): the whole chunk is shorter
    else cells.push([k, pv, seq, encodeCells(list)]);
    cur.left[k] = 2; if (cur.due[k] < 0) cur.due[k] = tick + RESEND_FIRST;
  }

  // ---- shared state versions
  function nameCash(st) {          // the buyer's name on each new cash log entry (ids are per session; a saved world keeps the names)
    const log = cashLog(st); if (!log) return;
    for (const e of log) if (e.n === undefined) { const r = roster().find((x) => x[0] === e.by); e.n = r ? r[1] : ''; }
  }
  function refreshKv(withFog) {
    const st = opts.getState();
    nameCash(st);
    const vals = sharedValues(st, cur.mine, roster(), withFog ? encodeFog(cur.mine) : undefined), out = {};
    for (const [k, val] of Object.entries(vals)) {
      const json = JSON.stringify(val === undefined ? null : val), e = kv.get(k);
      if (!e) kv.set(k, { v: 1, json });
      else if (e.json !== json) { e.v++; e.json = json; out[k] = e; }
    }
    for (const g of guests.values()) {
      const json = JSON.stringify(meValue(playerCtx(st, g.pid)));
      if (json !== g.meJson) { g.meJson = json; g.meV++; send(g.peer, { t: 'me', ep, v: g.meV, d: JSON.parse(json) }); }
    }
    for (const [k, e] of Object.entries(out)) send('*', { t: 'kv', ep, k, v: e.v, d: JSON.parse(e.json) });
  }
  const kvVersions = () => { const o = {}; for (const [k, e] of kv) o[k] = e.v; return o; };

  // ---- guests
  function bucket(peer) {
    let b = buckets.get(peer);
    if (!b) { b = { m: RATE.msgBurst, a: RATE.actBurst, t: now(), over: 0 }; buckets.set(peer, b); }
    const t = now(), dt = Math.max(0, (t - b.t) / 1000); b.t = t;
    b.m = Math.min(RATE.msgBurst, b.m + dt * RATE.msgPerS); b.a = Math.min(RATE.actBurst, b.a + dt * RATE.actPerS);
    return b;
  }
  function freePid() { for (let i = 1; i < 16; i++) { const id = 'g' + i; if (![...guests.values()].some((g) => g.pid === id)) return id; } return null; }
  function welcome(g) {
    // First the pending changes go out as a frame: afterwards the host's shadow equals the live terrain, so the welcome's delta (live) and its chunk
    // versions agree. (Without this a cell that changed after the last frame and then changed back to the shadow's value was never sent to the new guest.)
    if (cur.mine.netDirty && cur.mine.netDirty.some((x) => x)) sendFrame();
    const st = opts.getState(), m = cur.mine;
    refreshKv(true);
    const kvAll = {}; for (const [k, e] of kv) kvAll[k] = { v: e.v, d: JSON.parse(e.json) };
    const cv = {}; for (let k = 0; k < cur.ver.length; k++) if (cur.ver[k]) cv[k] = cur.ver[k];
    g.meJson = JSON.stringify(meValue(playerCtx(st, g.pid))); g.meV++;
    const delta = getDelta(m), pages = pageDelta(delta.chunks);
    if (pages.length > 1) delta.chunks = {};        // a big (deep, well-dug) mine: the chunks follow in pages, so no single message nears the size cap
    send(g.peer, { t: 'welcome', ep, pid: g.pid, seq, tick, host: hostName, args: m.createArgs || null, delta, cv, kv: kvAll, me: { v: g.meV, d: JSON.parse(g.meJson) },
      p: bodies(), el: st.mine && st.mine.elevator ? st.mine.elevator : null, acked: g.consumed, dp: pages.length > 1 ? pages.length : undefined });
    if (pages.length > 1) pages.forEach((c, i) => send(g.peer, { t: 'wd', ep, i, n: pages.length, c }));
  }
  /** The delta's chunks split into pages of about pageChars characters each (one page when it is small). */
  function pageDelta(chunks) {
    const pages = [{}]; let len = 0;
    for (const [k, v] of Object.entries(chunks)) {
      const n = k.length + v.length + 6;
      if (len + n > pageChars && len > 0) { pages.push({}); len = 0; }
      pages[pages.length - 1][k] = v; len += n;
    }
    return pages;
  }
  function placeBody(g) {
    const m = cur.mine;
    if (playerIndex(m, g.pid) >= 0) return;
    const b = addPlayer(m, g.pid, localPlayer(m)); b.name = g.name;
    teleportToShop(m, b);
  }
  // ---- password (crypto.js): a challenge per peer, one proof check per challenge, rate-limited
  function challenge(peer) {
    let c = nonces.get(peer);
    if (!c || now() - c.at > 30000) { c = { n: newNonce(), at: now() }; nonces.set(peer, c); }
    send(peer, { t: 'auth', n: c.n, salt: lock.salt, it: lock.it });
  }
  function checkProof(peer, msg, key) {
    if (verifying.has(peer)) return;
    const c = nonces.get(peer);
    if (!c || msg.n !== c.n || typeof msg.proof !== 'string') { challenge(peer); return; }   // no open challenge for this answer (old, replayed, another peer's): a fresh one
    const t = now(), mine = (tries.get(peer) || []).filter((x) => t - x < 60000);
    allTries = allTries.filter((x) => t - x < 60000);
    const known = party.has(key);                   // a key that has played in this world is not held up by strangers' tries (only by its own, per peer)
    if (mine.length >= AUTH_PER_MIN || (!known && allTries.length >= AUTH_ALL_PER_MIN)) { reject(null, 'tooMany'); refuseTo(peer, { reason: 'tooMany' }); return; }
    mine.push(t); if (!known) allTries.push(t); tries.set(peer, mine);
    if (tries.size > 256) tries.delete(tries.keys().next().value);
    nonces.delete(peer);                            // used once: the same proof never passes again
    verifying.add(peer);
    const k = lock.key;
    verifyProof(k, c.n, key, msg.proof).then((ok) => {
      verifying.delete(peer);
      if (closed) return;
      if (ok && lock && lock.key === k) { authed.add(peer); join(peer, msg); }
      else { reject(null, 'password'); refuseTo(peer, { reason: 'password' }); }
    }, () => { verifying.delete(peer); });
  }

  function join(peer, msg) {
    if (!noticeMine()) return;                      // no mine yet (still loading): the guest says hello again
    const v = versionMismatch(msg.v);
    if (kicked.has(peer)) { refuseTo(peer, { reason: 'kicked' }); return; }
    if (v) { reject(null, 'version'); refuseTo(peer, { reason: 'version', field: v, host: versions }); return; }
    let g = guests.get(peer);
    if (!g) {
      const raw = cleanName(msg.name), key = cleanGuestKey(msg.key);
      if (!raw) { refuseTo(peer, { reason: 'name' }); return; }
      if (!key) { refuseTo(peer, { reason: 'key' }); return; }
      if (banned.has(key)) { reject(null, 'kicked'); refuseTo(peer, { reason: 'kicked' }); return; }
      const old = [...guests.values()].find((x) => x.key === key);
      const replace = !!old && (now() - old.heard > REPLACE_SILENT_MS || (tr.linkState && tr.linkState(old.peer) === 'grace'));   // the same player back on a new connection
      if (old && !replace) {                        // the old connection spoke lately: wait REPLACE_SILENT_MS (no answer: the newcomer says hello again) ...
        if (!old.contest) old.contest = now();
        if (now() - old.contest < REPLACE_SILENT_MS + 500) return;
        old.contest = 0; reject(null, 'inUse'); refuseTo(peer, { reason: 'inUse' }); return;   // ... it kept talking: the same browser in another tab, still playing
      }
      if (guests.size - (old ? 1 : 0) + 1 >= maxPlayers) { reject(null, 'full'); refuseTo(peer, { reason: 'full', max: maxPlayers }); return; }
      if (lock && !authed.has(peer)) { if (msg.proof === undefined) challenge(peer); else checkProof(peer, msg, key); return; }
      if (old) {                                    // only after the password check: a key alone never pushes anyone out
        send(old.peer, { t: 'kick', reason: 'replaced' }); leave(old.peer, 'replaced');
        if (tr.disconnect) tr.disconnect(old.peer);
      }
      const name = uniqueName(raw, [hostName, 'Isäntä', ...[...guests.values()].map((x) => x.name)]);
      const pid = freePid(), st = opts.getState(), saved = party.get(key);
      g = { peer, pid, key, name, q: [], lastSeq: 0, consumed: 0, last: IDLE, heard: now(), acts: new Map(), meJson: '', meV: 0, needC: new Set(), needK: new Set(), toastT: 0, toastN: 0, welcomedAt: -1e9, gap: REWELCOME_MS };
      guests.set(peer, g); waiting.delete(peer); hinted.delete(peer);
      const ctx = addPartyMember(st, pid, saved ? { player: saved.player, backpack: saved.backpack } : undefined);
      party.delete(key); party.set(key, { name, player: ctx.player, backpack: ctx.backpack });   // the live slice (re-inserted: the newest player last)
      trimParty(party, new Set([...guests.values()].map((x) => x.key)));   // the oldest absent guests (empty slices first) make room
      placeBody(g);
      emit('join', { pid, name, back: !!saved });
    } else {                                        // a joined guest asking again: it missed the welcome, or it is behind (a new world) or re-joining
      g.heard = now();
      if (msg.ep === ep) return;                    // it has this world already
      if (now() - g.welcomedAt < g.gap) return;    // at most every 2 s, backing off to 16 s (a big welcome is not sent again and again)
      g.gap = Math.min(REWELCOME_MAX_MS, g.gap * 2);
    }
    g.welcomedAt = now();
    welcome(g);
  }
  function leave(peer, reason) {
    authed.delete(peer); nonces.delete(peer); buckets.delete(peer);
    const g = guests.get(peer);
    if (!g) return;
    guests.delete(peer);
    if (reason === 'timeout') { send(peer, { t: 'kick', reason: 'timeout' }); waiting.set(peer, now()); }   // told, so a guest that is still there re-joins at once (not a ban)
    const st = opts.getState(), ctx = playerCtx(st, g.pid);
    party.set(g.key, { name: g.name, player: ctx.player, backpack: ctx.backpack });   // kept for the save and a rejoin
    removePartyMember(st, g.pid);
    if (cur) removePlayer(cur.mine, g.pid);
    emit('leave', { pid: g.pid, name: g.name, reason });
  }

  function onInputs(g, m) {
    if (m.ep !== ep || !Array.isArray(m.l) || m.l.length > 32) return;
    g.gap = REWELCOME_MS;                           // it has the world: a later re-welcome may come quickly again
    const s0 = int(m.s, 1, 2 ** 31);
    if (s0 == null) return;
    const hb = playerCtx(opts.getState(), g.pid).player.hotbar.length;
    for (let j = 0; j < m.l.length; j++) {
      const s = s0 + j;
      if (s <= g.lastSeq) continue;
      g.q.push({ s, inp: cleanInput(m.l[j], hb) }); g.lastSeq = s; stats.inputs++;
    }
    if (Array.isArray(m.nc)) for (const k of m.nc.slice(0, 64)) if (Number.isInteger(k) && k >= 0 && k < cur.ver.length) g.needC.add(k);
    if (Array.isArray(m.nk)) for (const k of m.nk.slice(0, 32)) if (typeof k === 'string' && (kv.has(k) || k === 'me')) g.needK.add(k);
  }
  function onAct(g, m, b) {
    const id = int(m.id, 1, 2 ** 31);
    if (id == null) return;
    if (g.acts.has(id)) { send(g.peer, { t: 'res', id, r: g.acts.get(id) }); return; }   // a re-sent request: the same answer, never run twice
    if (b.a < 1) { reject(g, 'rate'); return; }    // no answer: the guest retries a little later
    b.a -= 1;
    const name = str(m.a, 24), r = runAction(opts.getState(), cur.mine, g.pid, name, m.p);
    const res = JSON.parse(JSON.stringify(r, (k, v) => (v === Infinity ? null : v)));
    if (!res.ok) reject(g, res.reason || 'fail');
    g.acts.set(id, res);
    if (g.acts.size > 32) g.acts.delete(g.acts.keys().next().value);
    if (res.ok) refreshKv(false);                   // the changed slice / money / market go out BEFORE the answer, so the guest's screen redraws with them
    send(g.peer, { t: 'res', id, r: res });
    if (res.ok && name === 'ping') { send('*', { t: 'ping', by: g.pid, q: res.q, r: res.r }); emit('ping', { pid: g.pid, name: g.name, q: res.q, r: res.r }); }
  }
  offs.push(tr.onMessage((peer, m) => {
    if (closed || !m) return;
    const b = bucket(peer);
    if (b.m < 1) { b.over++; stats.dropped++; reject(guests.get(peer), 'rate'); if (b.over > RATE.floodKick && guests.has(peer)) kick(guests.get(peer).pid, 'flood'); return; }
    b.m -= 1;
    if (JSON.stringify(m).length > GUEST_MAX_BYTES) { reject(guests.get(peer), 'size'); return; }
    if (m.t === 'hello') { join(peer, m); return; }
    const g = guests.get(peer);
    if (!g) {                                       // not joined: an input or action from a peer we dropped (a timeout it missed) is told to re-join
      if ((m.t === 'in' || m.t === 'act') && !kicked.has(peer) && now() - (hinted.get(peer) || -1e9) > 1000) {
        hinted.set(peer, now()); if (hinted.size > 64) hinted.delete(hinted.keys().next().value);
        send(peer, { t: 'refuse', reason: 'rejoin' });
      }
      return;
    }
    g.heard = now();
    if (m.t === 'in') onInputs(g, m);
    else if (m.t === 'act') onAct(g, m, b);
    else if (m.t === 'bye') leave(peer, 'bye');
    else reject(g, 'bad');
  }));
  offs.push(tr.onPeer((peer, what) => {
    if (what === 'leave') { leave(peer, 'gone'); nonces.delete(peer); authed.delete(peer); buckets.delete(peer); waiting.delete(peer); hinted.delete(peer); tries.delete(peer); }
    else if (what === 'join' && !guests.has(peer)) waiting.set(peer, now());
  }));
  // a guest's own toasts (backpack full, too hard, ...) go to that guest
  offs.push(bus.on('toast', (p) => {
    const a = bus.actor;
    if (!a || a === HOST_ID || !p || typeof p.key !== 'string') return;
    for (const g of guests.values()) if (g.pid === a) {
      const t = now(); if (t - g.toastT > 1000) { g.toastT = t; g.toastN = 0; }
      if (++g.toastN <= 4) send(g.peer, { t: 'toast', key: p.key, vars: p.vars && typeof p.vars === 'object' ? p.vars : undefined });
    }
  }));

  function nextInput(g, body) {
    while (g.q.length > JITTER_MAX) { const a = g.q.shift(); for (const k of EDGE_IN) if (a.inp[k]) g.q[0].inp[k] = true; stats.dropped++; }
    if (g.q.length > 6) { const a = g.q.shift(); for (const k of EDGE_IN) if (a.inp[k]) g.q[0].inp[k] = true; }   // catching up: one input merged away per tick
    const e = g.q.shift();
    let inp;
    if (e) { g.consumed = e.s; g.last = e.inp; inp = e.inp; }
    else { inp = { ...g.last }; for (const k of EDGE_IN) inp[k] = false; }   // starved: the held keys go on, presses do not repeat
    if (body && (inp.aim || inp.tapAim)) {
      const a = clampAim(inp.aim, body), b2 = clampAim(inp.tapAim, body);
      if (a.far || b2.far) { reject(g, 'reach'); inp = { ...inp, aim: a.aim, tapAim: b2.aim }; }
    }
    return inp;
  }
  function bodies() {
    const st = opts.getState(), m = cur.mine;
    return m.players.map((p) => {
      const ctx = playerCtx(st, p.id), rt = p.rt && m.players[m.pi | 0] !== p ? p.rt : m;
      return packBody(p, ctx.player.hotbar[ctx.player.sel], !!rt.lastUse);
    });
  }

  function sendFrame() {
    seq++; stats.frames++;
    const m = cur.mine, st = opts.getState(), n = cur.ver.length, cells = [], full = [];
    const nd = m.netDirty;
    for (let k = 0; k < n; k++) if (nd[k]) { nd[k] = 0; diffChunk(k, cells, full); }
    for (let j = 0; j < 4; j++) { const k = cur.sweep; cur.sweep = (cur.sweep + 1) % n; diffChunk(k, cells, full); }   // a slow full sweep catches a write that bypassed touch()
    for (let k = 0; k < n && full.length < MAX_FULL_PER_FRAME; k++) {
      if (cur.due[k] < 0 || cur.due[k] > tick) continue;
      if (!full.some((f) => f[0] === k)) full.push([k, cur.ver[k], encodeChunk(m, k)]);
      cur.left[k] = Math.max(0, cur.left[k] - 1); cur.due[k] = cur.left[k] ? tick + RESEND_NEXT : -1;
    }
    const w0 = cur.win, win = [w0]; for (let j = 0; j < WINDOW && j < n; j++) win.push(cur.ver[(w0 + j) % n]); cur.win = (w0 + WINDOW) % n;
    const a = {}, me = {}; for (const g of guests.values()) { a[g.pid] = g.consumed; me[g.pid] = g.meV; }
    const f = { t: 'f', ep, seq, tick, p: bodies(), a, me, w: win };
    if (cells.length) f.c = cells;
    if (full.length) f.fc = full;
    if (seq % 2 === 0) f.kv = kvVersions();
    const el = st.mine && st.mine.elevator ? st.mine.elevator : null, elJ = JSON.stringify(el);
    if (el || elJ !== lastEl || seq % 8 === 0) f.el = el;
    lastEl = elJ;
    const ch = chargesDelta(m), chJ = JSON.stringify(ch);
    if (ch.length || chJ !== lastCh || seq % 8 === 0) f.ch = ch;
    lastCh = chJ;
    send('*', f);
    // answers to what each guest asked for
    for (const g of guests.values()) {
      if (g.needC.size) {
        const l = [];
        for (const k of g.needC) { if (l.length >= MAX_ASK_PER_FRAME) break; g.needC.delete(k); l.push([k, cur.ver[k], encodeChunk(m, k)]); }
        send(g.peer, { t: 'ck', ep, l });
      }
      let nk = 0;
      for (const k of g.needK) {
        if (nk++ >= MAX_KV_PER_FRAME) break;
        g.needK.delete(k);
        if (k === 'me') send(g.peer, { t: 'me', ep, v: g.meV, d: JSON.parse(g.meJson) });
        else { const e = kv.get(k); if (e) send(g.peer, { t: 'kv', ep, k, v: e.v, d: JSON.parse(e.json) }); }
      }
    }
  }

  function noticeMine() {
    const m = opts.getMine();
    if (!m) return false;
    if (!cur) { adopt(m); refreshKv(true); return true; }
    if (cur.mine === m && cur.mat.length === m.mat.length) return true;
    ep++; adopt(m);                                 // a new mine, a level, or the mine grew: every guest re-joins
    for (const g of guests.values()) { g.q.length = 0; g.lastSeq = 0; g.consumed = 0; g.last = IDLE; placeBody(g); }
    for (const g of guests.values()) { g.welcomedAt = now(); g.gap = REWELCOME_MS; welcome(g); }
    return true;
  }

  /** Close the session: the guests are told (the world is the host's: saved by the caller), their bodies leave the mine. */
  function close(reason = 'hostLeft') {
    if (closed) return;
    send('*', { t: 'bye', reason });
    closed = true;
    for (const peer of [...guests.keys()]) leave(peer, 'closed');
    for (const off of offs) off();
    if (cur && cur.mine) delete cur.mine.netDirty;
    try { tr.close(); } catch (e) { /* gone */ }
  }
  function kick(pid, reason = 'kick') {
    for (const g of guests.values()) if (g.pid === pid) {
      send(g.peer, { t: 'kick', reason }); kicked.add(g.peer); banned.add(g.key); leave(g.peer, reason);
      if (tr.disconnect) tr.disconnect(g.peer);    // a real carrier also drops the connection (after the kick message went out)
      return true;
    }
    return false;
  }

  /** Once a second: silent guests time out, peers that never join are disconnected, rate buckets of peers gone quiet are forgotten. */
  function housekeeping() {
    const t = now();
    for (const g of [...guests.values()]) if (t - g.heard > GUEST_TIMEOUT_MS) leave(g.peer, 'timeout');
    for (const [peer, at] of [...waiting]) {
      if (guests.has(peer)) { waiting.delete(peer); continue; }
      if (t - at > joinDeadline && !verifying.has(peer)) { waiting.delete(peer); nonces.delete(peer); if (tr.disconnect) tr.disconnect(peer); }
    }
    for (const [peer, b] of [...buckets]) if (!guests.has(peer) && t - b.t > 60000) buckets.delete(peer);
    for (const [peer, l] of [...tries]) if (!l.some((x) => t - x < 60000)) tries.delete(peer);
    for (const [peer, at] of [...hinted]) if (t - at > 60000) hinted.delete(peer);
  }

  enableCashLog(opts.getState());

  function tickCountdown() {
    if (!cd) return;
    const left = Math.max(0, Math.ceil((cd.end - tick) / 60));
    if (left !== cd.left) { cd.left = left; send('*', { t: 'note', k: cd.kind, s: left }); emit('countdown', { kind: cd.kind, left }); }
    if (tick >= cd.end) { const fn = cd.fn; cd = null; try { const r = fn && fn(); if (r && r.catch) r.catch((e) => console.error(e)); } catch (e) { console.error(e); } }
  }

  return {
    get tick() { return tick; }, get seq() { return seq; }, get ep() { return ep; }, stats,
    /** Bookkeeping sizes (tests: nothing grows without bound). */
    get tracked() { return { buckets: buckets.size, waiting: waiting.size, hinted: hinted.size, tries: tries.size, nonces: nonces.size, party: party.size }; },
    get guests() { return [...guests.values()].map((g) => ({ pid: g.pid, name: g.name, peer: g.peer, queued: g.q.length })); },
    roster,
    /**
     * One 60 Hz tick: the host's own input (world-cell aim) plus every guest's next input through updateMine, then the frame (every FRAME_EVERY ticks).
     * simulate = false (the host is on the map / behind a menu that stops its sim): no updateMine, the guests' inputs are dropped, frames still go out.
     */
    step(localInput, dt = 1 / 60, simulate = true) {
      if (closed || !noticeMine()) return;
      const st = opts.getState(), m = cur.mine;
      if (simulate) {
        const map = new Map([[HOST_ID, localInput || IDLE]]);
        for (const g of guests.values()) { const i = playerIndex(m, g.pid); map.set(g.pid, nextInput(g, i >= 0 ? m.players[i] : null)); }
        updateMine(m, st, map, dt);
      } else for (const g of guests.values()) { if (g.q.length) { g.consumed = g.q[g.q.length - 1].s; g.last = g.q[g.q.length - 1].inp; g.q.length = 0; } }
      tick++;
      tickCountdown();
      if (tick % KV_EVERY === 0) refreshKv(tick % FOG_EVERY === 0);
      if (tick % FRAME_EVERY === 0) sendFrame();
      if (tick % 60 === 0) housekeeping();
    },
    kick, close,
    /** Guest keys kicked this session (refused 'kicked' however they come back). */
    banned() { return [...banned]; },
    /** The world's guests (Map key -> live slice): what the mp save writes (mpWorld.partyToSave). The active guests' slices are refreshed first. */
    party() { const st = opts.getState(); for (const g of guests.values()) { const c = playerCtx(st, g.pid); party.set(g.key, { name: g.name, player: c.player, backpack: c.backpack }); } return party; },
    /**
     * A host-only flow with a notice (decision 5): every guest sees "kind" with the seconds left (a 'note' message each whole second), then fn() runs
     * (the new mine, the level, the deeper mine). kind: 'newMine' | 'level' | 'deepen' | 'home'. A countdown already running is replaced. seconds 0 = at once.
     */
    countdown(kind, seconds, fn) {
      if (closed) { if (fn) fn(); return; }
      cd = { kind: String(kind).slice(0, 12), end: tick + Math.max(0, Math.round(seconds * 60)), left: -1, fn };
      tickCountdown();
    },
    cancelCountdown() { if (cd) { send('*', { t: 'note', k: cd.kind, s: -1 }); emit('countdown', { kind: cd.kind, left: -1 }); cd = null; } },
    get counting() { return cd ? { kind: cd.kind, left: cd.left } : null; },
    /** The world's password from now on (crypto.js makeLock; null = none). Guests already in stay; new ones need the new password. */
    setLock(l) { lock = cleanLock(l); nonces.clear(); },
    get locked() { return !!lock; },
    /** Players allowed in, host included (2..4). Guests already in stay. */
    setMaxPlayers(n) { maxPlayers = clampPlayers(n); },
    get maxPlayers() { return maxPlayers; },
  };
}
function clampPlayers(n) { return Number.isInteger(n) ? Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, n)) : MAX_PLAYERS; }
