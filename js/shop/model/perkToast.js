// "Uusi erikoiskyky: <nimi> (<taso>)" toasts (plan tyokalutasot50 section 4 / 9). A perk tier is announced once: the tiers already shown are remembered in uiMemory (device UI memory, NOT in the save),
// so a save that loads with a line already at level >= 10 gets one toast per perk on its first load, and a tier reached by purchase is announced right away and never again on reload.
import { PERKS, perkTier } from '../data/perks.js';
import { uiGet, uiSet } from '../../shared/uiMemory.js';
import { t } from '../../shared/i18n.js';

export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const MEM = 'perkSeen';
/** Perks whose tier is above the one already announced: [{ line, tier }] (in the order of PERKS). Marks them as announced. */
export function newPerkTiers(state, get = uiGet, set = uiSet) {
  const seen = { ...(get(MEM, {}) || {}) }, out = [];
  const lv = (state && state.player && state.player.upgrades) || {};
  for (const line of Object.keys(PERKS)) {
    const tier = perkTier(line, lv[line] || 0);
    if (tier > (seen[line] || 0)) { out.push({ line, tier }); seen[line] = tier; }   // one toast per line: the tier it has now (a bulk buy over several tiers, or an old save at 30, does not list I, II, III)
  }
  if (out.length) set(MEM, seen);
  return out;
}
/** Toast vars of one announced tier. */
export const perkToastVars = (line, tier) => ({ name: t('perk.' + PERKS[line].id + '.name'), tier: ROMAN[tier] });
/** Announce every unannounced perk tier through `emit(key, vars)`. Returns the list announced. */
export function announcePerks(state, emit, mem) {
  const list = newPerkTiers(state, mem && mem.get, mem && mem.set);
  for (const p of list) emit('toast.perkNew', perkToastVars(p.line, p.tier));
  return list;
}
