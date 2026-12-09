// Sound effects engine (Web Audio, synthesized: no audio files). Lazily creates the AudioContext on the first user gesture (unlock()),
// has a master gain from the volume setting, a soft limiter, per-sound voice limiting, and the quiet drill hum loop.
// Everything is guarded: without AudioContext (node tests, old browsers) every call is a harmless no-op.
import { createLimiter } from './limiter.js';
import { SOUNDS } from './sounds.js';
import { noiseBuffer } from './synth.js';
import { audioSettings } from './settings.js';

export const volumeGain = (v) => 0.85 * v * v;                // perceptual curve: 60 % -> 0.31
export const DRILL_HUM = {                                    // the held tools: a low, smooth hum only (brown noise through a low-pass + a faint low sine)
  drill: { lp: 150, hp: 45, gain: 0.15, hum: 58, humGain: 0.05 },
  jackhammer: { lp: 190, hp: 50, gain: 0.15, hum: 66, humGain: 0.05 },
};
export const SFX_BUS = 2.5;                                   // the one-shot sounds go through this gain (the hum bypasses it and stays far quieter)
export const DRILL_FADE_IN = 0.18, DRILL_FADE_OUT = 0.22;      // time constants (s) of the slow fades

export function createSfx({ makeCtx = defaultCtx, clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), rnd = Math.random, settings = audioSettings } = {}) {
  const limiter = createLimiter();
  const stats = { triggered: {}, played: {}, unlocked: false, drillGain: 0, drillKind: null };
  let ctx = null, master = null, bus = null, hidden = false;
  let drill = null;            // { kind, src, hum, gain, nodes[] } while the loop is alive
  let wantLoop = null, killTimer = 0;

  const cfg = () => settings.get();
  const audible = () => !!ctx && !hidden && cfg().on && ctx.state !== 'closed';
  function applyMaster() { if (master) { const c = cfg(); master.gain.setTargetAtTime(c.on ? volumeGain(c.vol) : 0, ctx.currentTime, 0.03); } }

  function build() {
    if (ctx) return true;
    const C = makeCtx(); if (!C) return false;
    try {
      ctx = new C({ latencyHint: 'playback' });
      master = ctx.createGain(); master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();             // soft safety limiter
      comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = 0.005; comp.release.value = 0.2;
      master.connect(comp); bus = ctx.createGain(); bus.gain.value = SFX_BUS; bus.connect(master); comp.connect(ctx.destination);
      applyMaster(); stats.unlocked = true;
      const c0 = ctx; setTimeout(() => { try { noiseBuffer(c0, 'white'); noiseBuffer(c0, 'brown'); } catch (e) { /* */ } }, 0);   // build the noise buffers now (~10 ms), not on the first drill frame
      return true;
    } catch (e) { ctx = null; master = null; return false; }
  }
  /** Call from a user gesture (click / key / touch): creates and resumes the context. */
  function unlock() {
    if (hidden) return;
    try {
      if (!cfg().on) return;                                  // sound is off: do not even create (or wake) a context
      if (!build()) return;
      // no latch: a resume() made outside a real activation (touchstart) can stay pending, so every later gesture tries again
      if (ctx.state === 'suspended') Promise.resolve(ctx.resume()).then(applyMaster, () => {});
    } catch (e) { /* no sound */ }
  }
  function play(id, o = {}) {
    const def = SOUNDS[id]; if (!def) return false;
    if (!cfg().on) return false;
    stats.triggered[id] = (stats.triggered[id] || 0) + 1;
    if (!audible() || ctx.state !== 'running') return false;
    if (!limiter.allow(id, clock(), def.win, def.max, def.dur)) return false;
    try {
      def.play({ ctx, out: bus, t: ctx.currentTime + 0.005, rnd }, o);
      stats.played[id] = (stats.played[id] || 0) + 1; return true;
    } catch (e) { return false; }
  }

  // ---- the drill / jackhammer hum
  function startLoop(kind) {
    const D = DRILL_HUM[kind]; if (!D || !audible()) return;
    if (drill && drill.kind === kind) return;
    killLoop(true);
    try {
      const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 'brown'); src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = D.lp; lp.Q.value = 0.5;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = D.hp; hp.Q.value = 0.5;
      const g = ctx.createGain(); g.gain.value = 0;
      const hum = ctx.createOscillator(); hum.type = 'sine'; hum.frequency.value = D.hum;
      const hg = ctx.createGain(); hg.gain.value = D.humGain;
      src.connect(lp); lp.connect(hp); hp.connect(g); hum.connect(hg); hg.connect(g); g.connect(master);
      src.start(0, Math.random() * 2); hum.start();
      drill = { kind, src, hum, gain: g, level: D.gain };
    } catch (e) { drill = null; }
  }
  function killLoop(now) {
    clearTimeout(killTimer); killTimer = 0;
    const d = drill; drill = null; stats.drillGain = 0; stats.drillKind = null;
    if (!d) return;
    const stop = () => { try { d.src.stop(); d.hum.stop(); d.gain.disconnect(); } catch (e) { /* already stopped */ } };
    if (now) { try { d.gain.gain.cancelScheduledValues(ctx.currentTime); d.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02); } catch (e) { /* */ } setTimeout(stop, 120); } else stop();
  }
  /** kind: 'drill' | 'jackhammer' | null. Fades the hum in while the tool cuts and out when it stops. */
  function setLoop(kind) {
    if (kind === wantLoop && (kind === null || drill)) { return; }
    wantLoop = kind;
    if (!ctx) return;
    if (kind && cfg().drill && cfg().on && audible()) {
      clearTimeout(killTimer); killTimer = 0;
      startLoop(kind);
      if (drill) { drill.gain.gain.cancelScheduledValues(ctx.currentTime); drill.gain.gain.setTargetAtTime(drill.level, ctx.currentTime, DRILL_FADE_IN); stats.drillGain = drill.level; stats.drillKind = kind; }
    } else if (drill) {
      drill.gain.gain.cancelScheduledValues(ctx.currentTime); drill.gain.gain.setTargetAtTime(0, ctx.currentTime, DRILL_FADE_OUT); stats.drillGain = 0;
      if (!killTimer) killTimer = setTimeout(() => { killTimer = 0; if (!wantLoop) killLoop(false); }, 2500);   // fully faded: free the nodes
    }
  }

  function setHidden(h) {
    hidden = !!h;
    if (!ctx) return;
    if (hidden) { setLoop(null); killLoop(true); Promise.resolve(ctx.suspend && ctx.suspend()).catch(() => {}); }
    else if (cfg().on) Promise.resolve(ctx.resume && ctx.resume()).catch(() => {});
  }
  settings.subscribe(() => {
    if (!ctx) { unlock(); return; }                           // sound switched on in Asetukset (a click): create the context now
    applyMaster();
    const c = cfg();
    if (!c.on || !c.drill) { const k = wantLoop; setLoop(null); wantLoop = k; }
    else if (wantLoop) { const k = wantLoop; wantLoop = null; setLoop(k); }
    if (c.on && ctx.state === 'suspended' && !hidden) unlock();
  });

  return { play, unlock, setLoop, setHidden, stats, get ctx() { return ctx; }, get drillNode() { return drill; }, limiter };
}

function defaultCtx() { return typeof globalThis !== 'undefined' ? (globalThis.AudioContext || globalThis.webkitAudioContext || null) : null; }
export const sfx = createSfx();
