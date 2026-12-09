// Find quality on the map (chunk 3b): tier names, the affix texts and the canvas frame / pips of a deposit icon. Colour is never alone: pips 1-3 for
// Tavallinen..Harvinainen, a diamond / 4-point star / 6-point star frame for Eeppinen / Legendaarinen / Myyttinen, and the same glyph in text.
import { t } from '../../shared/i18n.js';
import { QUALITY_COLOR, TIER_PIPS, TIER_FRAME, QUALITY_SHOWN, TIER_MAX } from '../data/quality.js';
import { affixValues, clampTier } from '../data/quality.js';

import { GEN_VERSION } from '../../mine/model/gen.js';
export const qualityShown = () => QUALITY_SHOWN;
/** True only while v6 is not the current generator (it is, since chunk 4): a find's tier and affixes only apply to mines that do not exist yet: the UI says so. */
export const qualityPending = () => GEN_VERSION < 6;
const GLYPH = ['', '●', '●●', '●●●', '◆', '✦', '✶'];
export const tierName = (tier) => t('quality.tier.' + clampTier(tier));
export const depositName = (tier) => t('quality.deposit.' + clampTier(tier));
/** "Eeppinen ◆" (name + the shape that stands for it in text). */
export const tierLabel = (tier) => tierName(tier) + (GLYPH[clampTier(tier)] ? ' ' + GLYPH[clampTier(tier)] : '');
const pct = (v) => Math.round(v * 100);
/** One affix as a line of text ("Runsas: +25 % määrä"). */
export function affixLine(id, tier) {
  const v = affixValues(tier, [id]);
  return t('affix.' + id, { n: id === 'runsas' ? pct(v.runsas) : id === 'puhdas' ? pct(v.puhdas) : id === 'paksu' ? String(v.paksu).replace('.', ',') : id === 'pinnallinen' ? v.pinnallinen : id === 'syva' ? String(v.syva).replace('.', ',') : 0 });
}
/** The short chip of an affix ("+18 % määrä", "Jättisuonet"). */
export function affixChip(id, tier) {
  const v = affixValues(tier, [id]);
  return t('chip.' + id, { n: id === 'runsas' ? pct(v.runsas) : id === 'puhdas' ? pct(v.puhdas) : id === 'paksu' ? String(v.paksu).replace('.', ',') : id === 'pinnallinen' ? v.pinnallinen : id === 'syva' ? String(v.syva).replace('.', ',') : 0 });
}
const path = (g, pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
const star = (n, ro, ri, rot = -Math.PI / 2) => Array.from({ length: n * 2 }, (_, i) => { const a = rot + i * Math.PI / n, r = i % 2 ? ri : ro; return [Math.cos(a) * r, Math.sin(a) * r]; });

/** Draw the frame behind a deposit gem centred on the current origin (nothing for Perus .. Harvinainen). `now` (ms) drives the Myyttinen shimmer, `still` = reduced motion. */
export function drawTierFrame(g, tier, now = 0, still = false) {
  tier = clampTier(tier);
  const shape = TIER_FRAME[tier];
  if (!shape) return false;
  const col = QUALITY_COLOR[tier], pulse = tier === TIER_MAX && !still ? 0.5 + 0.5 * Math.sin(now / 520) : 0;
  g.save();
  if (shape === 'diamond') path(g, [[0, -20], [19, -1], [0, 18], [-19, -1]]);
  else if (shape === 'star4') path(g, star(4, 22, 12));
  else path(g, star(6, 21, 13));
  g.fillStyle = col; g.globalAlpha = 0.28 + pulse * 0.25; g.fill(); g.globalAlpha = 1;
  g.lineJoin = 'round'; g.strokeStyle = '#000'; g.lineWidth = 4.5; g.stroke();          // 1 px dark outer stroke around the 2.5 px coloured line
  g.strokeStyle = col; g.lineWidth = 2.5; g.stroke();
  g.restore();
  return tier === TIER_MAX && !still;                                                      // true: the icon wants redraws (shimmer)
}
/** Draw the pips under a deposit gem (Tavallinen 1, Epätavallinen 2, Harvinainen 3). */
export function drawTierPips(g, tier) {
  tier = clampTier(tier);
  const n = TIER_PIPS[tier];
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 8.5, y = 20;                                       // below the dashed ring (radius 15) and the gem (bottom 9)
    g.beginPath(); g.arc(x, y, 4.3, 0, 6.3); g.fillStyle = '#000'; g.fill();
    g.beginPath(); g.arc(x, y, 3, 0, 6.3); g.fillStyle = QUALITY_COLOR[tier]; g.fill();
  }
}
