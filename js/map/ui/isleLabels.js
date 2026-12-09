// Kartta 2, K6: unique island names for the lists (Sillat, Saaret, the bridge card). No DOM. Biome islands keep their own name ("Suosaari"); a name that two listed islands share gets
// the compass direction from the home island (and the ring) - "Tavallinen saari (taso 2, koillinen)" - and, if that is still the same, a running number.
import { t } from '../../shared/i18n.js';
import { toPixel } from '../model/hex.js';
import { cellInfoOf, silhouetteOf } from '../model/bridges.js';

const DIRS = ['e', 'ne', 'n', 'nw', 'w', 'sw', 's', 'se'];
/** The compass direction ('n', 'ne', ... ) of an island's centre seen from the home island, or '' (home / unknown). */
export function compassOf(state, cell) {
  const ci = cell === '0,0' ? null : cellInfoOf(state, cell); if (!ci) return '';
  const p = toPixel(ci.cq, ci.cr, 1), a = Math.atan2(-p.y, p.x);          // screen y points down: north is up
  return DIRS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}
const baseName = (state, cell) => { const x = silhouetteOf(state, cell); return t('isle.' + (cell === '0,0' ? 'home' : x && x.biome !== 'home' ? x.biome : 'plain')); };
/** Map of lattice cell -> label for the islands `cells` that are shown together. opts.ring (default true): put "taso N" in the suffix (false where the row already says it). */
export function isleLabels(state, cells, opts = {}) {
  const withRing = opts.ring !== false, uniq = [...new Set(cells)].sort(), out = new Map(), count = new Map();
  const base = new Map(uniq.map((c) => [c, baseName(state, c)]));
  for (const b of base.values()) count.set(b, (count.get(b) || 0) + 1);
  for (const c of uniq) {
    const b = base.get(c); if (c === '0,0' || count.get(b) < 2) { out.set(c, b); continue; }
    const sil = silhouetteOf(state, c), bits = [];
    if (withRing && sil) bits.push(t('isle.ring', { ring: sil.ring }));
    const d = compassOf(state, c); if (d) bits.push(t('isle.dir.' + d));
    out.set(c, bits.length ? b + ' (' + bits.join(', ') + ')' : b);
  }
  const seen = new Map();                                                    // still equal: number them in cell order
  for (const c of uniq) { const l = out.get(c); seen.set(l, [...(seen.get(l) || []), c]); }
  for (const [l, cs] of seen) if (cs.length > 1) cs.forEach((c, i) => out.set(c, l + ' ' + (i + 1)));
  return out;
}
