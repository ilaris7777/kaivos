import { ringAt } from './mapgen.js';
import { hexOf, fullHexOf } from './mapApi.js';
import { key } from './hex.js';
import { needsUnlock, GEN_VERSION } from '../../mine/model/gen.js';
import { COLLECTION } from '../data/quality.js';
import { chamberSpot } from '../../mine/model/features.js';
import { geodeDensity } from '../../mine/model/gen6deep.js';
import { newMineWidth6 } from '../../shared/state.js';
import { DEPTH, depthFor } from '../../mine/data/depth.js';
import { BIOME_IDS, biomeOf, sanitizeBiome, zoneKinds } from '../../mine/data/biomes.js';
import { hash32, mulberry32 } from '../../shared/rng.js';
import { MATERIALS, matBiome } from '../../mine/data/materials.js';
import { FEATURES, CHAMBER } from '../../mine/data/features.js';
import { SPECIAL_KINDS } from '../data/discoveries.js';
import { qualityAt, affixesAt, activeClaim, setActive, claimTier, tierOfClaim, chestTier } from './quality.js';

export const BOOST_DEF = {
  freq: { K: 1.5, h: 4 },
  yield: { K: 0.6, h: 4 },
  depth: { K: 0.4, h: 3 },
};
const B = (def, n) => def.K * n / (n + def.h);

/**
 * Boosts per mat for a mine of generator version gv -> { [matId]: { freq, yield, depthShift } } (fractions, e.g. 0.3 = +30 %).
 * gv < 6: the weights `w` of the claims summed through the v5 curve (unchanged). gv >= 6: the collection bonus (kokoelma): every claim adds its tier's points
 * (a claim without `tier` is appraised from the map with `seed`, Perus when no seed is given), kokoelma = cap * P / (P + h) goes into `freq` (the mineral's amount), yield and depthShift are 0, `w` is not used.
 * Callers pass the claims that are switched on (activeClaims), so a mineral that is off has no entry (= 0).
 */
export function boostsFor(claims, gv = 5, seed = null) {
  const out = {};
  if (gv >= 6) {
    const P = {};
    for (const c of claims || []) P[c.mat] = (P[c.mat] || 0) + COLLECTION.pts[c.tier == null && seed == null ? 0 : tierOfClaim(seed, c)];
    for (const id of Object.keys(P)) out[id] = { freq: COLLECTION.cap * P[id] / (P[id] + COLLECTION.h), yield: 0, depthShift: 0 };
    return out;
  }
  const n = {};
  for (const c of claims || []) n[c.mat] = (n[c.mat] || 0) + c.w;
  for (const id of Object.keys(n)) {
    out[id] = { freq: B(BOOST_DEF.freq, n[id]), yield: B(BOOST_DEF.yield, n[id]), depthShift: B(BOOST_DEF.depth, n[id]) };
  }
  return out;
}
/** Generator version of the next mine (what the info cards and the side panel preview). Follows GEN_VERSION: v6 becomes the default in chunk 4. */
export const NEXT_MINE_GV = GEN_VERSION;
/** Boost of a single extra claim (weight w, quality tier) on top of the current claims for mat: the delta shown on the info card. gv = the next mine's version. */
export function boostDelta(claims, mat, w, gv = NEXT_MINE_GV, tier = 0, seed = null) {
  const before = boostsFor(claims, gv, seed)[mat] || { freq: 0, yield: 0, depthShift: 0 };
  const after = boostsFor([...(claims || []), { mat, w, tier }], gv, seed)[mat];
  return { freq: after.freq - before.freq, yield: after.yield - before.yield, depthShift: after.depthShift - before.depthShift };
}
/** Minerals unlocked for new mines: every claimed deposit unlocks its mineral (Common ones never need it). */
export function unlockedFor(claims) {
  return [...new Set((claims || []).map((c) => Number(c.mat)).filter((m) => needsUnlock(m)))].sort((a, b) => a - b);
}
/** Minerals unlocked for a new mine of this biome: claimed minerals that the biome can generate (a bog mineral never unlocks in a home mine). */
export function unlockedForMine(claims, biome, zones) {
  const bios = [biome].concat(Array.isArray(zones) ? zones : []);   // a zoned mine is home rock plus its zones: a mineral unlocks when any of them can generate it
  return unlockedFor(claims).filter((m) => bios.some((b) => matInBiome(m, b)));
}
/** Claims whose mineral the player has switched on for the next mine (map side panel). */
export function activeClaims(state) {
  const off = new Set((state.map.off || []).filter((x) => typeof x === 'number'));
  return (state.map.claims || []).filter((c) => !off.has(Number(c.mat)));
}
export function isMatOn(state, mat) { return !(state.map.off || []).some((x) => typeof x === 'number' && x === Number(mat)); }
/** Switch a claimed mineral on/off for the next mine. (state.map.off also holds the special kinds 'geode' / 'pipe': they are kept as they are.) */
export function toggleMat(state, mat) {
  const off = state.map.off || [], m = Number(mat), isOff = off.some((x) => typeof x === 'number' && x === m);
  state.map.off = isOff ? off.filter((x) => !(typeof x === 'number' && x === m)) : [...off, m];
  return isOff;
}
/** Side panel rows: every claimed mineral with its boost, whether it is in the current mine, and whether it is on for the next. */
export function levelSummary(state) {
  const all = boostsFor(state.map.claims, NEXT_MINE_GV, state), cur = state.mine.boosts || {}, curUnl = (state.mine.unlocked || []).map(Number);
  const mats = [...new Set((state.map.claims || []).map((c) => Number(c.mat)))];
  return mats.map((mat) => ({
    mat, count: state.map.claims.filter((c) => Number(c.mat) === mat).length,
    boost: all[mat], unlock: needsUnlock(mat), on: isMatOn(state, mat),
    inMine: matInBiome(mat, state.mine.biome || 'home') && (needsUnlock(mat) ? curUnl.includes(mat) : !!cur[mat]),
  }));
}
export function isUnlocked(state, mat) { return !needsUnlock(mat) || unlockedFor(state.map.claims).includes(Number(mat)); }
/** Current mine depth in metres from claimed drill sites. */
export function mineDepth(state) { return depthFor((state.map.drills || []).length, state.mine && state.mine.genVersion); }
/** Drill sites claimed so far (also those past an old mine's 150 m cap: banked for the next, deeper mine). */
/** Expected geodes per 100 m of a new v6 mine (full width) with `geodes` pinned geode finds, one decimal. Same density the generator uses (geodesOfBand). */
export const geodeRate = (geodes, w = newMineWidth6()) => Math.round(geodeDensity(geodes) * (w / 160) * 10) / 10;
export const drillCount = (state) => (state.map.drills || []).length;
export function isDrilled(state, q, r) { return (state.map.drills || []).includes(key(q, r)); }
/** Claim the drill site at (q,r): the home mine deepens by DEPTH.STEP_M (an old v2-v5 mine stops at DEPTH.MAX_M; the claim is still counted). */
export function claimDrill(state, q, r) {
  const pos = state.map.pos;
  if (pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = hexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'drill') return { ok: false, reason: 'noDrill' };
  if (isDrilled(state, q, r)) return { ok: false, reason: 'claimed' };
  if (!state.map.drills) state.map.drills = [];
  state.map.drills.push(key(q, r));
  return { ok: true, depth: mineDepth(state) };
}
export function isClaimed(state, q, r) {
  return state.map.claims.some((c) => c.q === q && c.r === r);
}
/** Claim the deposit at (q,r); the player must stand there. Returns {ok, claim?, reason?}. */
export function claim(state, q, r) {
  const pos = state.map.pos;
  if (pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = hexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'deposit') return { ok: false, reason: 'noDeposit' };
  if (isClaimed(state, q, r)) return { ok: false, reason: 'claimed' };
  const tier = qualityAt(state, q, r), c = { q, r, mat: h.disc.mat, w: h.disc.w, tier, affixes: affixesAt(state.seed, q, r, tier, h.disc.mat) };
  const prev = activeClaim(state, c.mat);                 // the active deposit before this claim (null for the first of the mineral)
  state.map.claims.push(c);
  // a deposit of a higher tier than the active one becomes the active one; otherwise it goes to reserve ("Varalla"). Swapping later is free (setActive).
  const becameActive = !prev || tier > claimTier(state, prev);
  if (becameActive) setActive(state, c.mat, key(q, r));
  else if (!state.map.active || state.map.active[c.mat] == null) setActive(state, c.mat, key(prev.q, prev.r));   // pin the old choice so a later tie never moves it
  return { ok: true, claim: c, tier, affixes: c.affixes, becameActive, replaced: becameActive && prev ? prev : null };
}
/** Rarity weights [Common, Uncommon, Rare] at a distance ring. */
export function rarityAt(distance) { return ringAt(distance).rarity; }

// ---------- biomes (phase 2) ----------
/** Biomes the player can pick for the next mine: home plus every claimed biome site (in the fixed biome order). */
export function biomeChoices(state) {
  const got = new Set(state.map.biomes || []);
  return BIOME_IDS.filter((id) => id === 'home' || got.has(id));
}
export function isBiomeClaimed(state, biome) { return (state.map.biomes || []).includes(biome); }
/** The biome the next mine will use; an unclaimed or unknown one is the home mine. */
export function nextBiomeOf(state) {
  const b = sanitizeBiome(state.map.nextBiome);
  return biomeChoices(state).includes(b) ? b : 'home';
}
/** Pick the biome of the next mine. Only home and claimed biomes are accepted. */
export function setNextBiome(state, biome) {
  if (!biomeChoices(state).includes(biome)) return false;
  state.map.nextBiome = biome;
  return true;
}
/** Claim the biome site at (q,r): the player must stand there. The biome joins the selector. */
export function claimBiome(state, q, r) {
  const pos = state.map.pos;
  if (pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = hexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'biome') return { ok: false, reason: 'noSite' };
  if (isBiomeClaimed(state, h.disc.biome)) return { ok: false, reason: 'claimed' };
  if (!state.map.biomes) state.map.biomes = [];
  state.map.biomes.push(h.disc.biome);
  return { ok: true, biome: h.disc.biome };
}
/** Does a claimed mineral show up in a mine of this biome? Biome minerals only in their own biome, everything else everywhere. */
export function matInBiome(mat, biome) { const b = matBiome(MATERIALS[mat]); return !b || b === biome; }
/** Preview for the selector: claimed minerals (switched on) that appear in the biome, plus how many of the biome's minerals are still locked. */
export function biomePreview(state, biome) {
  const act = unlockedFor(activeClaims(state));
  const own = MATERIALS.map((m, i) => i).filter((i) => i && matBiome(MATERIALS[i]) === biome && needsUnlock(i));
  return { mats: act.filter((m) => matInBiome(m, biome)), locked: own.filter((m) => !act.includes(m)).length, total: own.length, biomeOf: biomeOf(biome).id };
}

// ---------- phase 4, chunk 4: special finds (geode fields, kimberlite pipes) ----------
export const isSpecialKind = (k) => SPECIAL_KINDS.includes(k);
export function isSpecialClaimed(state, q, r) { return (state.map.special || []).some((c) => c.q === q && c.r === r); }
/** How many geodes / pipes a mine gets from n claimed finds of each kind: geodes 3 for the first field, +1 per extra one (max 8); pipes 1 per find (max 2). */
export function geodesFor(n) { return n > 0 ? Math.min(FEATURES.MAX_GEODES, FEATURES.FIRST_GEODES + n - 1) : 0; }
export function pipesFor(n) { return Math.min(FEATURES.MAX_PIPES, Math.max(0, n)); }
export function specialCount(state, kind) { return (state.map.special || []).filter((c) => c.kind === kind).length; }
export function isSpecialOn(state, kind) { return !(state.map.off || []).includes(kind); }
/** Switch a special kind on/off for the next mine. Returns the new "on" state. */
export function toggleSpecial(state, kind) {
  if (!isSpecialKind(kind)) return isSpecialOn(state, kind);
  const off = state.map.off || [];
  state.map.off = off.includes(kind) ? off.filter((x) => x !== kind) : [...off, kind];
  return !state.map.off.includes(kind);
}
/** The structure counts the NEXT mine gets: claimed finds that are switched on. This is what regenerate() pins into state.mine.features. */
export function featuresFor(state) {
  return { geodes: isSpecialOn(state, 'geode') ? geodesFor(specialCount(state, 'geode')) : 0, pipes: isSpecialOn(state, 'pipe') ? pipesFor(specialCount(state, 'pipe')) : 0 };
}
/** Side panel rows for the special finds: claims, what the next mine gets, whether it is on, and what the current mine has. */
export function specialSummary(state) {
  const cur = state.mine.features || { geodes: 0, pipes: 0 }, nf = featuresFor(state), depth = mineDepth(state);
  return SPECIAL_KINDS.filter((k) => specialCount(state, k) > 0).map((kind) => {
    const next = kind === 'geode' ? nf.geodes : nf.pipes;
    // deeper: the whole structure lies below the mine's current depth (pipe top, or every geode band start) - the mine needs drilling deeper
    const deeper = kind === 'pipe' ? depth < FEATURES.PIPE_TOP[0]
      : specialCount(state, 'geode') > 0 && Array.from({ length: geodesFor(specialCount(state, 'geode')) }, (_, k) => FEATURES.GEODE_BANDS[k % FEATURES.GEODE_BANDS.length][0]).every((b0) => b0 > depth);
    return { kind, count: specialCount(state, kind), on: isSpecialOn(state, kind), next, inMine: kind === 'geode' ? cur.geodes : cur.pipes, deeper };
  });
}
/** Claim the special find at (q,r): the player must stand there. Returns {ok, kind?, reason?}. */
export function claimSpecial(state, q, r) {
  const pos = state.map.pos;
  if (pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = fullHexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'special') return { ok: false, reason: 'noSpecial' };
  if (isSpecialClaimed(state, q, r)) return { ok: false, reason: 'claimed' };
  if (!state.map.special) state.map.special = [];
  state.map.special.push({ q, r, kind: h.disc.kind });
  const n = specialCount(state, h.disc.kind);
  const nf = featuresFor(state);
  return { ok: true, kind: h.disc.kind, count: n, geodes: nf.geodes, pipes: nf.pipes, capped: h.disc.kind === 'geode' ? geodesFor(n) >= FEATURES.MAX_GEODES : pipesFor(n) >= FEATURES.MAX_PIPES };
}

// ---------- phase 4, chunk 5: ancient map ----------
export const ancientMapsHeld = (state) => Math.max(0, (state.map && state.map.ancientMaps) | 0);
export function isAncientTaken(state, q, r) { return (state.map.used || []).includes(key(q, r)); }
/**
 * Take the ancient map at (q,r): the player must stand there. It raises map.ancientMaps (3 held at most) and the hex is spent. The NEXT new mine uses one up and gets a
 * treasure chamber (regenerate in main.js). At the cap the map stays on the hex ({reason:'full'}).
 */
export function claimAncientMap(state, q, r) {
  const pos = state.map.pos;
  if (pos.q !== q || pos.r !== r) return { ok: false, reason: 'notHere' };
  const h = fullHexOf(state, q, r);
  if (!h.disc || h.disc.type !== 'ancientMap') return { ok: false, reason: 'noMap' };
  if (isAncientTaken(state, q, r)) return { ok: false, reason: 'claimed' };
  if (ancientMapsHeld(state) >= CHAMBER.MAX_HELD) return { ok: false, reason: 'full', held: ancientMapsHeld(state) };
  if (!state.map.used) state.map.used = [];
  state.map.used.push(key(q, r));
  state.map.ancientMaps = ancientMapsHeld(state) + 1;
  return { ok: true, held: state.map.ancientMaps };
}
/** Use up one held map for a new mine: returns true and lowers the count, or false when none is held. (regenerate() gives it back if the mine could not be built.) */
export function consumeAncientMap(state) {
  if (ancientMapsHeld(state) < 1) return false;
  state.map.ancientMaps = ancientMapsHeld(state) - 1;
  return true;
}

/**
 * The chamber of the mine that is about to be generated (state.mine.seed / width / features already set for it): uses up ONE held ancient map and returns
 * { x, y, opened: false, d }, or null when no map is held. d = the mine depth now, pinned: the chest pays for this depth even if the mine is deepened later.
 * One map = one chamber, in the next mine only.
 */
export function planChamber(state) {
  if (!state.map.useAncient || !consumeAncientMap(state)) return null;   // v6: a held map is only used when the player switched it on in "Uusi kaivos"; one use, then it is off again
  state.map.useAncient = false;
  const d = mineDepth(state), sp = chamberSpot(state.mine.seed, state.mine.width || 160, d, state.mine.features, state.mine.genVersion, state.mine.zones);
  const out = { x: sp.x, y: sp.y, opened: false, d };
  if ((state.mine.genVersion | 0) >= 6) out.tier = chestTier('chamber', state.mine.seed, Math.min(d, 1e6));   // the chest's quality is pinned at creation (money / gems follow it)
  return out;
}

// ---------- phase 4.5, chunk 4: new-mine choices ----------
/** Zone kinds the player can toggle for the next mine: the claimed biomes (canonical order). */
export const zoneChoices = (state) => zoneKinds().filter((id) => (state.map.biomes || []).includes(id));
export const isZoneOn = (state, id) => zoneChoices(state).includes(id) && !(state.map.zonesOff || []).includes(id);
/** The zones the next mine gets (claimed and switched on), in canonical order: this is what regenerate() pins in state.mine.zones. */
export const zonesFor = (state) => zoneChoices(state).filter((id) => isZoneOn(state, id));
/** Toggle a claimed zone kind for the next mine. Returns the new on state (false for a kind that is not claimed). */
export function toggleZone(state, id) {
  if (!zoneChoices(state).includes(id)) return false;
  const off = state.map.zonesOff || [];
  state.map.zonesOff = off.includes(id) ? off.filter((x) => x !== id) : [...off, id];
  return !state.map.zonesOff.includes(id);
}
/** Use a held ancient map for the next new mine? (map.useAncient, default off; it is only possible while a map is held.) */
export const ancientOn = (state) => !!state.map.useAncient && ancientMapsHeld(state) > 0;
export function setUseAncient(state, on) { state.map.useAncient = !!on && ancientMapsHeld(state) > 0; return state.map.useAncient; }
/** How many pipes a new mine gets: each claimed pipe find (switched on) rolls FEATURES.PIPE_CHANCE, seeded by the mine seed; at most MAX_PIPES. Needs a volcanic zone (the pipe stands under one). */
export function rollPipes(state, mineSeed, zones = zonesFor(state)) {
  if (!isSpecialOn(state, 'pipe') || !zones.includes('volcanic')) return 0;
  const rng = mulberry32(hash32(mineSeed >>> 0, 0x91be, 35));   // one draw per pipe find, in claim order
  let n = 0;
  for (let i = 0; i < specialCount(state, 'pipe'); i++) if (rng() < FEATURES.PIPE_CHANCE) n++;
  return Math.min(FEATURES.MAX_PIPES, n);
}
/** Structure counts a v6 mine pins: geodes as before, pipes by the roll. */
export const featuresForV6 = (state, mineSeed, zones) => ({ geodes: featuresFor(state).geodes, pipes: rollPipes(state, mineSeed, zones) });
/** The collection bonus of a mineral as the panel shows it: the claims' points by tier, the sum, and kokoelma (= boostsFor(...)[mat].freq). */
export function collectionInfo(state, mat) {
  const claims = (state.map.claims || []).filter((c) => Number(c.mat) === Number(mat)), byTier = {};
  let P = 0;
  for (const c of claims) { const t = claimTier(state, c); byTier[t] = (byTier[t] || 0) + 1; P += COLLECTION.pts[t]; }
  const b = boostsFor(claims, 6, state)[mat];
  return { n: claims.length, byTier, P, kokoelma: b ? b.freq : 0, cap: COLLECTION.cap };
}
