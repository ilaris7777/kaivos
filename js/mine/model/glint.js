// Kimallus (Legendary mechanic, chunk 6b): the cells of the pinned mineral glint through the fog within 8 m. Pure model; the drawing is js/mine/art/glint.js, which any later
// glint source (chunk 10) can feed with the same flat [x, y, mat, ...] list. Never touches the fog bits: a glint is a hint, not a reveal.
import { MECHANICS } from '../../map/data/quality.js';

export const GLINT = { every: 6, max: 80, cell: 4 };   // refresh every 6 ticks (0.1 s); at most 80 cells (nearest first); 1 m = 4 cells

/** Cells of minerals `mats` within MECHANICS.kimallusM metres of (x, y) (cells): flat [x, y, mat, ...], nearest first, at most GLINT.max cells. */
export function glintCells(mine, mats, x, y, rangeM = MECHANICS.kimallusM) {
  const R = rangeM * GLINT.cell, { w, h, mat } = mine, found = [];
  if (!mats || !mats.length) return [];
  const y0 = Math.max(0, Math.floor(y - R)), y1 = Math.min(h - 1, Math.ceil(y + R)), x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(w - 1, Math.ceil(x + R)), R2 = R * R;
  for (let cy = y0; cy <= y1; cy++) {
    const dy = cy + 0.5 - y;
    for (let cx = x0; cx <= x1; cx++) {
      const m = mat[cy * w + cx];
      if (!m || !mats.includes(m)) continue;
      const dx = cx + 0.5 - x, d = dx * dx + dy * dy;
      if (d <= R2) found.push([d, cx, cy, m]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  const out = [];
  for (let i = 0; i < found.length && i < GLINT.max; i++) out.push(found[i][1], found[i][2], found[i][3]);
  return out;
}
