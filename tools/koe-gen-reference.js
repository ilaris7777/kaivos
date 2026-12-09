// Pure, seeded mine generator (same code in Worker, main thread fallback and node tests).
// Material ids: 0 air, 1 soil, 2 clay, 3 sand*, 4 gravel*, 5 limestone, 6 granite, 7 coal, 8 iron, 9 bedrock (* granular)

export const MATS = [
  { id: 'air', color: null },
  { id: 'soil', color: '#8a5a34', granular: false },
  { id: 'clay', color: '#b8744a', granular: false },
  { id: 'sand', color: '#e8cf7a', granular: true },
  { id: 'gravel', color: '#9c9a92', granular: true },
  { id: 'limestone', color: '#cfc6b0', granular: false },
  { id: 'granite', color: '#8d8794', granular: false },
  { id: 'coal', color: '#2f2b2e', granular: false },
  { id: 'iron', color: '#c06a3e', granular: false },
  { id: 'bedrock', color: '#3a3542', granular: false },
];

export const GRANULAR = new Uint8Array(MATS.map(m => (m.granular ? 1 : 0)));

export function hash32(seed, x, y) {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(t) { return t * t * (3 - 2 * t); }

// Value noise in [0,1)
export function noise(seed, x, y, scale) {
  const fx = x / scale, fy = y / scale;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = smooth(fx - x0), ty = smooth(fy - y0);
  const v = (i, j) => hash32(seed, x0 + i, y0 + j) / 4294967296;
  return lerp(lerp(v(0, 0), v(1, 0), tx), lerp(v(0, 1), v(1, 1), tx), ty);
}

// 1 m = 4 cells. Surface is a gentle hill line around 24 cells from the top.
export function generate({ seed = 1, w = 512, h = 1400 } = {}) {
  const mat = new Uint8Array(w * h);
  const den = new Uint8Array(w * h);
  const surface = new Int16Array(w);
  for (let x = 0; x < w; x++) surface[x] = 24 + Math.round(noise(seed, x, 0, 40) * 10 - 5);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = y - surface[x]; // cells below local surface
      if (d < 0) continue;
      const m = d / 4; // metres
      let id;
      if (y >= h - 6 || x < 2 || x >= w - 2) id = 9;
      else if (m < 2.5) id = 1;
      else if (m < 8) id = noise(seed + 1, x, y, 14) > 0.62 ? 3 : 2;
      else if (m < 15) id = noise(seed + 2, x, y, 16) > 0.66 ? 3 : 4;
      else id = noise(seed + 3, x, y, 60) > 0.5 ? 6 : 5;
      // ore pockets in rock
      if (id >= 5 && id <= 6) {
        if (noise(seed + 4, x, y, 6) > 0.86) id = 7;
        else if (m > 18 && noise(seed + 5, x, y, 5) > 0.88) id = 8;
      }
      // caves from 9 m down
      if (id !== 9 && m > 9 && noise(seed + 6, x, y, 22) * 0.7 + noise(seed + 7, x, y, 7) * 0.3 > 0.72) continue;
      mat[i] = id;
      den[i] = 255;
    }
  }
  return { w, h, mat, den, surface };
}

// FNV-1a checksum for determinism tests
export function checksum(arr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < arr.length; i++) h = Math.imul(h ^ arr[i], 16777619) >>> 0;
  return h;
}
