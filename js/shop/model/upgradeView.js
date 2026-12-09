// View model of the upgrades tab (DOM-free, so it can be tested): what each line row shows - the key slot chips with the one that will be taken, the player's pick,
// the perk badge data and the next mark on the bar. The shop (ui/shopView.js) only draws it.
import { LINES, TOOL_LINES, MILESTONES, maxLevelOf } from '../data/upgrades.js';
import { PERKS, PERK_LEVELS, perkTier, perkTiers } from '../data/perks.js';
import { MATERIALS } from '../../mine/data/materials.js';
import * as E from './economy.js';

/** Option indices the player picked (by mineral id, kept per line and slot) for the cost's slots: null where the pick is not an option of this level's slot. */
export const wantedOf = (cost, ids = []) => cost.slots.map((sl, j) => { const k = sl.options.findIndex((o) => o.id === ids[j]); return k >= 0 ? k : null; });

/** Perk of a line at a level: { tier (0 = none yet), tiers (the line has), nextTier (null at the cap or when the next tier lies past the line's maximum), nextLevel }. */
export function perkInfo(line, level) {
  if (!PERKS[line]) return null;
  const tier = perkTier(line, level), tiers = perkTiers(line), maxL = maxLevelOf(line);
  const nextTier = tier < tiers && PERK_LEVELS[tier] <= maxL ? tier + 1 : null;
  return { tier, tiers, nextTier, nextLevel: nextTier ? PERK_LEVELS[tier] : null };
}
/** The next mark on the line's bar after `level`: { level, star (a money milestone), perkTier (the tier it brings, 0 = none) } or null. */
export function nextMark(line, level) {
  const maxL = maxLevelOf(line);
  const marks = [...new Set([...PERK_LEVELS, ...(maxL >= 30 ? MILESTONES : [])])].sort((a, b) => a - b);
  const m = marks.find((x) => x > level && x <= maxL);
  if (!m) return null;
  const pt = PERKS[line] ? perkTier(line, m) : 0;
  return { level: m, star: maxL >= 30 && MILESTONES.includes(m), perkTier: pt > perkTier(line, level) ? pt : 0 };
}

/** Everything one line row shows. choice = { line: [mineral id per slot] } (the player's picks, UI state). */
export function lineRow(state, line, choice = {}) {
  const level = state.player.upgrades[line] || 0, max = maxLevelOf(line), cost = E.upgradeCost(line, level);
  const row = { line, level, max, maxed: !cost, cost, perk: perkInfo(line, level), mark: nextMark(line, level), tool: TOOL_LINES[line] ? TOOL_LINES[line].tool : null, name: (TOOL_LINES[line] || LINES[line]).name };
  if (!cost) return row;
  const plan = E.planPicks(state, cost, wantedOf(cost, choice[line] || []), true);
  row.plan = plan;
  row.check = E.canBuyUpgrade(state, line, plan.picks);
  // chips[j][k]: the options of slot j in list order; taken = the one the purchase will use, can = payable now (after the bulk and the earlier slots)
  row.chips = cost.slots.map((sl, j) => sl.options.map((o, k) => ({ k, id: o.id, n: o.n, down: o.sub === 'down', have: E.haveItem(state, o.id), taken: plan.picks[j] === k, can: plan.payable[j][k], rarity: MATERIALS[o.id].rarity })));
  row.legend = cost.slots.length > 1;     // the level-50 diamond row
  return row;
}
/** The player clicks chip (j, id): a payable chip becomes the pick; clicking the one already taken goes back to the default order. Returns false (nothing changes) for a chip that cannot pay. */
export function pickChip(state, line, j, id, choice) {
  const row = lineRow(state, line, choice);
  if (row.maxed) return false;
  const chip = row.chips[j] && row.chips[j].find((c) => c.id === id);
  if (!chip || !chip.can) return false;
  const cur = choice[line] || (choice[line] = []);
  if (cur[j] === id && chip.taken) delete cur[j]; else cur[j] = id;
  return true;
}
