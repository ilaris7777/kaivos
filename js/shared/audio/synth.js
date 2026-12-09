// Tiny Web Audio synth helpers: enveloped tones and filtered noise bursts. Every helper takes an `env`
// { ctx, out, t, rnd } (context, destination node, start time in seconds, random 0..1) and schedules everything up front.
const bufs = new WeakMap();
export function noiseBuffer(ctx, kind = 'white') {
  let m = bufs.get(ctx); if (!m) bufs.set(ctx, m = {});
  if (m[kind]) return m[kind];
  const len = Math.floor(ctx.sampleRate * (kind === 'brown' ? 4 : 1)), b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
  if (kind === 'white') for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  else {                                                         // brown noise (leaky random walk), cross-faded at the seam so the loop never clicks
    let a = 0; for (let i = 0; i < len; i++) { a = a * 0.995 + (Math.random() * 2 - 1) * 0.1; d[i] = a; }
    const xf = Math.floor(len * 0.1);
    for (let i = 0; i < xf; i++) { const k = i / xf; d[i] = d[i] * k + d[len - xf + i] * (1 - k); }
    const n = len - xf; let pk = 0, mean = 0; for (let i = 0; i < n; i++) mean += d[i]; mean /= n;
    for (let i = 0; i < n; i++) { d[i] -= mean; pk = Math.max(pk, Math.abs(d[i])); }
    const out = ctx.createBuffer(1, n, ctx.sampleRate), od = out.getChannelData(0); for (let i = 0; i < n; i++) od[i] = d[i] / (pk || 1);
    m[kind] = out; return out;
  }
  return (m[kind] = b);
}
/** a +-pct random spread around x (pct 0.08 = +-8 %) */
export const vary = (rnd, x, pct = 0.08) => x * (1 + (rnd() * 2 - 1) * pct);

function envelope(g, t, peak, attack, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
/** A pitched tone: f0 -> f1 glide, soft attack, exponential decay. */
export function tone(env, { f0, f1 = f0, dur = 0.1, gain = 0.3, attack = 0.004, type = 'sine', delay = 0, lp = 0 }) {
  const { ctx, out, rnd } = env, t = env.t + delay;
  const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type;
  o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  envelope(g, t, gain, attack, dur);
  let n = o; if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; o.connect(f); n = f; }
  n.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
  void rnd;
}
/** A filtered noise burst. type: lowpass | bandpass | highpass; the cutoff glides f0 -> f1. */
export function noise(env, { type = 'lowpass', f0 = 500, f1 = f0, q = 0.7, dur = 0.1, gain = 0.3, attack = 0.004, delay = 0 }) {
  const { ctx, out } = env, t = env.t + delay;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuffer(ctx); s.loop = true; f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  envelope(g, t, gain, attack, dur);
  s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 0.5);   // looped: a random offset + a long burst (boom 1.2 s) never runs off the 1 s buffer s.stop(t + dur + 0.02);
}
