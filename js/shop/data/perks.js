// Milestone perks (plan tyokalutasot50.md section 4): every upgrade line has one small perk, tier I at line level 10 and better at 20 / 30 / 40 / 50.
// The tier is DERIVED from the level (nothing is saved), so an old save with a line at level >= 10 has the perk on the first load.
// This file holds the data and the tier rule only. The shop shows them (chunk U2); the perk EFFECTS are chunk U3 and are not wired yet.
import { maxLevelOf } from './upgrades.js';

export const PERK_LEVELS = [10, 20, 30, 40, 50];
/** v = the value per tier (I..V); unit says how the shop prints it: 'pct' (share, printed x100), 'x' (multiplier), 'cells', 's' (seconds), 'n' (count). */
export const PERKS = {
  pickPower:   { id: 'murtoisku',      unit: 'pct',   v: [0.02, 0.03, 0.045, 0.06, 0.075] },   // chance that a pick hit strikes with x2 strength
  pickSpeed:   { id: 'rytmi',          unit: 'pct',   v: [0.015, 0.025, 0.035, 0.045, 0.055] },   // swing interval -v from the 4th unbroken swing
  capacity:    { id: 'jalokivitasku',  unit: 'pct',   v: [0.03, 0.045, 0.06, 0.075, 0.09] },   // extra room (share of capacity) only Rare+ minerals may use
  shovelSpeed: { id: 'kauha',          unit: 'pct',   v: [0.08, 0.16, 0.24] },                 // shovel ellipse height x(1 + v)
  drillBlade:  { id: 'kylmaTera',      unit: 'pct',   v: [0.02, 0.04, 0.06, 0.08, 0.10] },     // drill strength +v while heat < 20 %
  drillCool:   { id: 'hataJaahdytys',  unit: 'x',     v: [1.5] },                              // a jammed drill cools x1.5
  hammerTank:  { id: 'tasainenSyotto', unit: 's',     v: [0.30, 0.22] },                       // sputter interval with an empty tank (base 0.40 s)
  hammerWidth: { id: 'pitkaKarki',     unit: 'cells', v: [1] },                                // jackhammer reach +1 cell
  blastRadius: { id: 'siistiRajahdys', unit: 'pct',   v: [0.30] },                             // share of fractured stone that turns to gravel (base 55 %)
  blastYield:  { id: 'ehjatKiteet',    unit: 'pct',   v: [1.0] },                              // gem cells broken by a blast yield 100 %
  hookLen:     { id: 'valokoukku',     unit: 'cells', v: [6] },                                // the catch reveals fog in radius 6 (base 2)
  scanRange:   { id: 'lisamerkit',     unit: 'n',     v: [2] },                                // +2 markers per ping
  elevSpeed:   { id: 'pikakutsu',      unit: 'x',     v: [2] },                                // an empty cabin moves x2
  wedgeDepth:  { id: 'puhdasHalkeama', unit: 'pct',   v: [0.5] },                              // share of a split block's plain rock that turns to gravel (base 100 %)
  swingPower:  { id: 'tarkkaIsku',     unit: 'n',     v: [3] },                                // blows a split needs (base 4)
};
/** Perk tier (0 = none, 1..5) of a line at `level`: the number of 10 / 20 / 30 / 40 / 50 reached, capped by the line's own maximum and by the tiers it has. */
export function perkTier(line, level) {
  const p = PERKS[line];
  if (!p) return 0;
  const l = Math.min(Math.floor(Number(level) || 0), maxLevelOf(line));
  return Math.min(p.v.length, PERK_LEVELS.filter((m) => m <= l).length);
}
/** Number of tiers the line has (shovelSpeed 3, hammerTank 2, the 10-level lines 1, the others 5). */
export const perkTiers = (line) => (PERKS[line] ? PERKS[line].v.length : 0);
/** The raw value of the tier reached at `level` (0 = no perk yet). */
export const perkValueAt = (line, level) => { const t = perkTier(line, level); return t ? PERKS[line].v[t - 1] : 0; };
/** The perk value of the player's own level in `line` (U3 reads this at the hook points). */
export const perkValue = (state, line) => perkValueAt(line, (state && state.player && state.player.upgrades && state.player.upgrades[line]) || 0);
/** The line level at which tier `tier` (1-based) arrives. */
export const perkLevelOf = (tier) => PERK_LEVELS[tier - 1];
