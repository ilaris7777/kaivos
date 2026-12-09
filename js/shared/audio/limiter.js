// Voice limiting for the sound effects. Pure (no Web Audio): the same sound id may start at most `max` times per `win` ms,
// and at most `cap` sounds may be alive at once. Times are plain numbers (ms), so tests drive them by hand.
export function createLimiter() {
  const hist = new Map();     // id -> start times (ms) inside the last window
  let live = [];              // end times (ms) of the sounds still sounding
  return {
    /** true = the sound may start now (and is recorded); false = drop it. */
    allow(id, now, win = 60, max = 2, dur = 0.3, cap = 24) {
      live = live.filter((e) => e > now);
      if (live.length >= cap) return false;
      let h = hist.get(id);
      if (!h) hist.set(id, h = []);
      while (h.length && now - h[0] >= win) h.shift();
      if (h.length >= max) return false;
      h.push(now); live.push(now + dur * 1000);
      return true;
    },
    reset() { hist.clear(); live = []; },
    get liveCount() { return live.length; },
  };
}
