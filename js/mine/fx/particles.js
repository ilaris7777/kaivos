// Pooled particles (max 300) for dig dust/chips and gem sparkles, plus a small screen shake. No DOM at import time.
import { MATERIALS } from '../data/materials.js';

const MAX = 300;
const COLORS = MATERIALS.map(m => m.color || '#ffffff');
COLORS[255] = '#b07a3c';   // fallback

export function createParticles() {
  const x = new Float32Array(MAX), y = new Float32Array(MAX), vx = new Float32Array(MAX), vy = new Float32Array(MAX);
  const life = new Float32Array(MAX), size = new Float32Array(MAX), col = new Uint8Array(MAX), kind = new Uint8Array(MAX);
  let n = 0, shakeAmp = 0, seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const woodIdx = 254; COLORS[woodIdx] = '#9a6a35';

  function add(px, py, pvx, pvy, l, sz, c, k) {
    const i = n < MAX ? n++ : (rnd() * MAX) | 0;         // pool full: overwrite a random one
    x[i] = px; y[i] = py; vx[i] = pvx; vy[i] = pvy; life[i] = l; size[i] = sz; col[i] = c; kind[i] = k;
  }
  return {
    /** Chips/dust at world cell coords for material `mat` (index or 'wood'). Gems also sparkle. */
    emitDig(px, py, mat, count = 6, reduced = false) {
      const idx = mat === 'wood' ? woodIdx : (MATERIALS[mat] ? mat : 255);
      const c = reduced ? Math.min(count, 3) : count;
      for (let i = 0; i < c; i++) add(px + (rnd() - 0.5) * 2, py + (rnd() - 0.5) * 2, (rnd() - 0.5) * 18, -4 - rnd() * 14, 0.35 + rnd() * 0.35, 1, idx, 0);
      if (MATERIALS[mat] && MATERIALS[mat].cls === 'gem') for (let i = 0; i < (reduced ? 2 : 6); i++) add(px + (rnd() - 0.5) * 4, py + (rnd() - 0.5) * 4, (rnd() - 0.5) * 8, -6 - rnd() * 8, 0.5 + rnd() * 0.4, 1, 255, 1);
    },
    /** Sparks (a hit that bounces off rock too hard to dig): a few bright, fast, short-lived flecks, not material dust. */
    emitSpark(px, py, count = 4, reduced = false) {
      const c = reduced ? Math.min(count, 2) : count;
      for (let i = 0; i < c; i++) add(px + (rnd() - 0.5), py + (rnd() - 0.5), (rnd() - 0.5) * 40, -6 - rnd() * 18, 0.15 + rnd() * 0.2, 1, 255, 3);
    },
    /** Steam puff (the drill jams): a few pale puffs rising. */
    emitSteam(px, py, reduced = false) {
      for (let i = 0; i < (reduced ? 3 : 7); i++) add(px + (rnd() - 0.5) * 3, py + (rnd() - 0.5) * 2, (rnd() - 0.5) * 8, -6 - rnd() * 8, 0.5 + rnd() * 0.4, 2, 255, 2);
    },
    /** Blast: up to 60 particles (16 with reduced motion): hot sparks at the middle, debris in the rock colour (gravel) flung out and falling. */
    emitBlast(px, py, r, reduced = false) {
      const nn = reduced ? 16 : 60, grav = MATERIALS.findIndex((m) => m.id === 'gravel');
      for (let i = 0; i < nn; i++) {
        const a = rnd() * Math.PI * 2, sp = (0.4 + rnd() * 0.9) * r * 3.2, hot = i % 3 === 0;
        add(px + Math.cos(a) * rnd() * r * 0.3, py + Math.sin(a) * rnd() * r * 0.3, Math.cos(a) * sp, Math.sin(a) * sp - 8, hot ? 0.2 + rnd() * 0.25 : 0.45 + rnd() * 0.5, hot ? 2 : 1, hot ? 255 : grav, hot ? 3 : 0);
      }
    },
    /** Add screen shake in cells (ignored when reduced). */
    shake(a, reduced) { if (!reduced) shakeAmp = Math.max(shakeAmp, a); },
    update(dt, reduced) {
      shakeAmp = Math.max(0, shakeAmp - dt * 3);
      for (let i = 0; i < n;) {
        life[i] -= dt;
        if (life[i] <= 0) { n--; x[i] = x[n]; y[i] = y[n]; vx[i] = vx[n]; vy[i] = vy[n]; life[i] = life[n]; size[i] = size[n]; col[i] = col[n]; kind[i] = kind[n]; continue; }
        vy[i] += (kind[i] === 2 ? -10 : 60) * dt; x[i] += vx[i] * dt; y[i] += vy[i] * dt; i++;
      }
    },
    /** Current shake offset in cells. */
    shakeOffset(out) { out.x = shakeAmp ? (rnd() - 0.5) * shakeAmp : 0; out.y = shakeAmp ? (rnd() - 0.5) * shakeAmp : 0; return out; },
    /** Draw with ctx; s = device px per cell; camX/camY in cells. */
    draw(ctx, camX, camY, s) {
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = kind[i] === 3 ? (life[i] > 0.2 ? '#fff6c0' : '#ffb030') : kind[i] === 2 ? 'rgba(235,242,248,0.85)' : kind[i] === 1 ? (((life[i] * 20) | 0) & 1 ? '#ffffff' : '#c8e8ff') : COLORS[col[i]];
        ctx.fillRect(Math.round((x[i] - camX) * s), Math.round((y[i] - camY) * s), Math.max(1, Math.round(size[i] * s)), Math.max(1, Math.round(size[i] * s)));
      }
    },
    get count() { return n; },
    /** Colour kinds of the live particles (tests). */
    kinds() { return Array.from(kind.slice(0, n)); },
  };
}
