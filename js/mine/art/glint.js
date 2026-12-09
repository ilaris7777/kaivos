// Glint renderer (chunk 6b, built for Kimallus, reusable by chunk 10): soft pulsing glow plus a 4-point twinkle star over a list of cells, drawn through the fog.
// Input is the flat list [x, y, mat, ...] (cells, mineral index); the model decides which cells glint (model/glint.js). The star is a shape cue, so colour is never alone.
import { MATERIALS } from '../data/materials.js';
import { hash32 } from '../../shared/rng.js';

let glow = null;
function glowSprite() {
  if (glow) return glow;
  glow = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(32, 32) : Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
  const g = glow.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  return glow;
}
/**
 * Draw the glints. v = { camX, camY, s (px per cell), time (s), reduced (no animation), w, h (canvas px) }. Cells off screen are skipped.
 * Every glint has a steady glow (a gentle pulse unless reduced) and a star that twinkles on its own phase, so a field of them shimmers instead of blinking in unison.
 */
export function drawGlints(ctx, list, v) {
  if (!list || !list.length) return;
  const { camX, camY, s, time, reduced } = v, spr = glowSprite();
  ctx.save();
  for (let k = 0; k < list.length; k += 3) {
    const x = list[k], y = list[k + 1], X = (x + 0.5 - camX) * s, Y = (y + 0.5 - camY) * s;
    if (X < -3 * s || Y < -3 * s || X > v.w + 3 * s || Y > v.h + 3 * s) continue;
    const mt = MATERIALS[list[k + 2]], col = mt ? mt.color : '#ffffff', ph = (hash32(11, x, y) % 1000) / 1000;
    const tw = reduced ? 0.7 : 0.5 + 0.5 * Math.sin(time * 3 + ph * 6.283);
    const R = (1.7 + 0.4 * tw) * s;
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.16 + 0.16 * tw;
    ctx.drawImage(spr, X - R, Y - R, 2 * R, 2 * R);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    // 4-point star: a white core with arms in the mineral colour; the arms grow and shrink with the twinkle
    const th = Math.max(1, Math.round(s * 0.3));
    if (tw > 0.45) {                                   // the star shows for about half of each cycle: a field shimmers, it does not glare
      const arm = Math.max(2, s * (0.5 + 1.1 * (tw - 0.45)));
      ctx.fillStyle = col; ctx.globalAlpha = 0.9;
      ctx.fillRect(Math.round(X - arm), Math.round(Y - th / 2), Math.round(2 * arm), th); ctx.fillRect(Math.round(X - th / 2), Math.round(Y - arm), th, Math.round(2 * arm));
    }
    ctx.globalAlpha = 1; ctx.fillStyle = '#ffffff'; ctx.fillRect(Math.round(X - th / 2), Math.round(Y - th / 2), th, th);
  }
  ctx.restore();
}
