// LRU of per-chunk canvases for the renderer (pure bookkeeping, DOM-free: `make` creates a canvas). At most `max` canvases are alive (192 x 64 KB ≈ 12 MB);
// asking for another one recycles the least recently used canvas that was not touched this frame, and tells the caller which chunk lost it (its raster and
// spark list are dropped by the caller and made again on demand). Chunks touched in the current frame are never evicted: a view with more chunks than `max`
// (a huge window at a small zoom) exceeds the cap by exactly the missing amount rather than flickering.
export const MAX_CHUNK_CANVASES = 192;

/** The cap for a view of `visible` chunks: 192, or 1.3 x the view when that is bigger (a huge window / small zoom keeps its margin for scrolling). */
export const maxFor = (visible) => Math.max(MAX_CHUNK_CANVASES, Math.ceil((visible | 0) * 1.3));

export function createChunkCache(n, make, max = MAX_CHUNK_CANVASES) {
  const base = max;
  let cv = new Array(n).fill(null), used = new Uint32Array(n);
  const live = [];                 // keys that own a canvas
  let frame = 1;
  return {
    get max() { return max; },
    /** The renderer reports how many chunks the view covers (on resize / zoom / every frame): max = max(base, ceil(visible x 1.3)). */
    setVisible(visible) { max = Math.max(base, Math.ceil((visible | 0) * 1.3)); },
    get count() { return live.length; },
    /** Grow the key space (the mine got deeper); existing canvases stay. */
    ensure(m) { if (m <= cv.length) return; const c2 = new Array(m).fill(null), u2 = new Uint32Array(m); for (let i = 0; i < cv.length; i++) c2[i] = cv[i]; u2.set(used); cv = c2; used = u2; },
    /** New frame; when more canvases are alive than `max` (a big view last frame), the ones not used in the previous frame are freed so the count shrinks back. Returns the freed keys. */
    beginFrame() {
      frame++;
      const freed = [];
      for (let i = live.length - 1; i >= 0 && live.length > max; i--) {
        const k = live[i];
        if (used[k] !== frame - 1) { freed.push(k); cv[k] = null; live[i] = live[live.length - 1]; live.pop(); }
      }
      return freed;
    },
    touch(k) { used[k] = frame; },
    get(k) { return cv[k]; },
    /** The canvas of chunk k (made or recycled). evicted = the chunk it was taken from, or -1. */
    acquire(k) {
      if (cv[k]) { used[k] = frame; return { canvas: cv[k], evicted: -1 }; }
      let evicted = -1, canvas = null;
      if (live.length >= max) {
        let best = -1, bi = -1;
        for (let i = 0; i < live.length; i++) { const u = used[live[i]]; if (u !== frame && (best < 0 || u < best)) { best = u; bi = i; } }
        if (bi >= 0) { evicted = live[bi]; canvas = cv[evicted]; cv[evicted] = null; live[bi] = live[live.length - 1]; live.pop(); }
      }
      if (!canvas) canvas = make();
      cv[k] = canvas; live.push(k); used[k] = frame;
      return { canvas, evicted };
    },
    /** Free everything (renderer destroy); returns the canvases so the caller can shrink them. */
    clear() { const all = live.map((k) => cv[k]); cv.fill(null); live.length = 0; return all; },
  };
}
