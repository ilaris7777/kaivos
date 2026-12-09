// Axial hex coordinates, pointy-top. DOM-free.
export const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const SQ3 = Math.sqrt(3);
export const key = (q, r) => q + ',' + r;
export function parseKey(k) { const [q, r] = k.split(',').map(Number); return { q, r }; }
export function neighbors(q, r) { return DIRS.map(([dq, dr]) => ({ q: q + dq, r: r + dr })); }
export function distance(a, b) {
  const dq = a.q - b.q, dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
export function toPixel(q, r, size) { return { x: size * SQ3 * (q + r / 2), y: size * 1.5 * r }; }
export function fromPixel(x, y, size) {
  const fq = (SQ3 / 3 * x - y / 3) / size, fr = (2 / 3 * y) / size;
  return round(fq, fr);
}
export function round(fq, fr) {
  const fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr), s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return { q: q + 0, r: r + 0 };
}
/** All hexes within radius d of (q,r). */
export function within(q, r, d) {
  const out = [];
  for (let dq = -d; dq <= d; dq++)
    for (let dr = Math.max(-d, -dq - d); dr <= Math.min(d, -dq + d); dr++) out.push({ q: q + dq, r: r + dr });
  return out;
}
/** Hexes exactly at distance d from (q,r). */
export function ring(q, r, d) {
  if (d === 0) return [{ q, r }];
  const out = [];
  let cq = q + DIRS[4][0] * d, cr = r + DIRS[4][1] * d;
  for (let i = 0; i < 6; i++) for (let j = 0; j < d; j++) {
    out.push({ q: cq, r: cr });
    cq += DIRS[i][0]; cr += DIRS[i][1];
  }
  return out;
}
/** Straight hex line from a to b inclusive. */
export function line(a, b) {
  const n = distance(a, b), out = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    out.push(round(a.q + (b.q - a.q) * t + 1e-6, a.r + (b.r - a.r) * t + 2e-6));
  }
  return out;
}
