// Kimallus glint (chunk 6b, the Legendary deposit mechanic; chunk 10, the Mestaripaja line of the same name). Pure model; the drawing is js/mine/art/glint.js, fed with one flat
// [x, y, mat, ...] list. Never touches the fog bits: a glint is a hint, not a reveal.
// Two sources, ONE list: the deposit mechanic glints its pinned mineral within MECHANICS.kimallusM (8 m), the workshop line glints every Rare-and-better mineral within 4 / 7 / 10 m.
// A mineral both cover glints within the LONGER of its two ranges (glintRanges): the sources never add up and a cell is never listed twice.
import { MECHANICS } from '../../map/data/quality.js';
import { MATERIALS } from '../data/materials.js';
import { RARITY_ORDER, WORKSHOP_LINES } from '../../shop/data/upgrades.js';

export const GLINT = { every: 6, max: 80, cell: 4 };   // refresh every 6 ticks (0.1 s); at most 80 cells (nearest first); 1 m = 4 cells

const MIN_R = RARITY_ORDER.indexOf(WORKSHOP_LINES.glint.minRarity);
const RARE_UP = MATERIALS.map((m) => !!(m && m.cls && m.price > 0 && RARITY_ORDER.indexOf(m.rarity) >= MIN_R));
/** Is this mineral one the workshop glint shows (Rare and better, sellable)? */
export const glintsRare = (mat) => !!RARE_UP[mat];

/** Per-mineral glint range (metres) of both sources: Float32Array by mineral index, 0 = no glint. mats = the deposit-mechanic minerals (range kimM), rareM = the workshop range. null when nothing glints. */
export function glintRanges(mats, rareM = 0, kimM = MECHANICS.kimallusM) {
  if (!(mats && mats.length) && !(rareM > 0)) return null;
  const r = new Float32Array(MATERIALS.length);
  if (rareM > 0) for (let i = 0; i < r.length; i++) if (RARE_UP[i]) r[i] = rareM;
  if (mats) for (const m of mats) if (m > 0 && m < r.length) r[m] = Math.max(r[m], kimM);
  return r;
}

/** Cells within the per-mineral range (metres, Float32Array by mineral index) of (x, y) (cells): flat [x, y, mat, ...], nearest first, at most GLINT.max cells. */
export function glintCellsR(mine, ranges, x, y) {
  if (!ranges) return [];
  let maxM = 0; for (let i = 0; i < ranges.length; i++) if (ranges[i] > maxM) maxM = ranges[i];
  if (!(maxM > 0)) return [];
  const R = maxM * GLINT.cell, { w, h, mat } = mine, found = [];
  const y0 = Math.max(0, Math.floor(y - R)), y1 = Math.min(h - 1, Math.ceil(y + R)), x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(w - 1, Math.ceil(x + R));
  for (let cy = y0; cy <= y1; cy++) {
    const dy = cy + 0.5 - y;
    for (let cx = x0; cx <= x1; cx++) {
      const m = mat[cy * w + cx], rm = m ? ranges[m] : 0;
      if (!rm) continue;
      const dx = cx + 0.5 - x, d = dx * dx + dy * dy, rc = rm * GLINT.cell;
      if (d <= rc * rc) found.push([d, cx, cy, m]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  const out = [];
  for (let i = 0; i < found.length && i < GLINT.max; i++) out.push(found[i][1], found[i][2], found[i][3]);
  return out;
}

/** Cells of minerals `mats` within rangeM metres (default MECHANICS.kimallusM) of (x, y) (cells): flat [x, y, mat, ...], nearest first, at most GLINT.max cells. (The 6b entry point.) */
export function glintCells(mine, mats, x, y, rangeM = MECHANICS.kimallusM) {
  if (!mats || !mats.length) return [];
  return glintCellsR(mine, glintRanges(mats, 0, rangeM), x, y);
}
