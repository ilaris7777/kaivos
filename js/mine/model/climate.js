// Temperature, exposure and gear (pure model, no DOM). The temperature at the player's feet (CLIMATE, data/heat.js) gives a hot level L1.. or a cold level L1..L4;
// the worn gear (state.player.gear = { heat, cold }, 0..3) lowers it by its tier. Two meters, mine.player.heatE / coldE (0..1, runtime only, never saved), rise at an
// effective level >= 1 (90 / 45 / 25 / 15 / 10 / 7 / 5 s to fill) and fall 1/10 per second at 0. They slow movement and tool speed (scaled by the meter); at a full meter
// from effective level 3 the hold tools jam until the meter is back at HEAT.recover. No damage, nothing is ever lost. Magma touch: knockback plus 0.3 heat.
import { CLIMATE, HEAT } from '../data/heat.js';
import { biomeOf, HOT_TOP, BIOMES } from '../data/biomes.js';
import { MAT_INDEX } from '../data/materials.js';
import { tuning } from '../../shared/dev/tuning.js';
import { bus } from '../../shared/bus.js';
import { knockPlayer, PW } from './physics.js';
import { createZonePlan, zoneRelAt, zoneVer } from './zones.js';
import { mineLines } from './runtime6.js';
import { MECHANICS } from '../../map/data/quality.js';
import { isLevelMine } from '../data/level.js';

export { HEAT, CLIMATE };
const CM = 0.05;      // magma contact margin (cells)
const MAGMA = MAT_INDEX.magma, EMBER = MAT_INDEX.ember, SNOW = MAT_INDEX.snow, ICE = MAT_INDEX.glacierIce;   // snow / ice arrive with the fells (chunk 8): undefined until then

/** Depth (m) where the hot zone used to start in a biome's mine (volcanic 75, every other biome 100): kept for the generators' ember veins. */
export const zoneTop = (biome) => { const b = biomeOf(biome); return b.hot || HOT_TOP; };

/** Depth in metres of the player's feet below the local surface (0 above ground). */
export function feetDepth(mine) {
  const p = mine.player, sx = Math.max(0, Math.min(mine.w - 1, Math.round(p.x)));
  return Math.max(0, (p.y - mine.surface[sx]) / 4);
}

/** Home-rock temperature (C) at depth d (m). */
export const homeTemp = (d) => (d <= CLIMATE.kneeM ? CLIMATE.homeBase + CLIMATE.homeSlope * d : CLIMATE.homeBase + CLIMATE.homeSlope * CLIMATE.kneeM + CLIMATE.deepSlope * (d - CLIMATE.kneeM));

/** Zone info { kind, rel } (rel = rows below the zone's top) at a cell, or null for home rock. A mine may set `zoneInfoAt(x, y)` (tests, fells). */
export function zoneInfo(mine, x, y) {
  if (typeof mine.zoneInfoAt === 'function') return mine.zoneInfoAt(x, y) || null;
  const zl = mine.zones;
  if (!Array.isArray(zl) || !zl.length || isLevelMine(mine) || !mine.seed) return null;
  const ver = zoneVer(mine.genVersion), key = zl.join(',') + '|' + ver;
  if (!mine.climPlan || mine.climPlanKey !== key) { mine.climPlan = createZonePlan(mine.seed, mine.w, zl, ver); mine.climPlanKey = key; }
  return zoneRelAt(mine.climPlan, Math.round(x), Math.round(y));
}

/** Temperature (C) of the rock at depth d (m), without local sources. `zone` = zone info at that spot (or null). */
export function tempAt(mine, d, zone = null) {
  if (mine.fixedTemp != null) return mine.fixedTemp;                 // a mineral-cache level (chunk 11b): a fixed 15 C
  if (zone && zone.kind === 'fells') return Math.max(CLIMATE.coldFloor, CLIMATE.coldTop - CLIMATE.coldSlope * (zone.rel / 4));
  if (zone && zone.kind === 'fellsDeep') return CLIMATE.deepFellsTemp;   // the permafrost core: cool (-3 C) whatever the depth, a resting place in the hot deep
  const vol = mine.biome === 'volcanic' || (zone && zone.kind === 'volcanic');
  return homeTemp(vol ? d * CLIMATE.volcMul : d) + (zone && BIOMES[zone.kind] && BIOMES[zone.kind].deepOf && BIOMES[zone.kind].temp > 0 ? BIOMES[zone.kind].temp : 0);   // deep bog / desert: a few degrees warmer
}

/** Levels at a temperature: { hot: 0.., cold: 0..4 }. Hot L1..L7 from CLIMATE.hotAt, +1 per hotStep after that (no end). */
export function levelAt(temp) {
  let hot = 0, cold = 0;
  const H = CLIMATE.hotAt;
  if (temp >= H[0]) { while (hot < H.length && temp >= H[hot]) hot++; if (hot === H.length) hot += Math.floor((temp - H[H.length - 1]) / CLIMATE.hotStep); }
  const C = CLIMATE.coldAt;
  while (cold < C.length && temp <= C[cold]) cold++;
  return { hot, cold };
}

/** The tier held for 'heat' | 'cold' (0..3). */
export const gearTier = (state, kind) => { const g = state && state.player && state.player.gear; const v = g && g[kind]; return Number.isFinite(v) ? Math.max(0, Math.min(CLIMATE.maxGear, Math.floor(v))) : 0; };

/** Seconds a meter needs to fill at effective level n (>= 1); the F4 tuning sliders riseL1..riseL7 hold the table. */
export const riseSeconds = (n) => { const k = Math.min(Math.max(1, n), CLIMATE.rise.length); const v = tuning['riseL' + k]; return (Number.isFinite(v) ? v : CLIMATE.rise[k - 1]) / Math.max(1e-6, tuning.heatRise); };

const tbl = (arr, L) => arr[Math.min(Math.max(1, L), arr.length) - 1];
/** Multiplier at meter value m and effective level L: 1 at an empty meter, the table value at a full one. */
export const penalty = (arr, L, m) => 1 - Math.min(1, Math.max(0, m)) * (1 - tbl(arr, L));

/** Does the cell border open air (no terrain) on one of its four sides? Buried ember rock does not radiate into the player's cave. */
function openAdj(mine, x, y) {
  const { w, h, mat } = mine;
  return (x > 0 && !mat[y * w + x - 1]) || (x < w - 1 && !mat[y * w + x + 1]) || (y > 0 && !mat[(y - 1) * w + x]) || (y < h - 1 && !mat[(y + 1) * w + x]);
}

/** Local temperature offset within HEAT.nearR cells of the body centre (9 x 9 box): ember or magma bordering open air +15, exposed glacier ice or snow -10 (heat wins). */
export function localOffset(mine) {
  const p = mine.player, cx = Math.floor(p.x), cy = Math.floor(p.y - 4), R = HEAT.nearR, { w, h, mat } = mine;
  let cold = false;
  for (let y = Math.max(0, cy - R); y <= Math.min(h - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(w - 1, cx + R); x++) {
    const m = mat[y * w + x];
    if (!m) continue;
    if ((m === MAGMA || m === EMBER) && openAdj(mine, x, y)) return CLIMATE.nearHot;
    if (!cold && (m === SNOW || m === ICE) && openAdj(mine, x, y)) cold = true;
  }
  return cold ? CLIMATE.nearCold : 0;
}
/**
 * Viileä suoni (Legendary mechanic, chunk 6b): 1 when the body centre is within MECHANICS.viileaCells cells of an exposed cell (one that borders open air) of a mineral whose pinned
 * deposit carries the line, else 0. The effective heat AND cold level is 1 lower there. Part of the 10-tick climate sample; mines without the line never scan.
 */
export function coolNear(mine, state) {
  const rt = mineLines(mine, state);
  if (!rt.cool.length) return 0;
  const p = mine.player, cx = Math.floor(p.x), cy = Math.floor(p.y - 4), R = MECHANICS.viileaCells, { w, h, mat } = mine;
  for (let y = Math.max(0, cy - R); y <= Math.min(h - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(w - 1, cx + R); x++) {
    if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > R * R || !rt.cool.includes(mat[y * w + x])) continue;
    if (openAdj(mine, x, y)) return 1;
  }
  return 0;
}

/** Ember rock or magma bordering open air within HEAT.nearR cells (the sparks in the renderer). */
export const nearHeatSource = (mine) => localOffset(mine) === CLIMATE.nearHot;

/** The magma cell really touching the body (box grown by 0.05 cell), or null: { x, y, flat } cell coordinates; flat = the cell is under the feet or over the head. */
export function magmaContact(mine) {
  if (!MAGMA) return null;
  const p = mine.player, { w, h, mat } = mine;
  const x0 = Math.floor(p.x - PW / 2 - CM), x1 = Math.floor(p.x + PW / 2 + CM), y0 = Math.floor(p.y - 8 - CM), y1 = Math.floor(p.y + CM);
  let best = null, bd = Infinity;
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
    if (mat[y * w + x] !== MAGMA) continue;
    const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - (p.y - 4));
    if (d < bd) { bd = d; best = { x, y, flat: y >= p.y - 0.1 || y + 1 <= p.y - 8 + 0.1 }; }
  }
  return best;
}

/** The climate right here (sampled every HEAT.sampleTicks ticks by exposureTick; this recomputes it): { temp, hot, cold, effHot, effCold, warn }. */
export function climateHere(mine, state) {
  const p = mine.player, d = feetDepth(mine), y = p.y, zone = zoneInfo(mine, p.x, y), loc = mine.climLocal || 0;
  return levelsFor(mine, state, tempAt(mine, d, zone) + loc, d, p.x, y, loc, mine.climCool || 0);
}
function levelsFor(mine, state, temp, d, x, y, loc, cool = 0) {
  const th = gearTier(state, 'heat'), tc = gearTier(state, 'cold'), gh = th + cool, gc = tc + cool, lv = levelAt(temp);   // a cool vein counts like one more tier of gear (levels never go below 0)
  const below = levelAt(tempAt(mine, d + CLIMATE.warnM, zoneInfo(mine, x, y + CLIMATE.warnM * 4)) + loc);
  const effHot = Math.max(0, lv.hot - gh), effCold = Math.max(0, lv.cold - gc);
  // the warning looks 'below', where the cool vein's +1 no longer holds: it uses the raw gear tier, not the vein-boosted one
  const warn = below.hot > Math.max(lv.hot, th) ? 'heat' : below.cold > Math.max(lv.cold, tc) ? 'cold' : null;
  return { temp, hot: lv.hot, cold: lv.cold, effHot, effCold, warn };
}

/** Step one meter: rises at effective level `eff` >= 1, falls at 0. */
function stepMeter(m, eff, dt) {
  if (eff >= 1) return Math.min(1, m + dt / riseSeconds(eff));
  return Math.max(0, m - CLIMATE.fall * tuning.heatFall * dt);
}

/**
 * One sim tick of the exposure. The climate is sampled every HEAT.sampleTicks ticks (zone, local sources, the level 10 m below); the meters move every tick.
 * Sets on mine.player: heatE, coldE (0..1; bodyHeat = heatE alias), temp, hotLvl, coldLvl, effHot, effCold, climWarn, moveMul, toolMul, expJam ('heat' | 'cold' | null).
 * Magma touch: knockback and +0.3 on the hot meter. Pure on the body `p` / `mine`; the only side effects are bus events. The climate sample (mine.clim*)
 * is the active player's (multiplayer: swapped per player by model/players.js enterPlayer, and p must be mine.player).
 */
export function exposureTick(mine, state, dt, p = mine.player) {
  mine.climN = (mine.climN || 0) + 1;
  if (mine.climN >= HEAT.sampleTicks || mine.climSample === undefined) {
    mine.climN = 0; mine.climLocal = localOffset(mine); mine.climCool = coolNear(mine, state);
    mine.climSample = climateHere(mine, state);
  }
  const d = feetDepth(mine), s = mine.climSample;   // the temperature holds between samples (10 ticks drift well under 0.4 m)
  const gh = gearTier(state, 'heat') + (mine.climCool || 0), gc = gearTier(state, 'cold') + (mine.climCool || 0);
  p.temp = s.temp; p.hotLvl = s.hot; p.coldLvl = s.cold; p.climWarn = s.warn;
  const effHot = Math.max(0, s.hot - gh), effCold = Math.max(0, s.cold - gc);
  p.effHot = effHot; p.effCold = effCold; p.climD = d;
  let heat = p.heatE || 0, cold = p.coldE || 0;
  heat = stepMeter(heat, effHot, dt); cold = stepMeter(cold, effCold, dt);
  if (effHot >= 1) p.heatL = effHot; if (effCold >= 1) p.coldL = effCold;
  // magma touch: a short knock-back and stun, +0.3 heat; the cooldown stops a body wedged against a pocket from being counted every tick
  p.magmaCd = Math.max(0, (p.magmaCd || 0) - dt);
  if (p.magmaCd <= 0) {
    const c = magmaContact(mine);
    if (c) {
      // climbing, hooked or flush with a floor / ceiling: heat and sparks only (no knock, stun or hook drop), so a ladder beside a magma column still works
      if (!p.climbing && !p.hook && !c.flat) knockPlayer(mine, c.x + 0.5, c.y + 0.5, 6, HEAT.magmaKnock, HEAT.magmaStun, p);
      p.magmaCd = HEAT.magmaCd;
      heat += HEAT.magmaHeat;
      bus.emit('magma', { x: c.x + 0.5, y: c.y + 0.5 });
    }
  }
  heat = Math.max(0, Math.min(1, heat)); cold = Math.max(0, Math.min(1, cold));
  p.heatE = heat; p.coldE = cold; p.bodyHeat = heat;
  if (heat <= 0) p.heatL = 0; if (cold <= 0) p.coldL = 0;
  // penalties scale with the meter; the level that applies is the last effective one (it stays while the meter drains)
  p.moveMul = Math.min(penalty(CLIMATE.move, p.heatL || 1, heat), penalty(CLIMATE.move, p.coldL || 1, cold));
  p.toolMul = Math.min(penalty(CLIMATE.tool, p.heatL || 1, heat), penalty(CLIMATE.tool, p.coldL || 1, cold));
  // jam: a full meter at effective level >= 3 jams the hold tools until the meter is back at HEAT.recover (at 0 the meter falls to it; at level 1-2 the jam lifts, the meter would only rise)
  p.clk = (p.clk || 0) + dt;
  const say = (key) => { const L = p.toastAt || (p.toastAt = {}); if (L[key] !== undefined && p.clk - L[key] < HEAT.toastGap) return; L[key] = p.clk; bus.emit('toast', { key }); };   // one per kind per HEAT.toastGap s
  for (const [kind, m, eff, warnKey, fullKey, back] of [['heat', heat, effHot, 'heatWarned', 'mine.overheated', 'mine.cooledDown'], ['cold', cold, effCold, 'coldWarned', 'mine.overchilled', 'mine.warmedUp']]) {
    if (m >= HEAT.warn && !p[warnKey]) { p[warnKey] = true; if (m < 1 || eff < CLIMATE.jamLevel) say(kind === 'heat' ? 'mine.heatWarn' : 'mine.coldWarn'); }
    else if (m < HEAT.warn - 0.15) p[warnKey] = false;
    if (m >= 1 && eff >= CLIMATE.jamLevel && !p.expJam) { p.expJam = kind; p.jamLiftT = 0; say(fullKey); }
    else if (p.expJam === kind) {
      const low = eff >= 1 && eff < CLIMATE.jamLevel;
      p.jamLiftT = low ? (p.jamLiftT || 0) + dt : 0;   // level 1-2 lifts only after HEAT.liftHold s there (a boundary walk must not flap)
      if (m <= HEAT.recover) { p.expJam = null; say(back); }
      else if (p.jamLiftT >= HEAT.liftHold) { p.expJam = null; say('mine.toolsBack'); }
    }
  }
  p.hot = p.expJam === 'heat';   // old name (v5 callers)
  return heat;
}

/** Body heat 0..1 of a mine's player (0 when there is none): the hot meter. Alias kept for the v5 HUD code. */
export const bodyHeat = (mine) => (mine && mine.player && mine.player.heatE) || 0;
/** Tool speed multiplier of the player's exposure (1 = none): dig rate and hold-tool hit rate are multiplied by it. */
export const toolSpeedMul = (p) => (p && p.toolMul) || 1;
/** Seconds for a meter to go from 0 to 1 standing at effective level n; Infinity at level 0. */
export const secondsToFull = (n) => (n >= 1 ? riseSeconds(n) : Infinity);
