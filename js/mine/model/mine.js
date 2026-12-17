// Mine object: creation (worker + main-thread fallback), per-frame update, deltas for saving, shop/beacon helpers.
import { generate, GEN_VERSION, BEDROCK_ROWS } from './gen.js';
import { generateRows } from './gen6.js';
import { lodesFor, guaranteedLodes, coreLodes } from './gen6deep.js';
import { zoneVer } from './zones.js';
import { DEPTH6 } from '../data/depth6.js';
import { generateAbandoned } from './genAbandoned.js';
import { generateEvent } from './genEvent.js';
import { generateHoard } from './genHoard.js';
import { HOARD_LEVEL } from '../data/hoard.js';
import { initChunks, growChunks, sandStep, touch, CH } from './sand.js';
import { updatePlayer } from './physics.js';
import { digUpdate, aimPreview, energyTick, flushPickups, TREE_REGROW } from './dig.js';
import { placeAimed, planAimed } from './build.js';
import { placeCharge, placeAtFeet, throwCharge, previewThrow, previewCharge, tickCharges, chargesDelta, restoreCharges } from './blast.js';
import { fireHook, previewHook, tickHookFx } from './hook.js';
import { wedgeUpdate, wedgePreview } from './wedge.js';
import { tryScan, tickScan } from './scanner.js';
import { mineLines } from './runtime6.js';
import { glintCellsR, glintRanges, GLINT } from './glint.js';
import { glintRadiusM, beamLen } from '../../shop/data/upgrades.js';
import { attachMine } from './lahde.js';
import { exposureTick } from './climate.js';
import { b64enc, b64dec } from './b64.js';
import { createFog, wantsFog, growFog, fogTick, encodeFog, decodeFog, revealChunk } from './fog.js';
import { museumSite } from './museumSite.js';
import { updateElevator, elevSpeedOf, callMulOf, gatherRequests, isRiding, nearElevator, callElevator } from './elevator.js';
import { planElevator, placeElevator } from './elevatorBuild.js';
import { TOOLS, ownsTool } from '../data/tools.js';
import { bus } from '../../shared/bus.js';
import { RECIPE_INDEX } from '../data/recipes.js';
import { MAT_INDEX } from '../data/materials.js';
import { isLevelMine } from '../data/level.js';
import { initPlayers, isMulti, enterPlayer, leavePlayers, localPlayer, newBody } from './players.js';
import { playerCtx, HOST_ID } from '../../shared/party.js';

export { CH };
const NO_BEACONS = Object.freeze([]);
const LEVEL_BANNED = new Set(['beacon', 'elevator']);   // plus the dynamite charge tool in the abandoned mine (see updateMine): rotten old timbers
const BLAST_BANNED = new Set(['abandoned', 'hoard']);    // level kinds that refuse explosives (the event level allows dynamite; a mineral cache would collapse: chunk 11b)
export { isLevelMine };
export const MINE_W = 160, MINE_H = 230;   // MINE_H = heightFor(DEPTH.BASE_M)

// ---- creation
function fromWorker(args) {
  return new Promise((resolve, reject) => {
    let wk;
    try { wk = new Worker(new URL('./gen.worker.js', import.meta.url), { type: 'module' }); } catch (e) { reject(e); return; }
    const timer = setTimeout(() => { wk.terminate(); reject(new Error('worker timeout')); }, 8000);
    wk.onmessage = (e) => { clearTimeout(timer); wk.terminate(); resolve(e.data); };
    wk.onerror = (e) => { clearTimeout(timer); wk.terminate(); reject(new Error(e.message || 'worker error')); };
    wk.postMessage(args);
  });
}

/** Start the generator worker once and let it load its modules (the start menu is showing meanwhile); the next real mine then starts faster from the cache. Never throws. */
export function warmGenerator() {
  try {
    if (typeof Worker === 'undefined') return;
    const wk = new Worker(new URL('./gen.worker.js', import.meta.url), { type: 'module' });
    const stop = () => { try { wk.terminate(); } catch (e) { /* gone */ } };
    wk.onmessage = stop; wk.onerror = stop; setTimeout(stop, 8000);
    wk.postMessage({ warm: true });
  } catch (e) { /* the real build falls back by itself */ }
}

function assemble(f, seed, boosts, meta = {}) {
  const mine = {
    seed, boosts: boosts || {}, genVersion: meta.genVersion || GEN_VERSION, genOpts: meta.genOpts || null,   /* genOpts = what deepen() needs to make more rows (v6 dev mines only) */ biome: f.biome || 'home', zones: f.zones || null, w: f.w, h: f.h, mat: f.mat, den: f.den, build: f.build, prot: f.prot,
    kind: f.kind || (f.level ? 'abandoned' : 'home'),   // 'home' = the normal mine (shop, chest, museum, beacons, elevator); 'abandoned' / 'event' = a level scene: none of those (see model/level.js, model/eventLevel.js)
    layout: f.level || null, event: f.event || null, hoard: f.hoard || null,
    collect: f.hoard ? { to: 'storage', only: new Set(Object.keys(f.hoard.cells).map(Number)) } : null,   // a cache level: seeded minerals go straight to storage, host rock gives nothing (dig.js)
    fixedTemp: f.kind === 'hoard' ? HOARD_LEVEL.TEMP_C : null,   /* a cache level: 15 C everywhere (the heat and cold meters stay empty) */ vault: f.vault || null, entrance: f.entrance || null, deco: f.deco || null,
    halo: f.halo || null,   /* Alkemia: mineral index on the rock cells of the poor-ore halo (v6 mines with the line); runtime only, regenerated with the terrain */ lodes: f.lodes || null,     /* v6 mother lodes: [{ band, mat, rarity, x0, y0, x1, y1, n }]; band = the lode's id (state.mine.lodesSeen) */ surface: f.surface, trees: f.trees.map(t => ({ ...t })), shop: f.shop, chest: f.chest, treasure: f.treasure || null,
    cam: { x: 0, y: 0 }, beacons: [], elevator: null, elevTo: null, elevReq: [], charges: [], tick: 0, digCd: 0, buildCd: 0, lastUse: false, treesChanged: false, genMs: f.ms || 0,
  };
  initPlayers(mine, newBody());              // mine.players = [the single player]; mine.player is the active player's body (model/players.js)
  initChunks(mine);
  if (wantsFog(mine)) createFog(mine);      // v6 home mines only (the level and older mines are fully visible)
  teleportToShop(mine);
  return mine;
}

/** Generate a mine. Tries a module Worker, falls back to the main thread. */
/** Level generators by mine kind (a level has its own size and no boosts; the worker dispatches the same way). */
export const LEVEL_GEN = { abandoned: generateAbandoned, event: generateEvent, hoard: generateHoard };
export async function createMine({ seed, boosts = {}, w = MINE_W, h = MINE_H, unlocked, genVersion, biome, features, chamber, kind, dev6, zones, deposits, theme, tier, plan, scale, faults = false }) {
  const lvl = !!LEVEL_GEN[kind];
  const args = kind === 'abandoned' ? { kind, seed, biome } : kind === 'event' ? { kind, seed, theme, tier, ...(scale != null ? { scale } : {}) } : kind === 'hoard' ? { kind, seed, tier, plan } : { seed, w, h, boosts, unlocked, genVersion, biome, features, chamber, dev6, zones, deposits };   // a level has its own size (data/level.js, data/eventLevel.js) and no boosts
  let f;
  if (typeof Worker !== 'undefined') { try { f = await fromWorker(args); } catch (e) { f = null; } }
  if (!f) { const t0 = Date.now(); f = lvl ? LEVEL_GEN[kind](args) : generate(args); f.ms = Date.now() - t0; }
  const rows = !lvl && genVersion >= 6;     // row-local generator: the mine can be deepened in place
  const mine = assemble(f, seed, boosts, { genVersion: lvl ? 5 : genVersion, genOpts: rows ? { seed: seed >>> 0, genVersion, boosts, unlocked, biome: f.biome, dev6: true, zones: f.zones || undefined, deposits: deposits || undefined, features: features || undefined } : null });
  mine.faults = !lvl && faults === true;   // fault seams (chunk 12): an overlay pinned per mine (state.mine.faults), the home mine only; the terrain is generated the same either way
  mine.createArgs = JSON.parse(JSON.stringify({ seed, boosts, w, h, unlocked, genVersion, biome, features, chamber, kind, dev6, zones, deposits, theme, tier, plan, scale, faults }));   // what built this mine: a multiplayer guest builds the same terrain from it (js/net)
  return mine;
}

/** Can this mine grow in place (generator v6 dev / later v6 mines)? Older mines are regenerated and their delta re-applied. */
export const canDeepen = (mine) => !!mine.genOpts && mine.kind === 'home';
/**
 * Deepen a v6 mine in place to newH rows: grow every per-cell array and the chunk bookkeeping, keep all old rows (the old floor rows are regenerated as
 * ordinary ground) and generate only the new rows. Returns false when nothing was done.
 */
export function deepen(mine, newH) {
  const oldH = mine.h, w = mine.w;
  if (!canDeepen(mine) || newH <= oldH) return false;
  const keep = Math.max(0, oldH - BEDROCK_ROWS), grow = (a, n) => { const b = new Uint8Array(w * newH); b.set(a.subarray(0, n * w)); return b; };
  mine.mat = grow(mine.mat, keep); mine.den = grow(mine.den, keep); mine.prot = grow(mine.prot, keep); mine.build = grow(mine.build, oldH);
  mine.h = newH;
  if (mine.halo) mine.halo = grow(mine.halo, keep);   // Alkemia's halo grows with the rows (generateRows recomputes it from row keep - 1)
  const t0 = Date.now();
  generateRows({ ...mine.genOpts, w, h: newH, mat: mine.mat, den: mine.den, prot: mine.prot, surface: mine.surface, halo: mine.halo || undefined }, keep, newH);
  mine.lodes = lodesFor(mine.genOpts.seed, w, newH, newH - BEDROCK_ROWS, mine.genOpts.unlocked ? new Set(mine.genOpts.unlocked.map(Number)) : null, DEPTH6, guaranteedLodes(mine.genOpts.seed, w, mine.genOpts.deposits, DEPTH6, mine.genOpts.unlocked ? new Set(mine.genOpts.unlocked.map(Number)) : null).concat(mine.genOpts.structures === false ? [] : coreLodes(mine.genOpts.seed, w, mine.genOpts.zones, zoneVer(mine.genOpts.genVersion), newH - BEDROCK_ROWS)));   // lodes the deeper floor now reaches (+ the meteorite cores of crater zones)
  mine.genMs = Date.now() - t0;
  growChunks(mine, keep);
  if (mine.faultCache) mine.faultCache.clear();   // fault bitsets of the old bottom chunks stopped at the old floor
  growFog(mine);
  return true;
}

// ---- run-length coding of a delta chunk: pairs (run length 1..255, byte)
export function rleEnc(b) {
  const out = [];
  for (let i = 0; i < b.length;) { let j = i + 1; while (j < b.length && b[j] === b[i] && j - i < 255) j++; out.push(j - i, b[i]); i = j; }
  return Uint8Array.from(out);
}
export function rleDec(r, n) {
  const out = new Uint8Array(n);
  for (let i = 0, o = 0; i + 1 < r.length && o < n; i += 2) { const end = Math.min(n, o + r[i]); out.fill(r[i + 1], o, end); o = end; }
  return out;
}
// ---- delta: changed 32x32 chunks, bytes = mat(1024) + den(1024) + build(1024), keyed by chunk index cy*cx+cx
/** @returns {{chunks:{[k:string]:string}, trees:number[]}} */
export function getDelta(mine) {
  const chunks = {}, N = CH * CH, buf = new Uint8Array(N * 3);
  for (let k = 0; k < mine.changed.length; k++) {
    if (!mine.changed[k]) continue;
    const x0 = (k % mine.cx) * CH, y0 = ((k / mine.cx) | 0) * CH;
    buf.fill(0);
    for (let ly = 0; ly < CH && y0 + ly < mine.h; ly++) for (let lx = 0; lx < CH && x0 + lx < mine.w; lx++) {
      const i = (y0 + ly) * mine.w + x0 + lx, o = ly * CH + lx;
      buf[o] = mine.mat[i]; buf[N + o] = mine.den[i]; buf[2 * N + o] = mine.build[i];
    }
    const raw = b64enc(buf), rle = mine.genVersion >= 6 ? b64enc(rleEnc(buf)) : '';
    chunks[k] = mine.genVersion >= 6 && rle.length + 2 < raw.length ? 'r:' + rle : raw;      // dug chunks are mostly air: run-length coded when that is shorter
  }
  const trees = [], gone = []; mine.trees.forEach((t, i) => { if (t.cut) trees.push(i); if (t.gone) gone.push(i); });
  const delta = { chunks, trees, gone, h: mine.h, charges: chargesDelta(mine) };
  if (mine.fog) delta.fog = encodeFog(mine);      // seen blocks (model/fog.js); a v6 delta without it starts with its changed chunks revealed
  return delta;
}

export function applyDelta(mine, delta) {
  if (!delta) return;
  const N = CH * CH, BED = MAT_INDEX.bedrock;
  const dh = Math.min(mine.h, (Number.isFinite(delta.h) && delta.h) || mine.h);     // a delta saved from a shallower mine only covers its own rows
  const chunks = delta.chunks && typeof delta.chunks === 'object' ? delta.chunks : {};   // defensive: a hand-edited / corrupt delta must not crash the load
  for (const key of Object.keys(chunks)) {
    const k = Number(key), s = chunks[key];
    if (!(Number.isInteger(k) && k >= 0 && k < mine.changed.length) || typeof s !== 'string') continue;
    const buf = s.startsWith('r:') ? rleDec(b64dec(s.slice(2)), N * 3) : b64dec(s);
    const x0 = (k % mine.cx) * CH, y0 = ((k / mine.cx) | 0) * CH;
    for (let ly = 0; ly < CH && y0 + ly < dh; ly++) for (let lx = 0; lx < CH && x0 + lx < mine.w; lx++) {
      const i = (y0 + ly) * mine.w + x0 + lx, o = ly * CH + lx;
      if (buf[o] === BED && mine.mat[i] !== BED) continue;   // the old floor opened up after deepening
      mine.mat[i] = buf[o]; mine.den[i] = buf[N + o]; mine.build[i] = buf[2 * N + o];
    }
    mine.changed[k] = 1; mine.dirtyChunk[k] = 1;
  }
  // neighbouring chunks need a fresh outline
  for (let k = 0; k < mine.changed.length; k++) if (mine.changed[k]) {
    const cx = k % mine.cx, cy = (k / mine.cx) | 0;
    for (let y = Math.max(0, cy - 1); y <= Math.min(mine.cy - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(mine.cx - 1, cx + 1); x++) mine.dirtyChunk[y * mine.cx + x] = 1;
  }
  if (mine.fog) { if (delta.fog) decodeFog(mine, delta.fog); else for (let k = 0; k < mine.changed.length; k++) if (mine.changed[k]) revealChunk(mine, k); }
  restoreCharges(mine, delta.charges);                // live charges come back with their remaining fuse
  for (const i of Array.isArray(delta.trees) ? delta.trees : []) if (Number.isInteger(i) && mine.trees[i]) mine.trees[i].cut = true;
  for (const i of Array.isArray(delta.gone) ? delta.gone : []) if (Number.isInteger(i) && mine.trees[i]) { mine.trees[i].gone = true; mine.trees[i].goneSaved = true; }
}

// ---- update
/**
 * Advance the mine by dt seconds (call at a fixed 60 Hz).
 * @param {object} input frame object from createInput().frame(); aim is in SCREEN px (or null)
 * @param {{screenToWorld:(x:number,y:number)=>{x:number,y:number}}} [view] supplied by the caller (createRenderer's
 *   screenToWorld); converts aim screen px into world cell coordinates. Without it aim is read as world cells.
 */
/**
 * Trees need ground: with both cells under the trunk dug away the tree (or stump) is gone for good.
 * A stump on ground grows back into a full tree after TREE_REGROW seconds of mine time.
 */
export function treeTick(mine, dt) {
  const w = mine.w;
  for (const t of mine.trees) {
    const r = t.y * w;
    t.gone = t.gone || t.y >= mine.h || (!mine.mat[r + t.x - 1] && !mine.mat[r + t.x]);   // sticky: sand refilling the hole won't bring it back
    if (t.gone && !t.goneSaved) { t.goneSaved = true; mine.treesChanged = true; }
    if (!t.cut || t.gone) continue;
    t.regrow = (t.regrow == null ? TREE_REGROW : t.regrow) - dt;
    if (t.regrow <= 0) { t.cut = false; t.hits = 0; t.regrow = null; mine.treesChanged = true; }
  }
}

/**
 * Advance the mine by dt seconds (call at a fixed 60 Hz).
 * Single player: updateMine(mine, state, input, dt, view): `input` is the frame of createInput().frame().
 * Many players (model/players.js): `input` is an array (index = mine.players index) or a Map(player id -> input); a missing entry is an idle input.
 * A single input object with several players drives the local player (the others idle). Each player is stepped in its own context with its own
 * per-player state view (shared/party.js playerCtx); the team-wide parts (trees, elevator, charges, sand, glint) run once per tick.
 */
export function updateMine(mine, state, input, dt, view) {
  const ps = isMulti(mine) ? mine.players : null, n = ps ? ps.length : 1;
  if (!ps && (Array.isArray(input) || input instanceof Map)) input = inputOf(input, [mine.player], 0, 0);   // the multi-input form with one player
  treeTick(mine, dt);
  attachMine(mine);                                    // sales act on the home mine (Lähde, chunk 6b)
  const lvl = isLevelMine(mine);                        // level scene: no beacons or elevator (the home mine's own live in state and stay untouched)
  const noBlast = BLAST_BANNED.has(mine.kind);          // and no explosives in the abandoned mine (rotten timbers); the event level allows them
  mine.beacons = lvl ? NO_BEACONS : state.player.beacons.placed;   // the team's beacons (a guest slice holds the host's object)
  let ins = null, sts = null;
  if (ps) {
    ins = new Array(n); sts = new Array(n);
    for (let i = 0; i < n; i++) { ins[i] = inputOf(input, ps, i, mine.localIndex | 0); sts[i] = playerCtx(state, ps[i].id).state; }
  }
  // per player: hotbar pick, then the elevator requests. The elevator: the cabin moves (and carries the riders) before the players' own physics. Inside the
  // cabin up / down drive it and the jump is suppressed while it moves (a still cabin lets Space start climbing the rails, the way out); a call from
  // outside was queued by callElevator.
  mine.elevator = lvl ? null : state.mine.elevator || null;
  let req = null;
  for (let i = 0; i < n; i++) {
    if (ps) enterPlayer(mine, i);
    const inp = ps ? ins[i] : input, pl = ps ? sts[i].player : state.player;
    if (inp.hotbar != null && inp.hotbar >= 0 && inp.hotbar < pl.hotbar.length) pl.sel = inp.hotbar;
    const r = gatherRequests(mine, (mine.player.stun || 0) > 0 ? null : inp);
    req = req ? req.concat(r) : r;
  }
  if (ps) bus.actor = null;                            // the cabin's toasts are everyone's
  updateElevator(mine, dt, req, elevSpeedOf(state), callMulOf(state));   // the mine owner's Nopeus level (single player: the player's)
  for (let i = 0; i < n; i++) {
    if (ps) enterPlayer(mine, i);
    stepPlayer(mine, ps ? sts[i] : state, ps ? ins[i] : input, dt, view, lvl, noBlast, i === 0);
  }
  if (ps) leavePlayers(mine);                          // back to the local player: previews, glint and the camera are the local player's
  tickGlint(mine, ps ? playerCtx(state, mine.player.id).state : state);
  tickCharges(mine, state, ps ? (c) => { bus.actor = c.by || HOST_ID; return playerCtx(state, c.by || HOST_ID).state; } : null);   // a blast pays its owner (and its popups are the owner's)
  bus.actor = null;
  sandStep(mine);
}

const IDLE = Object.freeze({ moveX: 0, moveY: 0, jump: false, crouch: false, use: false, aim: null, hotbar: null });
function inputOf(input, ps, i, local) {
  if (input instanceof Map) return input.get(ps[i].id) || IDLE;
  if (Array.isArray(input)) return input[i] || IDLE;
  return i === local && input ? input : IDLE;
}

/** One player's part of a tick, in that player's context (mine.player = its body, `state` = its per-player view). */
function stepPlayer(mine, state, input, dt, view, lvl, noBlast, first) {
  const pl = state.player, p = mine.player;
  const stunned = (p.stun || 0) > 0, using = !!input.use && !stunned;     // a blast stuns for 1 s: no digging, placing or moving
  mine.precise = !!input.precise;      // Shift held: dig exactly the aimed cell (findTarget skips the mineral assist)
  if (isRiding(mine, p)) {
    if (!mine.elevRode) { mine.elevRode = true; bus.emit('toast', { key: 'mine.elevatorRide' }); }
    input = { ...input, moveY: 0, crouch: false, jump: !!input.jumpKey && !mine.elevMoving };
  }
  updatePlayer(mine, state, input, dt, p);
  exposureTick(mine, state, dt, p);          // temperature exposure (heat / cold meters) and magma contact; frozen behind menus because the sim returns early there

  let aim = null;
  if (input.aim) aim = view && view.screenToWorld ? view.screenToWorld(input.aim.x, input.aim.y) : { x: input.aim.x, y: input.aim.y };
  if (aim) { p.facing = aim.x >= p.x ? 1 : -1; p.aimAng = Math.atan2(aim.y - (p.y - 5), Math.abs(aim.x - p.x) || 1e-6); }   // aim angle for the hold-tool poses: + = down
  const item = pl.hotbar[pl.sel];
  mine.buildCd = Math.max(0, (mine.buildCd || 0) - dt);
  const usable = !!TOOLS[item] && ownsTool(state, item);
  const hookTool = usable && TOOLS[item].kind === 'hook';
  if (usable && TOOLS[item].wedge) wedgeUpdate(mine, state, TOOLS[item], aim, using, dt);   // Kiila ja lekka (chunk 12): splits fault blocks, else a weak crusher
  else if (usable) digUpdate(mine, state, item, aim, using, dt);
  else {
    p.holding = false; energyTick(mine, state, null, false, dt);     // heat cools and the air tank refills with another item selected
    if (mine.pend && mine.pend.size) flushPickups(mine);
    if (lvl && LEVEL_BANNED.has(item) && using && mine.buildCd <= 0 && !mine.lastUse) { bus.emit('toast', { key: 'mine.level.noPlace' }); mine.buildCd = 0.8; }
    else if (RECIPE_INDEX[item] && using && aim && mine.buildCd <= 0 && (item !== 'elevator' || !mine.lastUse)) {   // the elevator is placed on a press, not repeated while held (no toast spam)
      const done = item === 'elevator' ? placeElevator(mine, state, aim) : placeAimed(mine, state, item, aim);
      mine.buildCd = done ? 0.4 : 0.25;
    }
  }
  // aim preview: the cells the next hit would touch (drawn by the renderer); after the hit so it shows the new state
  mine.aimPreview = usable && aim && !hookTool ? (TOOLS[item].wedge ? wedgePreview(mine, state, TOOLS[item], aim) : aimPreview(mine, state, item, aim)) : null;
  mine.buildPreview = RECIPE_INDEX[item] && aim && !(lvl && LEVEL_BANNED.has(item)) ? (item === 'elevator' ? planElevator(mine, state, aim) : planAimed(mine, state, item, aim)) : null;   // ghost of the next build
  // charges (B1): hold the button / push the right stick out to charge a throw (counted in sim ticks), release throws toward the aim; a tap shorter than tapT is a short lob.
  // Shift + press = precise placement on the aimed face, Crouch + press = a stick at the feet, the right mouse button cancels a charge (and then does not fire the hook).
  // A quick tap of the right stick that never pushed out keeps the old auto-placement.
  const charge = usable && TOOLS[item].kind === 'charge' && !noBlast;
  if (noBlast && usable && TOOLS[item].kind === 'charge' && using && !mine.lastUse && !stunned) bus.emit('toast', { key: mine.kind === 'hoard' ? 'mine.hoard.noBlast' : 'mine.level.noPlace' });
  let swallowHook = false;
  if (charge && !stunned) {
    if (mine.throwHold == null) {
      if (using && aim && !mine.lastUse) {
        if (input.precise) placeCharge(mine, state, aim);
        else if (input.crouch) placeAtFeet(mine, state);
        else { mine.throwHold = 0; mine.throwAim = aim; }
      } else if (input.tap && !(using && aim)) {
        const ox = p.x, oy = p.y - 5, f = p.facing, re = TOOLS[item].reach;
        const ta = input.tapAim ? (view && view.screenToWorld ? view.screenToWorld(input.tapAim.x, input.tapAim.y) : { x: input.tapAim.x, y: input.tapAim.y }) : null;   // the last half-pushed aim, if any
        if (ta) { p.facing = ta.x >= p.x ? 1 : -1; placeCharge(mine, state, ta); }
        else for (const a of [{ x: ox + f * re, y: oy }, { x: ox + f * re * 0.7, y: oy + re * 0.7 }, { x: ox + f * re * 0.7, y: oy - re * 0.7 }]) { if (previewCharge(mine, state, a)) { placeCharge(mine, state, a); break; } }
      }
    } else {
      if (aim) mine.throwAim = aim;
      if (input.hook) { mine.throwHold = null; swallowHook = true; }                 // right button: cancel, no stick spent
      else if (using) mine.throwHold += 1;
      else { const ticks = mine.throwHold; mine.throwHold = null; throwCharge(mine, state, mine.throwAim, ticks); }
    }
  } else mine.throwHold = null;
  mine.throwPreview = charge && !stunned && mine.throwHold != null ? previewThrow(mine, state, mine.throwAim, mine.throwHold) : null;
  mine.chargePreview = charge && aim && !stunned && input.precise ? previewCharge(mine, state, aim) : null;
  // hook: the right mouse button fires toward the cursor whatever is selected; with the hook in hand a press of the use button / the right stick fires too.
  // Firing while hooked re-aims (a hit re-attaches, a miss keeps the current hook). A touch shot tries a few nearby angles. The release button / re-tapping the slot lets go.
  tickHookFx(p, dt);
  const owns = ownsTool(state, 'hook');
  if (owns && !stunned && aim && !swallowHook && (input.hook || (hookTool && using && !mine.lastUse))) fireHook(mine, state, aim, !!input.touch && !input.hook);
  mine.hookPreview = hookTool && aim && !stunned ? previewHook(mine, state, aim, !!input.touch) : null;
  if (input.scan && !stunned) {
    const r = tryScan(mine, state);
    if (r.ok && !r.markers.length) bus.emit('toast', { key: 'mine.scanNone' });
    else if (!r.ok && r.reason === 'cooldown') bus.emit('toast', { key: 'mine.scanCooldown', vars: { n: Math.ceil(r.left) } });
  }
  tickScan(mine, dt);
  fogTick(mine, beamLen(state), p, first);   // every player's lamp reveals the shared fog
  mine.lastUse = !!input.use;
}

/** Kimallus (6b deposit mechanic + the chunk-10 workshop line): the glinting cells near the player, refreshed every GLINT.every ticks; mine.glint = flat [x, y, mat, ...] for the renderer
 *  (js/mine/art/glint.js). Both sources share one list (a mineral both cover uses the longer range). Without either source the mine keeps none. Never touches the fog. */
export function tickGlint(mine, state) {
  const rt = mineLines(mine, state), rareM = glintRadiusM(state);
  if (!rt.glint.length && !(rareM > 0)) { if (mine.glint) mine.glint = null; return; }
  mine.glintN = (mine.glintN || 0) + 1;
  if (mine.glint && mine.glintN < GLINT.every) return;
  const key = rt.glint.join(',') + '|' + rareM;   // the range table changes only with the deposit lines or the workshop level
  if (mine.glintKey !== key) { mine.glintKey = key; mine.glintR = glintRanges(rt.glint, rareM); }
  mine.glintN = 0; mine.glint = glintCellsR(mine, mine.glintR, mine.player.x, mine.player.y - 5);
}

export { nearElevator, callElevator };

// ---- shop / chest / beacons. Each check takes the body to test (default mine.player = the local player outside updateMine): the shop serves the player standing at it.
export function nearShop(mine, p = mine.player) {
  if (!mine.shop) return false;
  const cx = (mine.shop.x0 + mine.shop.x1) / 2;
  return Math.abs(p.x - cx) < 14 && p.y <= mine.shop.y + 1.5 && p.y > mine.shop.y - 14;
}
export function nearChest(mine, p = mine.player) {
  if (!mine.chest) return false;
  return Math.abs(p.x - mine.chest.x) < 8 && Math.abs(p.y - mine.chest.y) < 6;
}
/** Museum zone (see museumSite): within 10 cells of its centre, standing on the ground in front of it. */
export function nearMuseum(mine, p = mine.player) {
  if (!mine.shop) return false;
  const s = mine.museumSite || (mine.museumSite = museumSite(mine));
  return Math.abs(p.x - s.cx) < 10 && p.y <= s.low + 1.5 && p.y > s.y - 14;
}
/** Index of the placed beacon within 6 cells of the player, or -1. */
export function nearBeacon(mine, p = mine.player) {
  for (let i = 0; i < mine.beacons.length; i++) {
    const b = mine.beacons[i];
    if (Math.abs(p.x - b.x) < 6 && Math.abs(p.y - (b.y + 1)) < 6) return i;
  }
  return -1;
}
function put(mine, x, y, p = mine.player) {
  p.x = x; p.y = y; p.vx = p.vy = 0; p.climbing = false; p.onGround = false; p.hook = null;
  if (p === localPlayer(mine)) mine.cam.snap = true;   // only the followed player's jump snaps the camera
}
export function teleportToShop(mine, p = mine.player) { if (mine.entrance) put(mine, mine.entrance.x, mine.entrance.y, p); else put(mine, mine.shop.x1 + 2, mine.shop.y, p); }   // a level has no shop: its "home" spot is the entrance
export function teleportToBeacon(mine, i, p = mine.player) {
  const b = mine.beacons[i];
  if (b) put(mine, b.x + 0.0, b.y + 1, p);   // stands in front of the beacon base
}
