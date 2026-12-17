// Multiplayer guest client (M2/M5): DOM-free. Talks only through a transport (js/net/transport.js); never simulates terrain, sand or the economy.
//
// Join: 'hello' (versions, name) every second until the host answers 'welcome' (or 'refuse' with a reason). The welcome carries the mine's creation
// arguments and its delta, the chunk versions, every shared state key and the guest's own slice: the guest builds the same mine and state.
// Then each 60 Hz step:
//  - the guest's own body is PREDICTED with the same physics (updatePlayer) from its own input; inputs go to the host numbered, 15 times a second,
//    each message repeating the inputs the host has not yet confirmed. A frame says which input the host's copy of the body has consumed: the error
//    against the predicted position at that input is corrected at once in the physics state (a snap when over 1.5 cells, else the picture eases over 100 ms);
//  - other players are drawn ~100 ms in the past, interpolated between frames;
//  - digging shows the swing and the dust at once; the cell itself changes when the host's frame says so (one round trip);
//  - frames bring changed cells with chunk versions: a chunk whose versions do not line up (a dropped frame) is asked for in full; a rotating window
//    of the host's chunk versions catches anything else. Shared keys and the own slice are versioned the same way.
import { createMine, applyDelta } from '../mine/model/mine.js';
import { updatePlayer } from '../mine/model/physics.js';
import { findTarget, toolRate, aimPreview } from '../mine/model/dig.js';
import { planAimed } from '../mine/model/build.js';
import { restoreCharges } from '../mine/model/blast.js';
import { decodeFog } from '../mine/model/fog.js';
import { addPlayer, removePlayer, setLocalPlayer, playerIndex, newBody } from '../mine/model/players.js';
import { TOOLS, ownsTool } from '../mine/data/tools.js';
import { RECIPE_INDEX } from '../mine/data/recipes.js';
import { MATERIALS } from '../mine/data/materials.js';
import { SHARED_PLAYER_KEYS } from '../shared/party.js';
import { enableCashLog, cashLog, sanitizeCashLog } from '../shared/cashLog.js';
import { cleanGuestKey, newGuestKey } from '../shared/mpWorld.js';
import { bus } from '../shared/bus.js';
import { deriveKey, makeProof, cleanLock, hasSubtle } from './crypto.js';
import {
  VERSIONS, FRAME_EVERY, INPUT_REDUNDANCY, HOST_TIMEOUT_MS, HOST_MSG,
  cleanInput, packInput, cleanName, int, str, decodeChunk, writeChunk, decodeCells, markChunk, unpackBody,
} from './protocol.js';

export const SNAP_CELLS = 1.5;      // prediction error over this snaps; under it the picture eases
export const EASE_TICKS = 6;        // 100 ms
export const INTERP_TICKS = 6;      // others are drawn 100 ms behind the newest frame
const ASK_AGAIN_MS = 400;           // a chunk / key asked for is asked again after this long without an answer
const PAGE_WAIT_MS = 5000;          // a paged welcome whose next page has not come in this long is given up (hello again: the host re-sends it)
const MISS_FRAMES = 8;              // frames in a row without our own body (the host dropped us and the kick got lost): re-join
const REJOIN_MAX_MS = 20000;        // a re-join that has not got a world back in this long ends as 'timeout'
const BAD_KEYS = new Set(['player', 'backpack', 'settings', 'scene', 'stats', '__proto__', 'constructor', 'prototype']);

/**
 * opts: transport, name, key (this browser's stable guest key, shared/mpWorld.js guestKeyFrom: the host gives a returning key its backpack and tools back;
 * default a fresh random key = a new player), settings (the guest's own device settings, kept local), now() (ms), versions (tests), build(args) -> Promise<mine>
 * (default createMine), onEvent(type, data): 'ready' (first world), 'reset' (a new mine / level: swap the renderer), 'refused' { reason, field },
 * 'left' { reason: 'hostLeft' | 'timeout' | 'kick' | 'replaced' }, 'toast' { key, vars }, 'ping' { by, q, r }, 'notice' { kind, left } (a host-only flow's countdown; left -1 = cancelled),
 * 'auth' (the host asked for the password; the key is being derived), 'rejoin' (the host dropped us, e.g. after a hidden tab went quiet: we say hello
 * again and get the world back with a 'reset'; pending actions answer { ok: false, reason: 'timeout' } = unsure).
 * A hidden tab gets no animation frames: call pulse() from a timer meanwhile (it keeps the link alive and answers the host).
 * password: the world's password when the host has set one (the host's 'auth' challenge is answered with HMAC(K, nonce ‖ key), K = PBKDF2 of it;
 * no password -> 'refused' { reason: 'needPassword' }). deriveKey(password, salt, it): tests can pass a cheaper stand-in.
 */
export function createGuest(opts) {
  const tr = opts.transport, now = opts.now || (() => Date.now()), versions = opts.versions || VERSIONS, emit = opts.onEvent || (() => {});
  const name = cleanName(opts.name) || 'Vieras', build = opts.build || createMine, key = cleanGuestKey(opts.key) || newGuestKey();
  let status = 'connecting', reason = null, hostId = null, pid = null, ep = 0, state = null, mine = null, building = 0;
  let helloAt = -1e9, heard = now(), seqIn = 0, acked = 0, lastFrame = 0, hostTick = 0, tickEst = 0, steps = 0;
  let pending = [], hist = [], predicting = true, ease = null;
  let cver = null, seen = null, stale = null, asked = new Map(), want = new Set(), kvVer = {}, meVer = 0, actId = 0, buildingEp = -1;
  const acts = new Map();   // id -> { msg, at, resolve }
  const interp = new Map(); // body id -> [{ t, s }]
  const stats = { snaps: 0, eases: 0, maxErr: 0, frames: 0, bad: 0, asked: 0 };
  const offs = [];
  const send = (m) => { try { if (hostId) tr.send(hostId, m); } catch (e) { console.error(e); } };
  const derive = opts.deriveKey || deriveKey;
  let authMsg = null, authBusy = false, keyCache = null;   // the hello carrying our proof (re-sent like hello); the derived K by salt
  let rejoining = false, rejoinAt = 0, missN = 0, pend = null, inBuild = false;   // re-joining after the host dropped us; frames without our body; a paged welcome being collected

  // ---- world (re)build from a welcome
  function onWelcome(from, w) {
    if (!w.args || typeof w.args !== 'object' || typeof w.pid !== 'string' || !Number.isInteger(w.ep)) { stats.bad++; return; }
    if (w.ep === buildingEp || (status === 'ready' && !rejoining && w.ep <= ep)) return;   // the same world again (a re-sent welcome) or an older one
    const n = int(w.dp, 2, 100000, 0);
    if (n) {                                         // a big world: the terrain follows in n pages
      if (pend && pend.ep === w.ep && now() - pend.at < PAGE_WAIT_MS) return;   // already collecting this one
      hostId = from; pend = { ep: w.ep, w, n, pages: new Map(), at: now() };
      if (!state) status = 'joining';
      return;
    }
    pend = null;
    buildWorld(from, w);
  }
  function onPage(from, m) {
    if (!pend || m.ep !== pend.ep || from !== hostId) return;
    const i = int(m.i, 0, pend.n - 1, null);
    if (i == null || m.n !== pend.n || !m.c || typeof m.c !== 'object' || Array.isArray(m.c)) { stats.bad++; return; }
    if (pend.pages.has(i)) return;
    pend.pages.set(i, m.c); pend.at = now();
    if (pend.pages.size < pend.n) return;
    const w = pend.w, chunks = {};
    for (const c of pend.pages.values()) for (const [k, v] of Object.entries(c)) if (/^\d{1,7}$/.test(k) && typeof v === 'string') chunks[k] = v;
    pend = null;
    buildWorld(from, { ...w, delta: { ...(w.delta && typeof w.delta === 'object' ? w.delta : {}), chunks } });
  }
  async function buildWorld(from, w) {
    const my = ++building; buildingEp = w.ep; inBuild = true;
    try { await buildWorld2(from, w, my); } finally { if (my === building) inBuild = false; }
  }
  async function buildWorld2(from, w, my) {
    hostId = from; pid = w.pid.slice(0, 24);
    const first = !state;
    status = first ? 'joining' : status;
    let m;
    try { m = await build(w.args); } catch (e) { console.error(e); stats.bad++; if (my === building) { buildingEp = -1; if (first) status = 'connecting'; } return; }   // the next hello gets it again
    if (my !== building) return;                     // a newer welcome arrived meanwhile
    try { applyDelta(m, w.delta && typeof w.delta === 'object' ? w.delta : null); } catch (e) { console.error(e); }
    const st = { settings: opts.settings || (state && state.settings) || {}, stats: { playMs: 0 }, scene: 'mine', player: { hotbar: [], sel: 0 }, backpack: { items: {} } };
    if (state) { st.player.sel = state.player.sel; st.stats = state.stats; }
    state = st; mine = m; ep = w.ep;
    const n = m.cx * m.cy;
    cver = new Uint32Array(n); seen = new Uint32Array(n); stale = new Uint8Array(n); asked = new Map(); want = new Set();
    if (w.cv && typeof w.cv === 'object') for (const [k, v] of Object.entries(w.cv)) { const i = Number(k); if (i >= 0 && i < n && Number.isInteger(v) && v > 0) cver[i] = seen[i] = v; }
    kvVer = {}; meVer = 0;
    if (w.kv && typeof w.kv === 'object') for (const [k, e] of Object.entries(w.kv)) if (e && typeof e === 'object') applyKv(k, e.v, e.d);
    if (w.me && typeof w.me === 'object') applyMe(w.me.v, w.me.d, true);
    if (!state.player.beacons) state.player.beacons = { owned: 0, placed: [] };
    state.mine = state.mine || {};
    state.mine.elevator = w.el && typeof w.el === 'object' ? w.el : null;
    // bodies: the local one first in our list's local slot
    interp.clear();
    const snaps = Array.isArray(w.p) ? w.p.map((a) => unpackBody(a, m.w, m.h)).filter(Boolean) : [];
    const mineSnap = snaps.find((s) => s.id === pid);
    m.players[0].id = pid;
    if (mineSnap) Object.assign(m.players[0], bodyFields(mineSnap));
    for (const s of snaps) if (s.id !== pid) { const b = addPlayer(m, s.id, s); Object.assign(b, bodyFields(s)); pushInterp(s, w.tick | 0); }
    setLocalPlayer(m, 0);
    applyRoster();
    seqIn = Math.max(seqIn, int(w.acked, 0, 2 ** 31, 0)); acked = seqIn; pending = []; hist = []; ease = null; predicting = true;
    lastFrame = int(w.seq, 0, 2 ** 31, 0); hostTick = tickEst = int(w.tick, 0, 2 ** 31, 0);
    heard = now(); missN = 0; authMsg = null;
    status = 'ready'; rejoining = false;
    emit(first ? 'ready' : 'reset', { mine, state });
  }
  function bodyFields(s) {
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, facing: s.facing, onGround: s.onGround, climbing: s.climbing, holding: s.holding, swing: s.swing, aimAng: s.aimAng, stun: s.stun, hook: s.hook, heat: s.heat, air: s.air, jam: s.jam, sputter: s.sputter };
  }

  // ---- shared state
  function applyKv(k, v, d) {
    if (typeof k !== 'string' || k.length > 24 || BAD_KEYS.has(k) || !Number.isInteger(v) || v <= (kvVer[k] || 0)) return;
    kvVer[k] = v;
    if (k === 'team') { if (d && typeof d === 'object') for (const key of SHARED_PLAYER_KEYS) if (d[key] !== undefined) state.player[key] = d[key]; return; }
    if (k === 'cash') { const log = enableCashLog(state); log.length = 0; log.push(...sanitizeCashLog(d)); return; }
    if (k === 'trees') { if (Array.isArray(d)) d.forEach((c, i) => { const t = mine.trees[i]; if (t) { t.cut = c === 1; t.gone = c === 2; } }); return; }
    if (k === 'fog') { if (mine.fog && d) { try { decodeFog(mine, d); } catch (e) { stats.bad++; } } return; }
    if (k === 'roster') { state.roster = Array.isArray(d) ? d.filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => [r[0].slice(0, 24), cleanName(r[1]) || r[0]]) : []; applyRoster(); return; }
    if (k === 'mine') { state.mine = { ...(d && typeof d === 'object' ? d : {}), elevator: state.mine ? state.mine.elevator : null }; return; }
    state[k] = d;
  }
  function applyRoster() {
    if (!mine || !state.roster) return;
    for (const [id, nm] of state.roster) { const i = playerIndex(mine, id); if (i >= 0) mine.players[i].name = nm; }
  }
  function applyMe(v, d, force) {
    if (!Number.isInteger(v) || (!force && v <= meVer) || !d || typeof d !== 'object' || !d.player || typeof d.player !== 'object' || !d.backpack || typeof d.backpack !== 'object') return;
    meVer = v;
    const old = state.backpack && state.backpack.items ? { ...state.backpack.items } : {};
    const pl = { ...d.player, sel: state.player.sel };
    for (const k of SHARED_PLAYER_KEYS) if (state.player[k] !== undefined) pl[k] = state.player[k];
    if (!Array.isArray(pl.hotbar)) pl.hotbar = state.player.hotbar || [];
    if (!(pl.sel >= 0 && pl.sel < pl.hotbar.length)) pl.sel = 0;
    state.player = pl;
    state.backpack = { ...d.backpack, items: d.backpack.items && typeof d.backpack.items === 'object' ? d.backpack.items : {} };
    if (!force) for (const [key, n] of Object.entries(state.backpack.items)) {   // the pickup popups of what the host put in our backpack
      const gain = (Number(n) || 0) - (Number(old[key]) || 0), m = Number(key);
      if (gain > 0.004) bus.emit('pickup', { mat: Number.isInteger(m) ? m : key, id: Number.isInteger(m) && MATERIALS[m] ? MATERIALS[m].id : key, amount: Math.round(gain * 100) / 100, lost: 0 });
    }
  }

  // ---- terrain
  function applyCells(e) {
    if (!Array.isArray(e) || e.length !== 4) return;
    const k = e[0], pv = e[1], v = e[2];
    if (!Number.isInteger(k) || k < 0 || k >= cver.length || !Number.isInteger(pv) || !Number.isInteger(v) || v <= seen[k]) return;
    const cells = decodeCells(e[3]);
    if (!cells) { stats.bad++; return; }
    const x0 = (k % mine.cx) * 32, y0 = ((k / mine.cx) | 0) * 32;
    for (let j = 0; j < cells.length; j += 4) {
      const o = cells[j], x = x0 + (o & 31), y = y0 + (o >> 5);
      if (x >= mine.w || y >= mine.h) continue;
      const i = y * mine.w + x; mine.mat[i] = cells[j + 1]; mine.den[i] = cells[j + 2]; mine.build[i] = cells[j + 3];
    }
    markChunk(mine, k);
    if (cver[k] === pv && !stale[k]) cver[k] = v; else stale[k] = 1;
    seen[k] = v;
  }
  function applyFull(e) {
    if (!Array.isArray(e) || e.length !== 3) return;
    const k = e[0], v = e[1];
    if (!Number.isInteger(k) || k < 0 || k >= cver.length || !Number.isInteger(v) || v < seen[k] || (v === seen[k] && !stale[k] && cver[k] === v)) return;
    const buf = decodeChunk(e[2]);
    if (!buf) { stats.bad++; return; }
    writeChunk(mine, k, buf); markChunk(mine, k);
    cver[k] = seen[k] = v; stale[k] = 0; asked.delete('c' + k);
  }
  function ask(key) {
    const t = now(), at = asked.get(key);
    if (at != null && t - at < ASK_AGAIN_MS) return false;
    asked.set(key, t); want.add(key); stats.asked++; return true;
  }

  // ---- frames
  function pushInterp(s, t) {
    let b = interp.get(s.id); if (!b) interp.set(s.id, b = []);
    if (b.length && b[b.length - 1].t >= t) return;
    b.push({ t, s }); if (b.length > 20) b.shift();
  }
  function onFrame(f) {
    if (f.ep !== ep) { if (Number.isInteger(f.ep) && f.ep > ep && f.ep !== buildingEp && !(pend && pend.ep === f.ep) && ask('hello')) { want.delete('hello'); send(hello()); } return; }
    stats.frames++;
    const seqF = int(f.seq, 0, 2 ** 31, 0);
    if (Array.isArray(f.c)) for (const e of f.c.slice(0, 2000)) applyCells(e);
    if (Array.isArray(f.fc)) for (const e of f.fc.slice(0, 64)) applyFull(e);
    if (Array.isArray(f.w) && Number.isInteger(f.w[0])) {
      const n = cver.length;
      for (let j = 1; j < f.w.length && j <= 64; j++) {
        const k = (f.w[0] + j - 1) % n, hv = f.w[j];
        if (!Number.isInteger(hv) || hv < seen[k]) continue;
        if ((stale[k] || cver[k] !== hv)) ask('c' + k);
      }
    }
    if (seqF <= lastFrame) return;                   // older than what we have: terrain applied by version above, the rest is stale
    lastFrame = seqF; heard = now();
    const t = int(f.tick, 0, 2 ** 31, 0);
    hostTick = t; tickEst = Math.max(tickEst, t);
    if (f.kv && typeof f.kv === 'object') for (const [k, v] of Object.entries(f.kv)) if (Number.isInteger(v) && v > (kvVer[k] || 0) && !BAD_KEYS.has(k)) ask('k' + k);
    if (f.me && typeof f.me === 'object' && Number.isInteger(f.me[pid]) && f.me[pid] > meVer) ask('kme');
    if (f.el !== undefined) { const el = f.el && typeof f.el === 'object' && [f.el.x, f.el.top, f.el.bot, f.el.y].every(Number.isFinite) ? f.el : null; state.mine.elevator = el; mine.elevator = el; }
    if (Array.isArray(f.ch)) { try { restoreCharges(mine, f.ch); } catch (e) { stats.bad++; } }
    const snaps = Array.isArray(f.p) ? f.p.slice(0, 8).map((a) => unpackBody(a, mine.w, mine.h)).filter(Boolean) : [];
    const ids = new Set(snaps.map((s) => s.id));
    if (ids.has(pid)) missN = 0; else if (++missN >= MISS_FRAMES) startRejoin();   // the host no longer has us (it dropped us and its kick got lost)
    for (const b of [...mine.players]) if (b.id !== pid && !ids.has(b.id)) { removePlayer(mine, b.id); interp.delete(b.id); }
    for (const s of snaps) {
      if (s.id === pid) { const a = int(f.a && f.a[pid], 0, 2 ** 31, 0); acked = Math.max(acked, a); reconcile(s, a); continue; }
      if (playerIndex(mine, s.id) < 0) { const b = addPlayer(mine, s.id, s); Object.assign(b, bodyFields(s)); applyRoster(); }
      pushInterp(s, t);
    }
  }
  /** Own body: compare the host's position after input `a` with our prediction after the same input. */
  function reconcile(s, a) {
    const me = mine.players[mine.localIndex | 0];
    me.stun = s.stun;
    if (s.hook || s.stun > 0 || (state.mine.elevator && Math.abs(s.x - state.mine.elevator.x) < 3 && Math.abs(s.y - state.mine.elevator.y) < 12 && s.onGround)) {   // hooked, stunned or riding: follow the host
      predicting = false; Object.assign(me, bodyFields(s)); hist = []; ease = null; return;
    }
    if (!predicting) { predicting = true; Object.assign(me, bodyFields(s)); hist = []; return; }
    let h = null;
    while (hist.length && hist[0].s <= a) { const e = hist.shift(); if (e.s === a) h = e; }
    if (!h) return;                                   // nothing predicted for that input (an old frame, or follow mode then)
    const err = Math.hypot(s.x - h.x, s.y - h.y);
    stats.maxErr = Math.max(stats.maxErr, err);
    if (err < 0.01 && Math.abs(s.vx - h.vx) + Math.abs(s.vy - h.vy) < 0.05 && s.onGround === h.g) return;
    // rewind to the host's state after input a and replay the inputs since then (same physics, our terrain)
    const ox = me.x, oy = me.y;
    me.x = s.x; me.y = s.y; me.vx = s.vx; me.vy = s.vy; me.onGround = s.onGround; me.climbing = s.climbing;
    for (const e of hist) { updatePlayer(mine, state, e.inp, e.dt, me); e.x = me.x; e.y = me.y; e.vx = me.vx; e.vy = me.vy; e.g = me.onGround; }
    if (err > SNAP_CELLS) { stats.snaps++; ease = null; if (me === mine.player) mine.cam.snap = true; return; }
    stats.eases++;
    const left = ease ? { x: ease.x * ease.k / EASE_TICKS, y: ease.y * ease.k / EASE_TICKS } : { x: 0, y: 0 };
    ease = { x: ox - me.x + left.x, y: oy - me.y + left.y, k: EASE_TICKS };
  }
  function interpolate() {
    const rt = tickEst - INTERP_TICKS;
    for (const b of mine.players) {
      if (b.id === pid) continue;
      const buf = interp.get(b.id); if (!buf || !buf.length) continue;
      let i = buf.length - 1; while (i > 0 && buf[i - 1].t >= rt && buf[i].t > rt) i--;
      const B = buf[i], A = i > 0 ? buf[i - 1] : B;
      const span = B.t - A.t, u = span > 0 ? Math.max(0, Math.min(1, (rt - A.t) / span)) : 1;
      const s = B.s;
      b.x = A.s.x + (B.s.x - A.s.x) * u; b.y = A.s.y + (B.s.y - A.s.y) * u;
      if (Math.abs(B.s.x - A.s.x) > 8 || Math.abs(B.s.y - A.s.y) > 8) { b.x = s.x; b.y = s.y; }   // a teleport: no slide across the mine
      b.vx = s.vx; b.vy = s.vy; b.facing = s.facing; b.onGround = s.onGround; b.climbing = s.climbing; b.holding = s.holding; b.swing = s.swing; b.aimAng = s.aimAng;
      b.stun = s.stun; b.hook = s.hook; b.heat = s.heat; b.air = s.air; b.jam = s.jam; b.sputter = s.sputter;
      b.look = { player: { hotbar: [s.item], sel: 0 }, stats: state.stats };
      b.rt = { lastUse: s.lastUse, digCd: s.lastUse ? 0.1 : 1 };
    }
  }

  // ---- messages
  const hello = () => authMsg || { t: 'hello', v: versions, name, key, ep: rejoining ? 0 : ep };   // ep: the world we have (0 = none: send it)
  function refuse(r, extra = {}) {
    if (rejoining && status === 'ready') { leaveWith(r === 'kicked' ? 'kick' : 'timeout'); return; }   // the way back in is closed (kicked, full, password changed ...)
    if (status !== 'connecting') return;
    status = 'refused'; reason = r; emit('refused', { reason: r, ...extra });
  }
  const asking = () => status === 'connecting' || (rejoining && status === 'ready');   // saying hello (joining, or re-joining)
  function startRejoin() {
    if (status !== 'ready' || rejoining) return;
    rejoining = true; rejoinAt = now(); buildingEp = -1; authMsg = null; helloAt = -1e9; missN = 0;
    for (const a of acts.values()) a.resolve({ ok: false, reason: 'timeout' });   // the host may or may not have run them: unsure, the sync shows what happened
    acts.clear();
    emit('rejoin', {});
  }
  /** (Re)send hello once a second while joining or re-joining (not while the key is derived or a paged welcome is coming in). */
  function helloTick(t) {
    if (authBusy || inBuild || (pend && t - pend.at < PAGE_WAIT_MS) || t - helloAt < 1000) return;
    if (pend) { pend = null; if (!state && status === 'joining') status = 'connecting'; }   // its pages stopped coming: ask again
    helloAt = t; try { tr.send(hostId || '*', hello()); } catch (e) { console.error(e); }
  }
  async function onAuth(from, m) {
    if (!asking() || authBusy) return;
    const pub = cleanLock(m, false);
    if (!pub || typeof m.n !== 'string' || m.n.length !== 22) { refuse('badAuth'); return; }   // a challenge we would not answer (too few / too many iterations, junk)
    if (!opts.password) { refuse('needPassword'); return; }
    if (!opts.deriveKey && !hasSubtle()) { refuse('insecure'); return; }   // no WebCrypto on a plain-http page
    hostId = from; authBusy = true;
    emit('auth', {});
    try {
      const ck = pub.salt + ':' + pub.it;
      if (!keyCache || keyCache.ck !== ck) keyCache = { ck, k: await derive(opts.password, pub.salt, pub.it) };
      if (!asking()) return;
      authMsg = { t: 'hello', v: versions, name, key, ep: 0, n: m.n, proof: await makeProof(keyCache.k, m.n, key) };
      helloAt = now(); send(authMsg);
    } catch (e) { console.error(e); refuse('badAuth'); }
    finally { authBusy = false; }
  }
  offs.push(tr.onMessage((from, m) => {
    if (!m || !HOST_MSG.has(m.t)) return;
    if (hostId && from !== hostId) return;          // only the host we joined speaks for the world
    try {
      if (m.t === 'welcome') { if (status === 'left' || status === 'refused') return; onWelcome(from, m); return; }
      if (m.t === 'wd') { if (status === 'left' || status === 'refused') return; onPage(from, m); return; }
      if (m.t === 'refuse') {
        const r = str(m.reason, 16) || 'closed';
        if (r === 'rejoin') { startRejoin(); return; }   // the host does not know us any more: hello again
        refuse(r, { field: str(m.field, 8), max: int(m.max, 2, 4, null) }); return;
      }
      if (m.t === 'auth') { onAuth(from, m); return; }
      if (!hostId || status !== 'ready') return;
      heard = now();
      if (m.t === 'f') onFrame(m);
      else if (m.t === 'ck' && m.ep === ep && Array.isArray(m.l)) for (const e of m.l.slice(0, 16)) applyFull(e);
      else if (m.t === 'kv' && m.ep === ep) { applyKv(m.k, m.v, m.d); asked.delete('k' + m.k); }
      else if (m.t === 'me' && m.ep === ep) { applyMe(m.v, m.d, false); asked.delete('kme'); }
      else if (m.t === 'res') { const a = acts.get(m.id); if (a) { acts.delete(m.id); a.resolve(m.r && typeof m.r === 'object' ? m.r : { ok: false, reason: 'bad' }); } }
      else if (m.t === 'toast') { if (typeof m.key === 'string' && /^[a-zA-Z0-9._]{1,48}$/.test(m.key)) emit('toast', { key: m.key, vars: m.vars && typeof m.vars === 'object' ? m.vars : undefined }); }
      else if (m.t === 'note') { const k = str(m.k, 12), s = int(m.s, -1, 600, null); if (k && s != null) emit('notice', { kind: k, left: s }); }
      else if (m.t === 'ping') emit('ping', { by: str(m.by, 24), q: int(m.q, -1e6, 1e6, 0), r: int(m.r, -1e6, 1e6, 0) });
      else if (m.t === 'bye') leaveWith('hostLeft');
      else if (m.t === 'kick') { const r = str(m.reason, 16); if (r === 'timeout') startRejoin(); else leaveWith(r === 'replaced' ? 'replaced' : 'kick'); }
    } catch (e) { stats.bad++; console.error(e); }
  }));
  offs.push(tr.onPeer((peer, what) => { if (what === 'leave' && peer === hostId && status === 'ready') leaveWith('hostLeft'); }));
  function leaveWith(r) {
    if (status === 'left') return;
    status = 'left'; reason = r; rejoining = false; pend = null;
    for (const a of acts.values()) a.resolve({ ok: false, reason: 'left' });
    acts.clear();
    emit('left', { reason: r });
  }

  function tickActs(t) {
    for (const [id, a] of acts) {
      if (t - a.first > 5000) { acts.delete(id); a.resolve({ ok: false, reason: 'timeout' }); }   // unsure: the host may have run it (the sync will show)
      else if (t - a.at > 500) { a.at = t; send(a.msg); }
    }
  }
  function sendInputs(force) {
    pending = pending.filter((e) => e.s > acked);
    for (let k = 0; k < stale.length; k++) if (stale[k]) ask('c' + k);
    if (!pending.length && !force && !want.size) return;
    const l = pending.slice(-INPUT_REDUNDANCY);
    const nc = [], nk = [];
    for (const key of want) { if (key[0] === 'c') nc.push(Number(key.slice(1))); else if (key[0] === 'k') nk.push(key.slice(1)); }
    want.clear();
    const m = { t: 'in', ep, s: l.length ? l[0].s : seqIn + 1, l: l.map((e) => e.p) };
    if (nc.length) m.nc = nc.slice(0, 64);
    if (nk.length) m.nk = nk.slice(0, 32);
    send(m);
  }

  /** Local visuals of the tool (the swing, the dust of a hit, previews): the host decides what really happens. */
  function localTool(inp, dt) {
    const me = mine.player, pl = state.player, item = pl.hotbar[pl.sel], tool = TOOLS[item], aim = inp.aim;
    if (aim) { me.facing = aim.x >= me.x ? 1 : -1; me.aimAng = Math.atan2(aim.y - (me.y - 5), Math.abs(aim.x - me.x) || 1e-6); }
    mine.digCd = Math.max(0, (mine.digCd || 0) - dt); me.swing = Math.max(0, (me.swing || 0) - dt);
    const usable = !!tool && ownsTool(state, item);
    me.holding = usable && tool.kind === 'hold' && !!inp.use && !!aim;
    if (usable && !tool.kind && inp.use && aim && mine.digCd <= 0) {
      const tg = findTarget(mine, state, tool, aim.x, aim.y);
      if (tg) {
        mine.digCd = toolRate(tool, state); me.swing = 0.25;
        if (tg.kind === 'cell') bus.emit('dig', { x: tg.x + 0.5, y: tg.y + 0.5, mat: mine.mat[tg.y * mine.w + tg.x], s: 1, n: 1, hold: false, crit: false, predicted: true });
      }
    }
    mine.aimPreview = usable && aim && tool.kind !== 'hook' && !tool.wedge ? aimPreview(mine, state, item, aim) : null;
    mine.buildPreview = RECIPE_INDEX[item] && aim && item !== 'elevator' ? planAimed(mine, state, item, aim) : null;
    mine.lastUse = !!inp.use;
  }

  return {
    get status() { return status; }, get reason() { return reason; }, get pid() { return pid; }, get state() { return state; }, get mine() { return mine; },
    get hostId() { return hostId; }, get ep() { return ep; }, get key() { return key; }, get rejoining() { return rejoining; }, stats,
    /** Chunk consistency: chunks that are known stale (tests). */
    staleChunks() { const o = []; if (stale) for (let k = 0; k < stale.length; k++) if (stale[k]) o.push(k); return o; },
    /** The picture offset of the own body while a small correction eases in (added to the drawn position). */
    drawOffset() { return ease ? { x: ease.x * ease.k / EASE_TICKS, y: ease.y * ease.k / EASE_TICKS } : { x: 0, y: 0 }; },
    /**
     * One 60 Hz step. input: the frame from the input layer with the aim in WORLD cells (null while not playing). Before the world is ready this only
     * (re)sends hello; after the host left it does nothing.
     */
    step(input, dt = 1 / 60) {
      const t = now();
      if (status === 'connecting' || (status === 'joining' && pend)) { helloTick(t); return; }
      if (status !== 'ready') return;
      if (t - heard > HOST_TIMEOUT_MS || (rejoining && t - rejoinAt > REJOIN_MAX_MS)) { leaveWith('timeout'); return; }
      if (rejoining) helloTick(t);
      steps++; tickEst++;
      state.stats.playMs += dt * 1000;
      const me = mine.player;
      mine.beacons = state.player.beacons ? state.player.beacons.placed : [];
      mine.elevator = state.mine.elevator || null;
      const inp = cleanInput(input || {}, state.player.hotbar.length || 10);
      if (inp.hotbar != null) state.player.sel = inp.hotbar;
      inp.hotbar = state.player.sel;
      const s = ++seqIn;
      pending.push({ s, p: packInput(inp) });
      if (predicting && !((me.stun || 0) > 0)) {
        updatePlayer(mine, state, inp, dt, me);
        hist.push({ s, inp, dt, x: me.x, y: me.y, vx: me.vx, vy: me.vy, g: me.onGround });
        if (hist.length > 240) hist.shift();
      }
      if (ease && --ease.k <= 0) ease = null;
      localTool(inp, dt);
      interpolate();
      if (steps % FRAME_EVERY === 0) sendInputs(false);
      tickActs(t);
    },
    /**
     * Keep-alive for a hidden tab (no animation frames, so no step()): call about once a second. Says hello while joining, otherwise sends an empty
     * input message (the host counts it as the guest being there, and it carries what we are behind on), re-sends unanswered actions, notices a host gone quiet.
     */
    pulse() {
      const t = now();
      if (status === 'connecting' || (status === 'joining' && pend)) { helloTick(t); return; }
      if (status !== 'ready') return;
      if (t - heard > HOST_TIMEOUT_MS || (rejoining && t - rejoinAt > REJOIN_MAX_MS)) { leaveWith('timeout'); return; }
      if (rejoining) helloTick(t); else sendInputs(true);
      tickActs(t);
    },
    /** Ask the host for an action (see js/net/actions.js). Resolves with the host's result; re-sent until answered (the host never runs one twice). */
    act(a, p = {}) {
      if (status !== 'ready' || rejoining) return Promise.resolve({ ok: false, reason: 'notReady' });   // (re-joining: the host does not know us right now)
      const id = ++actId, msg = { t: 'act', id, a, p }, t = now();
      return new Promise((resolve) => { acts.set(id, { msg, at: t, first: t, resolve }); send(msg); });
    },
    /** Forget acknowledged inputs (called with the host's ack inside frames; exposed for tests). */
    set acked(v) { acked = v; },
    leave() { if (status === 'ready' || status === 'joining') send({ t: 'bye' }); leaveWith('self'); for (const off of offs) off(); try { tr.close(); } catch (e) { /* gone */ } },
  };
}
