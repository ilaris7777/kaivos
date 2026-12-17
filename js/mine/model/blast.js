// Dynamite (plan-tools.md T2): place a charge on the aimed rock face, count its fuse in sim ticks, blow a crater. Pure model, DOM-free.
// Everything here is deterministic from (mine.seed, mine.tick, the cells): rubble uses hash32, nothing uses Math.random or the wall clock.
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { TOOLS, BOUNCE_LIMIT } from '../data/tools.js';
import { RECIPE_INDEX } from '../data/recipes.js';
import { bus } from '../../shared/bus.js';
import { tuning } from '../../shared/dev/tuning.js';
import { hash32 } from '../../shared/rng.js';
import { touch } from './sand.js';
import { revealCircle } from './fog.js';
import { addItem } from './backpack.js';
import { findTarget, hitStrength, yieldAmount, reportPickup, rollRockDrops, noteEventDug, TREE_WOOD } from './dig.js';
import { mineLines } from './runtime6.js';
import { canAfford, spend, costOf, inLevel, B_LADDER, B_PLATFORM, B_ROPE, B_SHAFT } from './build.js';
import { ELEV } from './elevator.js';
import { blastImpulse } from './physics.js';
import { bodies, isMulti } from './players.js';
import { flyTick, launchOf, predictArc, powerOf, THROW } from './throw.js';
import { makeScratch, blastWave, gasFlood, gasReached, gasPressure } from './wave.js';
import { toolGain } from '../../shop/data/upgrades.js';
import { perkValue } from '../../shop/data/perks.js';

const BEDROCK = MAT_INDEX.bedrock, MAGMA = MAT_INDEX.magma, GRAVEL = MAT_INDEX.gravel;
const B = TOOLS.dynamite.blast, G = B.gas, WV = B.wave;
const KIND = { [B_LADDER]: 'ladder', [B_PLATFORM]: 'platform', [B_ROPE]: 'rope' };
const r2 = (v) => Math.round(v * 100) / 100;
const toast = (key) => bus.emit('toast', { key });
const lvl = (state, line) => Math.max(0, Math.min(15, (state.player.upgrades && state.player.upgrades[line]) || 0));

/** Blast radius in cells: base (tuning) + the Säde line's gain (0.6 per level to 5, 0.3 per level after: 14 at level 15 with the base 8). */
export const blastRadius = (state) => tuning.blastRadius + toolGain(B.radiusLine, lvl(state, B.radiusLine));
/** Share of an ore / gem cell's normal yield a blast gives: 60 % + 4 % per level of Saanto to level 5 (80 %), +1 % per level after (90 % at 15). */
export const blastYield = (state) => B.yieldBase + toolGain(B.yieldLine, lvl(state, B.yieldLine));
/** Fuse length in sim ticks (210 = 3.5 s at 60 Hz). */
/** Siisti räjähdys (blastRadius perk): the share of fractured stone that turns to gravel, 55 % base, 30 % with the perk. Radius, pressure, gas and crater size are untouched. */
export const rubbleShare = (state) => perkValue(state, 'blastRadius') || B.rubble;
/** Ehjät kiteet (blastYield perk): gem-class cells give 100 % of a blast; ore and valuable stone keep the line's share. */
export const gemYield = (state, yieldFrac) => (perkValue(state, 'blastYield') ? Math.max(yieldFrac, perkValue(state, 'blastYield')) : yieldFrac);
export const fuseTicks = () => Math.max(1, Math.round(tuning.fuseTicks));

/** Where a charge would go for this aim: the open cell in front of the aimed rock face within reach, or null. { x, y, face:{x,y} } */
export function chargeSpot(mine, state, aim) {
  if (!aim) return null;
  const t = findTarget(mine, state, TOOLS.dynamite, aim.x, aim.y);
  if (!t || t.kind !== 'cell') return null;
  for (let k = 0.5; k <= 3; k += 0.5) {                       // step back from the face along the ray to the first open cell
    const cx = Math.floor(t.x + 0.5 - t.dx * k), cy = Math.floor(t.y + 0.5 - t.dy * k);
    if (cx < 0 || cy < 0 || cx >= mine.w || cy >= mine.h) return null;
    if (!mine.mat[cy * mine.w + cx]) return { x: cx, y: cy, face: { x: t.x, y: t.y } };
  }
  return null;
}

/** True when a live charge lies within 2 cells (Chebyshev) of the spot: charges never stack on one place. */
const nearCharge = (mine, spot) => (mine.charges || []).some((o) => Math.abs(o.x - spot.x) <= 2 && Math.abs(o.y - spot.y) <= 2);

/** Ghost for the renderer while the kit is in hand: { x, y, r, ok, why } (ring of the blast radius at the would-be position). */
export function previewCharge(mine, state, aim) {
  const spot = chargeSpot(mine, state, aim), n = mine.charges ? mine.charges.length : 0;
  const ok = !!spot && n < B.maxLive && !nearCharge(mine, spot) && canAfford(state, { dynamite: 1 }, mine);
  return spot ? { x: spot.x, y: spot.y, r: blastRadius(state), ok } : null;
}

/** Place a charge (one stick, storage first). Returns the charge or null (with a toast). At most B.maxLive live. */
export function placeCharge(mine, state, aim) {
  if (!mine.charges) mine.charges = [];
  if (mine.charges.length >= B.maxLive) { bus.emit('toast', { key: 'mine.chargeLimit', vars: { n: B.maxLive } }); return null; }
  if (!canAfford(state, { dynamite: 1 }, mine)) { toast('mine.noDynamite'); return null; }
  const spot = chargeSpot(mine, state, aim);
  if (!spot) { toast('mine.chargeNoFace'); return null; }
  if (nearCharge(mine, spot)) { toast('mine.chargeNear'); return null; }
  spend(state, { dynamite: 1 }, mine);
  mine.chargeSeq = (mine.chargeSeq | 0) + 1;                     // per-mine placement counter: saved with the charge, seeds its rubble
  const c = { x: spot.x, y: spot.y, fuse: fuseTicks(), n: mine.chargeSeq };
  const nrm = deriveNormal(mine, c.x, c.y, spot.face);
  if (nrm) stickTo(mine, c, { cx: c.x, cy: c.y, nx: nrm.nx, ny: nrm.ny, x: c.x + 0.5 + nrm.nx * -0.5, y: c.y + 0.5 + nrm.ny * -0.5 });
  if (isMulti(mine)) c.by = mine.player.id;      // the owner (multiplayer): the blast's minerals go to its backpack (runtime only, not in the delta)
  mine.charges.push(c);
  bus.emit('charge', { x: c.x + 0.5, y: c.y + 0.5 });
  return c;
}

// ---- stuck / flying charges (B1). A charge is { x, y (its air cell), fuse, n } plus, once stuck, the face normal { nx, ny } and the hit point { hx, hy }; a flying one carries fly = { x, y, vx, vy, age }.
// A charge with neither (a bare { x, y, fuse }, e.g. from a test) simply hovers: it has no anchor to lose.
const solidCell = (mine, x, y) => x < 0 || x >= mine.w || y >= mine.h || (y >= 0 && mine.mat[y * mine.w + x] !== 0);
const NEIGH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** The face normal of a charge in air cell (x, y): the solid 4-neighbour (+x, -x, +y, -y); with several, the one nearest `prefer` (a face cell). Returns { nx, ny } (pointing from the face into the air) or null. */
export function deriveNormal(mine, x, y, prefer) {
  let best = null, bd = Infinity;
  for (const [dx, dy] of NEIGH) {
    if (!solidCell(mine, x + dx, y + dy)) continue;
    const d = prefer ? Math.hypot(x + dx - prefer.x, y + dy - prefer.y) : 0;
    if (d < bd - 1e-9) { bd = d; best = { nx: -dx || 0, ny: -dy || 0 }; }
  }
  return best;
}
/** The cell a charge hangs on (its face cell) holds when it is rock, protected, the world edge, or a platform under a charge standing on top of it. */
const anchorHolds = (mine, c) => {
  const fx = c.x - c.nx, fy = c.y - c.ny;
  if (solidCell(mine, fx, fy)) return true;
  return c.ny === -1 && fy >= 0 && fy < mine.h && fx >= 0 && fx < mine.w && mine.build[fy * mine.w + fx] === 2;
};
/** Stick a charge at a hit { cx, cy, nx, ny, x, y }; a stick on magma has its fuse cut to B.throw.magmaFuse ticks. */
function stickTo(mine, c, hit) {
  c.x = hit.cx; c.y = hit.cy; c.nx = hit.nx; c.ny = hit.ny; c.hx = hit.x; c.hy = hit.y; delete c.fly;
  const fx = c.x - c.nx, fy = c.y - c.ny;
  if (fx >= 0 && fx < mine.w && fy >= 0 && fy < mine.h && mine.mat[fy * mine.w + fx] === MAGMA && c.fuse > THROW.magmaFuse) {
    c.fuse = THROW.magmaFuse; bus.emit('sizzle', { x: c.x + 0.5, y: c.y + 0.5 });
  }
}
/** Start (or restart) a charge flying from a point with a velocity. */
function setFlying(c, x, y, vx, vy) {
  c.fly = { x, y, vx, vy, age: 0 }; c.x = Math.floor(x); c.y = Math.floor(y);
  delete c.nx; delete c.ny; delete c.hx; delete c.hy;
}

/**
 * Throw one stick (storage first) toward the world point `aim` after holding for `ticks` sim ticks: it flies along a gravity arc and sticks to the first surface; the fuse starts now.
 * Returns the charge or null (with a toast). At most B.maxLive live, flying ones included.
 */
export function throwCharge(mine, state, aim, ticks) {
  if (!mine.charges) mine.charges = [];
  if (mine.charges.length >= B.maxLive) { bus.emit('toast', { key: 'mine.chargeLimit', vars: { n: B.maxLive } }); return null; }
  if (!canAfford(state, { dynamite: 1 }, mine)) { toast('mine.noDynamite'); return null; }
  spend(state, { dynamite: 1 }, mine);
  mine.chargeSeq = (mine.chargeSeq | 0) + 1;
  const L = launchOf(mine, aim, Math.max(0, Math.min(ticks | 0, Math.round(THROW.chargeT * 60))));
  const c = { x: 0, y: 0, fuse: fuseTicks(), n: mine.chargeSeq };
  setFlying(c, L.x, L.y, L.vx, L.vy);
  if (isMulti(mine)) c.by = mine.player.id;      // the owner (multiplayer): the blast's minerals go to its backpack (runtime only, not in the delta)
  mine.charges.push(c);
  bus.emit('charge', { x: L.x, y: L.y });
  return c;
}

/** Drop a stick at the feet (Crouch + press): a charge on the floor cell under the player's centre column; in mid-air it just falls from there. */
export function placeAtFeet(mine, state) {
  if (!mine.charges) mine.charges = [];
  if (mine.charges.length >= B.maxLive) { bus.emit('toast', { key: 'mine.chargeLimit', vars: { n: B.maxLive } }); return null; }
  if (!canAfford(state, { dynamite: 1 }, mine)) { toast('mine.noDynamite'); return null; }
  const p = mine.player, x = Math.max(0, Math.min(mine.w - 1, Math.floor(p.x))), y = Math.max(0, Math.min(mine.h - 1, Math.ceil(p.y - 1e-3) - 1));
  spend(state, { dynamite: 1 }, mine);
  mine.chargeSeq = (mine.chargeSeq | 0) + 1;
  const c = { x, y, fuse: fuseTicks(), n: mine.chargeSeq };
  if (solidCell(mine, x, y + 1) || mine.build[Math.min(mine.h - 1, y + 1) * mine.w + x] === 2) stickTo(mine, c, { cx: x, cy: y, nx: 0, ny: -1, x: x + 0.5, y: y + 1 });
  else setFlying(c, x + 0.5, y + 0.5, 0, 0);
  if (isMulti(mine)) c.by = mine.player.id;      // the owner (multiplayer): the blast's minerals go to its backpack (runtime only, not in the delta)
  mine.charges.push(c);
  bus.emit('charge', { x: c.x + 0.5, y: c.y + 0.5 });
  return c;
}

/** Arc preview while charging: { pts, hit, ring: { x, y, r, H, kind } } (kind: 'tight' hole / pocket, 'tunnel' player-sized tunnel, 'open' cavern / surface) for the renderer, or null. `ticks` = hold so far. */
export function previewThrow(mine, state, aim, ticks) {
  if (!aim) return null;
  const a = predictArc(mine, aim, ticks), n = mine.charges ? mine.charges.length : 0;
  const ok = n < B.maxLive && canAfford(state, { dynamite: 1 }, mine);
  const key = a.hit ? a.hit.cy * mine.w + a.hit.cx : -1, cache = mine.gasCache;
  let H = cache && cache.key === key && a.hit ? cache.H : null, kind = H != null ? cache.kind : null;
  if (H == null && a.hit) { const f = confinementInfo(mine, a.hit.cx, a.hit.cy); H = f.H; kind = f.kind; mine.gasCache = { key, H, kind }; }
  return { pts: a.pts, ok, power: powerOf(ticks), ring: a.hit ? { x: a.hit.cx, y: a.hit.cy, r: blastRadius(state), H, kind } : null };
}

// ---- pressure-wave parameters and the shared scratch (one blast at a time: the wave never allocates)
const scratch = makeScratch();
const WP = { A: 14, aExp: 0, V0: 0, alpha: 0, Vref: 0, gamma: 0, gasTau: 1, hMin: 0, hMax: 1, gasR: 0, gasCap: 0, tau: 0.91, beta: 1, capR: 1.6, kE: 7.2, refH: 5, hExp: 0.35 };
/** The wave constants: tools.js blast.wave + blast.gas, with the F4 sliders waveA and waveTau. A reused object (never keep it). */
function waveParams() {
  Object.assign(WP, WV, { Vref: G.vRef, gamma: G.gamma, gasTau: G.gasTau, hMin: G.hMin, hMax: G.hMax, gasR: G.gasR, gasCap: G.gasCap });
  WP.A = tuning.waveA; WP.tau = tuning.waveTau;
  return WP;
}
/** Number of air cells the gas of a blast at (x, y) reaches (8-neighbour flood by walking distance, no squeezing diagonally between two solid cells, within G.gasR cells, at most G.gasCap). Sky counts as air. */
export function gasVolume(mine, x, y) { return gasFlood(mine, x, y, waveParams(), scratch).V; }
/** { H, kind } of a blast spot: kind 'tight' (a drill hole or pocket: H >= G.tightH), 'open' (a cavern or the surface: gas cells within gasR > G.openVe), else 'tunnel' (a player-sized tunnel: the baseline). */
export function confinementInfo(mine, x, y) {
  const f = gasFlood(mine, x, y, waveParams(), scratch);
  return { H: f.H, kind: f.H >= G.tightH ? 'tight' : f.V > G.openVe ? 'open' : 'tunnel' };
}
/** Confinement H of a blast spot (the wave's holding factor): 0.9 in a drill hole .. 0.34 in the open. */
export function confinement(mine, x, y) { return gasFlood(mine, x, y, waveParams(), scratch).H; }

/** Advance every live charge by one sim tick (stateOf(c), multiplayer: the per-player state of the charge's owner, who gets its minerals): a flying one moves (and sticks at its first surface), a stuck one checks its anchor (dug away: it falls); a charge whose fuse reaches 0 blows. Returns the number of blasts this tick. */
export function tickCharges(mine, state, stateOf = null) {
  mine.tick = (mine.tick || 0) + 1;
  const list = mine.charges;
  if (!list || !list.length) return 0;
  const due = [];
  for (const c of list.slice()) {
    if (c.fly) { if (!flyCharge(mine, stateOf ? stateOf(c) : state, c)) continue; }
    else if (c.buried) {                                                          // a charge sand rolled over in flight: while the sand covers its cell it stays put; once the cell is air it hangs on a neighbouring face or falls
      if (mine.mat[c.y * mine.w + c.x] === 0) {
        delete c.buried; const nm = deriveNormal(mine, c.x, c.y);
        if (nm) stickTo(mine, c, { cx: c.x, cy: c.y, nx: nm.nx, ny: nm.ny, x: c.x + 0.5 - nm.nx * 0.5, y: c.y + 0.5 - nm.ny * 0.5 }); else setFlying(c, c.x + 0.5, c.y + 0.5, 0, 0);
      }
    }
    else if (c.nx !== undefined && mine.mat[c.y * mine.w + c.x] === 0 && !anchorHolds(mine, c)) setFlying(c, c.x + 0.5, c.y + 0.5, 0, 0);   // buried charges (rock / sand in their own cell) stay put
    c.fuse -= 1;
    if (c.fuse <= 0) due.push(c);
    else if (c.fuse % 6 === 0) bus.emit('fuse', { x: c.x + 0.5, y: c.y - 0.5, fuse: c.fuse });
  }
  let n = 0;
  for (const c of due) {                                                          // at most WV.maxPerTick blasts per tick (bounds the cost of one tick); the rest wait one tick
    if (!list.includes(c)) continue;                                              // a chained neighbour may have blown already: it is no longer in the list
    if (n >= WV.maxPerTick) { c.fuse = 1; continue; }
    explode(mine, stateOf ? stateOf(c) : state, c); n++;
  }
  return n;
}
/** One tick of a flying charge. Returns false when it was removed (flew too long: the stick goes back to storage). */
function flyCharge(mine, state, c) {
  const s = c.fly;
  if (s.y >= 0 && s.y < mine.h && s.x >= 0 && s.x < mine.w && mine.mat[Math.floor(s.y) * mine.w + Math.floor(s.x)] !== 0) {   // sand rolled over it: buried, it stays and blows fully confined
    c.x = Math.floor(s.x); c.y = Math.floor(s.y); delete c.fly; c.buried = true; return true;     // buried: no face normal; when the sand moves off, tickCharges re-derives one (or lets it fall)
  }
  if (++s.age > THROW.maxFlight * 60) { mine.charges.splice(mine.charges.indexOf(c), 1); const bag = inLevel(mine) ? state.backpack : state.storage; bag.items.dynamite = (bag.items.dynamite || 0) + 1; return false; }
  const hit = flyTick(mine, s);
  if (hit) stickTo(mine, c, hit);
  else { c.x = Math.floor(s.x); c.y = Math.floor(s.y); }
  return true;
}

/**
 * Blow one charge: crush every cell inside the radius that a power-7 hit would break (s >= 0.22), give ore / gem cells their yield, turn part of the
 * stone in the outer ring into gravel rubble (falls by itself through the sand sim), destroy ladders / platforms / ropes / elevator rails (50 % of the wood back; the cabin itself is an entity and survives),
 * fell trees, set neighbouring charges off, and throw the player back. Bedrock, protected ground and beacons are never touched.
 */
export function explode(mine, state, c) {
  const list = mine.charges || [];
  const at = list.indexOf(c); if (at >= 0) list.splice(at, 1);
  const tool = TOOLS.dynamite, r = blastRadius(state), yieldFrac = blastYield(state);
  const ccx = c.x + 0.5, ccy = c.y + 0.5;
  const seed = hash32((mine.seed >>> 0) ^ Math.imul((c.n | 0) + 1, 0x9e3779b1), c.x, c.y);     // mine seed + charge position + placement counter (all saved): the same blast always leaves the same rubble
  const rt = mineLines(mine, state), drops = !!(rt.malmisade || rt.alkemia), extra = drops ? new Float32Array(MATERIALS.length) : null;
  const gains = new Map(), structs = { ladder: 0, platform: 0, rope: 0, shaft: 0 };
  const acc = { mine, tool, c, r, ccx, ccy, seed, rt, drops, extra, gains, structs, yieldFrac, rubbleP: rubbleShare(state), gemFrac: gemYield(state, yieldFrac), cleared: 0, rubble: 0, x0: mine.w, y0: mine.h, x1: -1, y1: -1 };
  if (crushModel !== waveCrush) acc.H = confinement(mine, c.x, c.y);   // another model has no gas flood of its own: measure the spot before it changes the cells
  crushModel(acc);                                             // the destruction model (the pressure wave; circleCrush is the old one) fills gains / structs / counts / the touched box and H
  const { cleared, rubble, x0, y0, x1, y1 } = acc;
  const H = acc.H;                                             // how tightly the gas was held (scales the push on the player)
  if (x1 >= 0) touch(mine, x0, y0, x1, y1);
  if (mine.fog) { revealCircle(mine, ccx, ccy, r + 1); mine.fog.pend = true; }
  // loot: ore / gem / valuable stone into the backpack, most valuable stack first (a nearly full pack keeps the best); ties by material id
  const worth = (m) => MATERIALS[m].price * gains.get(m);
  for (const m of [...gains.keys()].sort((a, b) => worth(b) - worth(a) || a - b)) { const amount = gains.get(m), got = addItem(state, m, amount); noteEventDug(mine, state, m, got); reportPickup(m, MATERIALS[m].id, amount, got); }
  if (drops) for (let m = 1; m < extra.length; m++) if (extra[m]) { const got = addItem(state, m, extra[m]); noteEventDug(mine, state, m, got); reportPickup(m, MATERIALS[m].id, extra[m], got); }
  // structures: 50 % of the wood back to storage; the share of `built` that was spent on them is released. In a level: back into the backpack, `built` (home) untouched
  let wood = 0, backRope = 0;
  const lvl = inLevel(mine), home = lvl ? null : state.mine, back = lvl ? state.backpack : state.storage;
  for (const kind of Object.keys(structs)) {
    const n = structs[kind]; if (!n) continue;
    if (kind === 'shaft') {                              // elevator rails: 0.05 wood per cell, half back; the cabin and the station are entities / art and are never touched
      const share = r2(n * ELEV.woodPerCell);
      wood += r2(share * B.refund);
      if (home) home.built = Math.max(0, r2((home.built || 0) - share));
      continue;
    }
    const rc = RECIPE_INDEX[kind], per = rc.size.w * rc.size.h, cost = costOf(state, kind);
    if (cost.rope) backRope += Math.floor(n / per * B.refund * cost.rope);       // whole ropes only (n cells of a 40-cell rope)
    if (cost.wood) {
      const share = cost.wood * n / per, back = r2(share * B.refund);
      wood += back;
      if (home) home.built = Math.max(0, r2((home.built || 0) - share));
    }
  }
  if (backRope > 0) { back.items.rope = (back.items.rope || 0) + backRope; bus.emit('pickup', { mat: 'rope', id: 'rope', amount: backRope }); }
  if (wood > 0) { back.items.wood = r2((back.items.wood || 0) + wood); bus.emit('pickup', { mat: 'wood', id: 'wood', amount: wood }); }
  // trees in the radius are felled (cacti and shrubs give nothing)
  let trees = 0;
  for (const tr of mine.trees || []) {
    if (tr.cut || tr.gone) continue;
    if (Math.hypot(tr.x - ccx, tr.y - 2 - ccy) > r) continue;
    if (acc.wave && !gasReached(acc.wave, Math.floor(tr.x), Math.floor(tr.y - 2))) continue;      // only trees the gas reached
    tr.cut = true; mine.treesChanged = true; trees++;
    if (!tr.kind) { const got = addItem(state, 'wood', TREE_WOOD); reportPickup('wood', 'wood', TREE_WOOD, got); }
  }
  // chain reaction: charges inside the radius go off a few ticks later (a visible ripple)
  for (const o of list) if (Math.hypot(o.x + 0.5 - ccx, o.y + 0.5 - ccy) <= r) o.fuse = Math.min(o.fuse, B.chain);
  let knocked = false;
  for (const p of bodies(mine)) if (blastImpulse(mine, ccx, ccy, r, H, p) > 0) knocked = true;   // every player in range is thrown
  bus.emit('blast', { x: ccx, y: ccy, r, n: cleared + rubble, rubble, knocked });
  return { cleared, rubble, structs, wood, trees, gains, knocked };
}

// ---- the destruction model. A model is a function(acc) that breaks cells and records them in acc (gains, structs, cleared, rubble, x0..y1 = touched box).
/** Today's model: every cell inside the radius that a power-7 hit would break (hitStrength >= 0.22) is crushed; 55 % of the stone in the outer ring becomes gravel. */
export function circleCrush(acc) {
  const { mine, tool, c, r, ccx, ccy, seed, rt, drops, extra, gains, structs, yieldFrac, rubbleP, gemFrac } = acc;
  const { w, h, mat, den, build, prot, surface } = mine, ringFrom = (1 - B.ring) * r;
  let cleared = 0, rubble = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  const R = Math.ceil(r);
  for (let y = Math.max(0, c.y - R); y <= Math.min(h - 1, c.y + R); y++) {
    for (let x = Math.max(0, c.x - R); x <= Math.min(w - 1, c.x + R); x++) {
      const dx = x + 0.5 - ccx, dy = y + 0.5 - ccy, d = Math.hypot(dx, dy);
      if (d > r) continue;
      const i = y * w + x, m = mat[i];
      const b = build[i];
      if (b === B_SHAFT && mine.elevator && y === mine.elevator.top) { /* the station row is immune */ }
      else if (b === B_LADDER || b === B_PLATFORM || b === B_ROPE || b === B_SHAFT) { structs[b === B_SHAFT ? 'shaft' : KIND[b]]++; build[i] = 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (!m || m === BEDROCK || m === MAGMA || prot[i]) continue;   // bedrock and magma survive every blast
      if (hitStrength(tool, m, (y - surface[x]) / 4, 0, mine.genVersion) < BOUNCE_LIMIT) continue;      // too hard even for a blast: survives
      const mm = MATERIALS[m], cls = mm.cls, loot = !mm.filler && (cls === 'ore' || cls === 'gem' || (cls === 'stone' && mm.price >= B.lootPrice));   // valuable stone (bog oak, marble...) is loot, not rubble
      if (loot) gains.set(m, (gains.get(m) || 0) + yieldAmount(den[i], m, mine.boosts) * (cls === 'gem' ? gemFrac : yieldFrac));
      if (!loot && d > ringFrom && cls === 'stone' && hash32(seed, x, y) % 1000 < rubbleP * 1000) { mat[i] = GRAVEL; den[i] = Math.max(1, Math.round(den[i] * B.rubbleDen)); rubble++; }   // thin gravel: nearly worthless, falls like sand
      else { mat[i] = 0; den[i] = 0; cleared++; if (drops && !loot) rollRockDrops(mine, rt, i, x, y, m, extra); }   // Mythic drops (6b): same per-cell roll as a dug cell, so a cell never pays twice
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  acc.cleared = cleared; acc.rubble = rubble; acc.x0 = x0; acc.y0 = y0; acc.x1 = x1; acc.y1 = y1;
}

/**
 * The pressure wave (B2): the gas floods the open cells, then the crush front breaks rock strongest first (see wave.js). Breaks the same kind of cells circleCrush does (never bedrock, magma, protected
 * ground or anything a power-7 hit cannot break), gives loot / rubble / drops by the same rules, and destroys structures in gas of pressure >= structP within r. Sets acc.H (confinement) and acc.wave (the scratch).
 */
export function waveCrush(acc) {
  const { mine, tool, c, r, ccx, ccy, seed, rt, drops, extra, gains, structs, yieldFrac, rubbleP, gemFrac } = acc;
  const { w, mat, den, build } = mine, P = waveParams(), sc = blastWave(mine, c.x, c.y, r, P, scratch, tool);
  let cleared = 0, rubble = 0, x0 = w, y0 = mine.h, x1 = -1, y1 = -1;
  const r2c = r * r;
  const struct = (gi, x, y) => {                                         // a ladder / platform / rope / rail cell inside the blast
    const b = build[gi];
    if (b === B_SHAFT && mine.elevator && y === mine.elevator.top) return;   // the station row is immune
    if (b !== B_LADDER && b !== B_PLATFORM && b !== B_ROPE && b !== B_SHAFT) return;
    const dx = x + 0.5 - ccx, dy = y + 0.5 - ccy;
    if (dx * dx + dy * dy > r2c) return;
    structs[b === B_SHAFT ? 'shaft' : KIND[b]]++; build[gi] = 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  };
  for (let k = 0; k < sc.nGas; k++) {
    const gi = sc.gas[k]; if (gi < 0 || !build[gi] || sc.gasP[k] < WV.structP) continue;
    struct(gi, gi % w, (gi / w) | 0);
  }
  for (let k = 0; k < sc.nBroken; k++) {
    const gi = sc.broken[k], x = gi % w, y = (gi / w) | 0, m = mat[gi];
    if (build[gi]) struct(gi, x, y);
    const mm = MATERIALS[m], cls = mm.cls, loot = !mm.filler && (cls === 'ore' || cls === 'gem' || (cls === 'stone' && mm.price >= B.lootPrice));
    if (loot) gains.set(m, (gains.get(m) || 0) + yieldAmount(den[gi], m, mine.boosts) * (cls === 'gem' ? gemFrac : yieldFrac));
    if (!loot && cls === 'stone' && sc.brokenW[k] < WV.rubbleW * sc.brokenR[k] && hash32(seed, x, y) % 1000 < rubbleP * 1000) { mat[gi] = GRAVEL; den[gi] = Math.max(1, Math.round(den[gi] * B.rubbleDen)); rubble++; }
    else { mat[gi] = 0; den[gi] = 0; cleared++; if (drops && !loot) rollRockDrops(mine, rt, gi, x, y, m, extra); }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  acc.cleared = cleared; acc.rubble = rubble; acc.x0 = x0; acc.y0 = y0; acc.x1 = x1; acc.y1 = y1; acc.H = sc.H; acc.wave = sc;
}
let crushModel = waveCrush;
/** Swap the destruction model (null = the pressure wave). */
export function setCrushModel(f) { crushModel = f || waveCrush; }

// ---- save / load: live charges are saved with their remaining fuse (inside the mine delta, they belong to the terrain they sit in)
const r3 = (v) => Math.round(v * 1000) / 1000;
export const chargesDelta = (mine) => (mine.charges || []).map((c) => {
  const o = { x: c.x, y: c.y, f: c.fuse, n: c.n | 0 };
  if (c.nx !== undefined) { o.nx = c.nx; o.ny = c.ny; }
  if (c.fly) o.fl = [r3(c.fly.x), r3(c.fly.y), r3(c.fly.vx), r3(c.fly.vy)];
  return o;
});
export function restoreCharges(mine, arr) {
  mine.charges = []; mine.chargeSeq = 0;
  for (const c of Array.isArray(arr) ? arr : []) {
    if (mine.charges.length >= B.maxLive) break;
    if (!(Number.isInteger(c && c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0 && c.x < mine.w && c.y < mine.h && Number.isFinite(c.f))) continue;
    const n = Number.isInteger(c.n) && c.n > 0 ? c.n : 0;
    const o = { x: c.x, y: c.y, fuse: Math.max(1, Math.min(fuseTicks(), Math.floor(c.f))), n };
    const fl = c.fl;
    if (Array.isArray(fl) && fl.length === 4 && fl.every(Number.isFinite) && fl[0] >= 0 && fl[0] < mine.w && fl[1] >= -50 && fl[1] < mine.h) {      // still in flight when saved
      const v = Math.hypot(fl[2], fl[3]), k = v > THROW.vCap ? THROW.vCap / v : 1;
      setFlying(o, fl[0], fl[1], fl[2] * k, fl[3] * k);
    } else if (mine.mat[o.y * mine.w + o.x] === 0) {                                  // stuck: a saved normal, else (old save) the first solid neighbour; none = it falls
      const nm = Number.isInteger(c.nx) && Number.isInteger(c.ny) && Math.abs(c.nx) + Math.abs(c.ny) === 1 ? { nx: c.nx, ny: c.ny } : deriveNormal(mine, o.x, o.y);
      if (nm) { o.nx = nm.nx; o.ny = nm.ny; o.hx = o.x + 0.5 - nm.nx * 0.5; o.hy = o.y + 0.5 - nm.ny * 0.5; }
      else setFlying(o, o.x + 0.5, o.y + 0.5, 0, 0);
    }
    mine.charges.push(o); mine.chargeSeq = Math.max(mine.chargeSeq | 0, n);
  }
}
/** Give the sticks of every live charge back to storage (a mine that is thrown away, or a save whose terrain no longer matches). */
export function refundCharges(mine, state) {
  const n = mine.charges ? mine.charges.length : 0;
  if (n) { const bag = inLevel(mine) ? state.backpack : state.storage; bag.items.dynamite = (bag.items.dynamite || 0) + n; }   // a level's sticks came from the backpack
  mine.charges = [];
  return n;
}
