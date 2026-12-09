// Find quality (phase 4.5 chunk 3b, plan decision 4b): the pure rolls and the active-deposit bookkeeping. hexAt is NOT touched: a deposit's tier and affixes are
// separate pure functions of (seed, q, r) with their own salts, so the frozen map fixtures stay.
import { hash32, mulberry32 } from '../../shared/rng.js';
import { MATERIALS, MAT_INDEX, matBiome } from '../../mine/data/materials.js';
import { BIOMES } from '../../mine/data/biomes.js';
import { qualityOf } from './mapApi.js';
import { TIER_MAX, MINOR, MINOR_IDS, SIGNATURE_IDS, MECHANIC_IDS, RULE_IDS, AFFIX_IDS, AFFIX_KIND, CAPS, CHEST_TABLES, CHEST_EFFECT, MECHANICS, RULES, PINNALLINEN_MIN_SHARE, clampTier, affixValues, pinnallinenShift, amountMul, yieldMul } from '../data/quality.js';

const SALT_AFFIX = 0xaff1, SALT_CHEST = 0xc4e5, SALT_VAULT = 0x5a17;
const keyOf = (q, r) => q + ',' + r;
const roll = (w, u) => { let tot = 0; for (const x of w) tot += x; let x = u * tot; for (let i = 0; i < w.length; i++) { if (x < w[i]) return i; x -= w[i]; } return w.length - 1; };
const rowFor = (table, d) => table.find((r) => d <= r.maxD) || table[table.length - 1];

// ---------- the map roll ----------
// rolledTier / guaranteedLifts / liftedHexes: the classic map's rolls (qualityV1.js, re-exported); qualityAt dispatches on the map code (mapApi.js).
export { rolledTier, guaranteedLifts, liftedHexes } from './qualityV1.js';
/** Quality tier (0 Perus .. 6 Myyttinen) of the find at (q, r). `w` = the state (or a bare seed = the classic map). Only meaningful on deposit hexes. */
export const qualityAt = qualityOf;

// ---------- affixes ----------
const zoneOwnerOf = (id) => Object.keys(BIOMES).filter((b) => !BIOMES[b].deepOf && BIOMES[b].zoneVeins && BIOMES[b].zoneVeins[id]);
/** Is the mineral tied to a zone (biome mineral)? Those have no home-rock window, so no Pinnallinen / Syvä / mother lode. */
export const isZoneBound = (mat) => !!matBiome(MATERIALS[mat]);
/** Does affix `id` fit mineral index `mat`? (Pinnallinen never on Common minerals; no Pinnallinen / Syvä / Emäsuoni on a biome mineral; Rajaton only where it changes something; Alkemia on ore and gem.) */
export function affixFits(id, mat) {
  const def = MATERIALS[mat];
  if (!def || !AFFIX_IDS.includes(id)) return false;
  const bound = isZoneBound(mat), common = def.rarity === 'Common';
  switch (id) {
    case 'pinnallinen': return !common && !bound && def.id !== 'ember';
    case 'syva': return !bound && !def.filler;
    case 'emasuoni': return !bound;
    case 'rajaton': return bound || zoneOwnerOf(def.id).length > 0;
    case 'alkemia': return def.cls === 'ore' || def.cls === 'gem';
    default: return true;
  }
}
/** The affixes of the deposit at (q, r) with this tier and mineral index: an array of ids in the order minor..., signature, mechanic, rule. Pure, no duplicates, only fitting ones. */
export function affixesAt(seed, q, r, tier, mat) {
  tier = clampTier(tier);
  if (tier <= 0) return [];
  const rng = mulberry32((hash32(seed >>> 0, q * 11 + SALT_AFFIX, r * 5 + mat) ^ Math.imul(tier + 1, 0x9E3779B1)) >>> 0);
  const pick = (pool, n) => {
    const p = pool.filter((id) => affixFits(id, mat)), out = [];
    while (out.length < n && p.length) out.push(p.splice(Math.floor(rng() * p.length), 1)[0]);
    return out;
  };
  const out = pick(MINOR_IDS, MINOR.count[tier]).sort((a, b) => MINOR_IDS.indexOf(a) - MINOR_IDS.indexOf(b));
  if (tier >= 4) out.push(...pick(SIGNATURE_IDS, 1));
  if (tier >= 5) out.push(...pick(MECHANIC_IDS, 1));
  if (tier >= 6) out.push(...pick(RULE_IDS, 1));
  return out;
}
/** Sanitize a stored tier / affix list (migrate): a tier in 0..6 and known ids, no duplicates. */
export function sanitizeAffixes(list) { return Array.isArray(list) ? [...new Set(list.filter((id) => AFFIX_IDS.includes(id)))].slice(0, 5) : []; }
export const sanitizeTier = clampTier;

// ---------- the active deposit per mineral ----------
const claimsOf = (state, mat) => ((state.map && state.map.claims) || []).filter((c) => Number(c.mat) === Number(mat));
/** The tier of a claim: the stored one, or (a claim from before quality, no `tier`) appraised from the map - one rule for display and logic. `w` = the state (a bare seed = the classic map). */
export const tierOfClaim = (w, c) => (c && c.tier != null ? clampTier(c.tier) : qualityAt(w, c.q, c.r));
export const claimTier = (state, c) => tierOfClaim(state, c);
/** Affix ids of a claim: the stored ones, or appraised along with the tier for an old claim. */
export const claimAffixes = (state, c) => (c && c.tier != null ? sanitizeAffixes(c.affixes) : affixesAt(state.seed, c.q, c.r, claimTier(state, c), Number(c.mat)));
/** The claim that is active for a mineral: the one named in map.active when it still exists, else the best tier (the earliest claim wins a tie). null when nothing is claimed. */
export function activeClaim(state, mat) {
  const list = claimsOf(state, mat);
  if (!list.length) return null;
  const k = state.map.active && state.map.active[mat];
  const named = k != null && list.find((c) => keyOf(c.q, c.r) === k);
  if (named) return named;
  return list.reduce((b, c) => (claimTier(state, c) > claimTier(state, b) ? c : b), list[0]);
}
/** Every claimed mineral's active deposit: { [mat]: { k, q, r, tier, affixes } } (a claim from before quality is appraised from the map: claimTier). */
export function activeDeposits(state) {
  const out = {};
  for (const m of new Set(((state.map && state.map.claims) || []).map((c) => Number(c.mat)))) {
    const c = activeClaim(state, m);
    if (c) out[m] = { k: keyOf(c.q, c.r), q: c.q, r: c.r, tier: claimTier(state, c), affixes: claimAffixes(state, c) };
  }
  return out;
}
/** Make the claim at key k the active deposit of mineral mat. Returns false when no such claim exists. Never touches the collection bonus. */
export function setActive(state, mat, k) {
  if (!claimsOf(state, mat).some((c) => keyOf(c.q, c.r) === k)) return false;
  if (!state.map.active || typeof state.map.active !== 'object') state.map.active = {};
  state.map.active[mat] = k;
  return true;
}
/** What the NEXT mine pins: { [mat]: { k, tier, affixes } } for every claimed mineral that is switched on (map.off wins). With two Mythic rules only the chosen one (map.mythic) keeps its rule. */
export function depositPlanFor(state) {
  const off = new Set(((state.map && state.map.off) || []).filter((x) => typeof x === 'number'));
  const act = activeDeposits(state), plan = {};
  for (const m of Object.keys(act)) if (!off.has(Number(m))) plan[m] = { k: act[m].k, tier: act[m].tier, affixes: act[m].affixes.slice() };
  const ruled = Object.keys(plan).filter((m) => plan[m].affixes.some((id) => RULE_IDS.includes(id)));
  if (ruled.length > 1) {
    const chosen = ruled.includes(String(state.map.mythic)) ? String(state.map.mythic) : ruled.slice().sort((a, b) => plan[b].tier - plan[a].tier || a - b)[0];
    for (const m of ruled) if (m !== chosen) plan[m].affixes = plan[m].affixes.filter((id) => !RULE_IDS.includes(id));
  }
  return plan;
}
/** Does the player have to choose a Mythic rule? (two or more switched-on active deposits with a rule) */
export function mythicChoices(state) {
  const off = new Set(((state.map && state.map.off) || []).filter((x) => typeof x === 'number')), act = activeDeposits(state);
  return Object.keys(act).map(Number).filter((m) => !off.has(m) && act[m].affixes.some((id) => RULE_IDS.includes(id)));
}
/** Runtime lines pinned from a deposit plan (they go live in chunk 6b): which mineral glints / is light / is cool / pays Malmisade / Kaiku / Lähde, and Puhdas yield per mineral. */
export function runtimeOf(plan) {
  const out = { glint: [], light: [], cool: [], malmisade: null, kaiku: null, lahde: null, yield: {} };
  for (const m of Object.keys(plan || {})) {
    const id = Number(m), v = affixValues(plan[m].tier, plan[m].affixes);
    if (v.mechanic === 'kimallus') out.glint.push(id);
    if (v.mechanic === 'kevyt') out.light.push(id);
    if (v.mechanic === 'viilea') out.cool.push(id);
    if (v.rule === 'malmisade') out.malmisade = id;
    if (v.rule === 'kaiku') out.kaiku = id;
    if (v.rule === 'lahde') out.lahde = id;
    if (v.puhdas) out.yield[id] = yieldMul(v.puhdas) - 1;
  }
  return out;
}
/** Boosts as a new mine pins them: the collection bonus (freq) plus Puhdas in `yield` (the runtime reads boosts[mat].yield). Amount affixes go to the generator through the plan. */
export function pinBoosts(boosts, plan) {
  const out = {}, rt = runtimeOf(plan);
  for (const m of Object.keys(boosts || {})) out[m] = { ...boosts[m] };
  for (const m of Object.keys(rt.yield)) out[m] = { freq: 0, depthShift: 0, ...(out[m] || {}), yield: rt.yield[m] };
  return out;
}

// ---------- chests ----------
/**
 * Tier (1..6) of a chest: kind 'chamber' (v = mine depth in metres, seed = the mine seed) or 'vault' (v = distance from home; q, r = its hex, own salt). 'event': v is the event's tier.
 */
export function chestTier(kind, seed, v, q = 0, r = 0) {
  if (kind === 'event') return Math.max(1, clampTier(v));
  const table = CHEST_TABLES[kind];
  if (!table) return 0;
  const u = (kind === 'vault' ? hash32(seed >>> 0, q * 23 + SALT_VAULT, r * 19) : hash32(seed >>> 0, Math.round(v) + SALT_CHEST, 77)) / 4294967296;
  return 1 + roll(rowFor(table, v).w, u);
}
export const chestMoneyMul = (tier) => CHEST_EFFECT.money[clampTier(tier)];
export const chestGems = (tier) => CHEST_EFFECT.gems[clampTier(tier)];
export const chestHasVeinMap = (tier) => clampTier(tier) >= CHEST_EFFECT.veinMapFrom;
export { MECHANICS, RULES, MAT_INDEX, affixValues, pinnallinenShift, amountMul, yieldMul };
