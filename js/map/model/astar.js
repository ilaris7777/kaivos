// A* over hexes for which passable(q, r) is true. Split out of travel.js so mapApi.js (pathOf) can use it without an import cycle.
import { neighbors, distance, key } from './hex.js';

const MAX_NODES = 2000;

// Minimal binary min-heap keyed on node.f.
function heapPush(h, n) {
  h.push(n);
  let i = h.length - 1;
  while (i > 0) { const p = (i - 1) >> 1; if (h[p].f <= h[i].f) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
}
function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < h.length && h[l].f < h[m].f) m = l;
      if (r < h.length && h[r].f < h[m].f) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]]; i = m;
    }
  }
  return top;
}

/** A* over passable hexes. Returns hexes from (excluding) `from` to (including) `to`; [] if unreachable or from===to. */
export function astar(passable, from, to) {
  if (from.q === to.q && from.r === to.r) return [];
  if (!passable(to.q, to.r)) return [];
  const open = [{ q: from.q, r: from.r, g: 0, f: distance(from, to) }];
  const best = new Map([[key(from.q, from.r), 0]]);
  const prev = new Map();
  const closed = new Set();
  let expanded = 0;
  while (open.length && expanded < MAX_NODES) {
    const cur = heapPop(open);
    const ck = key(cur.q, cur.r);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.q === to.q && cur.r === to.r) {
      const out = [];
      let k = ck;
      while (k !== key(from.q, from.r)) {
        const [q, r] = k.split(',').map(Number);
        out.push({ q, r });
        k = prev.get(k);
      }
      return out.reverse();
    }
    expanded++;
    for (const n of neighbors(cur.q, cur.r)) {
      const nk = key(n.q, n.r);
      if (closed.has(nk) || !passable(n.q, n.r)) continue;
      const g = cur.g + 1;
      if (g < (best.get(nk) ?? Infinity)) {
        best.set(nk, g); prev.set(nk, ck);
        heapPush(open, { q: n.q, r: n.r, g, f: g + distance(n, to) });
      }
    }
  }
  return [];
}
