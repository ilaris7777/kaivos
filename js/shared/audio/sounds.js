// The sound recipes. Each: play(env, o) with env = { ctx, out, t, rnd } and o = { gain (0..1 scale), ... }. `win` / `max`: at most `max` starts per `win` ms
// (voice limiting); `dur`: roughly how long it sounds. Everything is soft: lowpassed, short, no loud highs. Pitch and level vary a few % per play so repeats do not grate.
import { tone, noise, vary } from './synth.js';

const V = (e, x, p) => vary(e.rnd, x, p);
const G = (e, o, g) => g * (o && o.gain != null ? o.gain : 1) * V(e, 1, 0.1);

// pickaxe: a soft stone "tok"; soil is lower and duller, ore a brighter "tink", crystal a clear one
const hit = (e, o, { f, to, nz, lpf, tink = 0, tinkF = 0, g = 0.5 }) => {
  tone(e, { f0: V(e, f, 0.06), f1: to, dur: 0.09, gain: G(e, o, g), type: 'triangle', lp: 900 });
  noise(e, { type: 'lowpass', f0: lpf, f1: lpf * 0.5, dur: 0.07, gain: G(e, o, nz) });
  if (tink) { tone(e, { f0: V(e, tinkF, 0.05), dur: 0.16, gain: G(e, o, tink) }); tone(e, { f0: V(e, tinkF * 1.5, 0.05), dur: 0.1, gain: G(e, o, tink * 0.4), delay: 0.004 }); }
  tone(e, { f0: V(e, 330, 0.1), f1: 520, dur: 0.05, gain: G(e, o, 0.1), delay: 0.03 });             // the soft "pop" of the cell breaking
};
export const SOUNDS = {
  pickSoil:  { win: 80, max: 2, dur: 0.15, play: (e, o) => hit(e, o, { f: 120, to: 70, nz: 0.35, lpf: 450, g: 0.5 }) },
  pickStone: { win: 80, max: 2, dur: 0.15, play: (e, o) => hit(e, o, { f: 190, to: 110, nz: 0.25, lpf: 1100, g: 0.45 }) },
  pickOre:   { win: 80, max: 2, dur: 0.25, play: (e, o) => hit(e, o, { f: 200, to: 120, nz: 0.18, lpf: 1300, g: 0.35, tink: 0.09, tinkF: 1250 }) },
  pickGem:   { win: 80, max: 2, dur: 0.3,  play: (e, o) => hit(e, o, { f: 210, to: 130, nz: 0.15, lpf: 1400, g: 0.3, tink: 0.1, tinkF: 1760 }) },
  wood:      { win: 80, max: 2, dur: 0.15, play: (e, o) => { tone(e, { f0: V(e, 260, 0.08), f1: 170, dur: 0.08, gain: G(e, o, 0.5), type: 'triangle', lp: 800 }); noise(e, { type: 'bandpass', f0: 700, q: 1, dur: 0.05, gain: G(e, o, 0.2) }); } },
  shovel:    { win: 100, max: 2, dur: 0.3, play: (e, o) => { noise(e, { type: 'bandpass', f0: V(e, 500, 0.1), f1: 1100, q: 0.8, dur: 0.2, gain: G(e, o, 0.3), attack: 0.06 }); tone(e, { f0: 100, f1: 65, dur: 0.1, gain: G(e, o, 0.3), delay: 0.05, lp: 500 }); } },
  // wedge and sledge (chunk 12): a dull metal "tonk" on the wedge (a low triangle with a quiet ring, lowpassed); the split is a low crack + a short gravel rush
  wedgeTap:  { win: 150, max: 1, dur: 0.25, play: (e, o) => { tone(e, { f0: V(e, 240, 0.05), f1: 170, dur: 0.1, gain: G(e, o, 0.4), type: 'triangle', lp: 900 }); tone(e, { f0: V(e, 620 + 60 * (o.n || 0), 0.03), dur: 0.16, gain: G(e, o, 0.05), delay: 0.01 }); } },
  wedgeSplit:{ win: 300, max: 1, dur: 0.7, play: (e, o) => { tone(e, { f0: V(e, 120, 0.05), f1: 55, dur: 0.3, gain: G(e, o, 0.45), lp: 400 }); noise(e, { type: 'lowpass', f0: 900, f1: 200, dur: 0.5, gain: G(e, o, 0.22), attack: 0.02, delay: 0.04 }); } },
  bounce:    { win: 150, max: 1, dur: 0.12, play: (e, o) => tone(e, { f0: V(e, 150, 0.06), f1: 100, dur: 0.08, gain: G(e, o, 0.3), type: 'triangle', lp: 600 }) },
  // a pickup blip: rarer = a little higher; Epic gets a quiet sparkle on top
  blip:      { win: 120, max: 2, dur: 0.25, play: (e, o) => { const f = V(e, o.f || 660, 0.03); tone(e, { f0: f, f1: f * 1.04, dur: 0.12, gain: G(e, o, 0.22) }); if (o.sparkle) tone(e, { f0: f * 2, dur: 0.18, gain: G(e, o, 0.06), delay: 0.04 }); } },
  chime:     { win: 400, max: 1, dur: 1.2, play: (e, o) => { const s = o.base || 784; [1, 1.26, 1.5].forEach((r, i) => { tone(e, { f0: V(e, s * r, 0.01), dur: 0.9, gain: G(e, o, 0.08), attack: 0.01, delay: i * 0.11 }); tone(e, { f0: s * r * 2, dur: 0.5, gain: G(e, o, 0.02), delay: i * 0.11 }); }); } },
  full:      { win: 500, max: 1, dur: 0.4, play: (e, o) => { tone(e, { f0: V(e, 230, 0.03), f1: 215, dur: 0.12, gain: G(e, o, 0.22), type: 'triangle', lp: 700 }); tone(e, { f0: V(e, 190, 0.03), f1: 175, dur: 0.14, gain: G(e, o, 0.22), type: 'triangle', lp: 700, delay: 0.14 }); } },
  step:      { win: 120, max: 1, dur: 0.08, play: (e, o) => noise(e, { type: 'lowpass', f0: V(e, 380, 0.15), f1: 200, dur: 0.06, gain: G(e, o, 0.05) }) },
  land:      { win: 150, max: 1, dur: 0.25, play: (e, o) => { tone(e, { f0: 95, f1: 48, dur: 0.18, gain: G(e, o, 0.5), lp: 300 }); noise(e, { type: 'lowpass', f0: 320, f1: 120, dur: 0.12, gain: G(e, o, 0.2) }); } },
  ladder:    { win: 100, max: 1, dur: 0.06, play: (e, o) => noise(e, { type: 'bandpass', f0: V(e, 1000, 0.12), q: 2, dur: 0.03, gain: G(e, o, 0.05) }) },
  charge:    { win: 150, max: 1, dur: 0.1, play: (e, o) => { tone(e, { f0: V(e, 220, 0.05), f1: 150, dur: 0.07, gain: G(e, o, 0.3), type: 'triangle', lp: 600 }); } },
  fuse:      { win: 250, max: 1, dur: 0.3, play: (e, o) => noise(e, { type: 'bandpass', f0: V(e, 1800, 0.08), q: 0.8, dur: 0.28, gain: G(e, o, 0.03), attack: 0.05 }) },
  // explosion: a low muffled boom, nothing above ~300 Hz; `gain` carries the distance falloff
  boom:      { win: 300, max: 2, dur: 1.4, play: (e, o) => { tone(e, { f0: V(e, 75, 0.06), f1: 30, dur: 0.9, gain: G(e, o, 0.4), attack: 0.01 }); noise(e, { type: 'lowpass', f0: 380, f1: 70, q: 0.5, dur: 1.2, gain: G(e, o, 0.28), attack: 0.01 }); tone(e, { f0: 48, f1: 28, dur: 1.2, gain: G(e, o, 0.2), delay: 0.04 }); } },
  hookFire:  { win: 150, max: 1, dur: 0.2, play: (e, o) => noise(e, { type: 'bandpass', f0: V(e, 600, 0.1), f1: 1500, q: 0.9, dur: 0.14, gain: G(e, o, 0.14), attack: 0.03 }) },
  hookHit:   { win: 150, max: 1, dur: 0.3, play: (e, o) => { tone(e, { f0: V(e, 230, 0.05), f1: 140, dur: 0.09, gain: G(e, o, 0.4), type: 'triangle', lp: 700 }); tone(e, { f0: V(e, 880, 0.04), dur: 0.2, gain: G(e, o, 0.06), delay: 0.01 }); } },
  jam:       { win: 800, max: 1, dur: 0.4, play: (e, o) => { tone(e, { f0: 110, f1: 55, dur: 0.3, gain: G(e, o, 0.5), lp: 350 }); noise(e, { type: 'lowpass', f0: 250, f1: 90, dur: 0.2, gain: G(e, o, 0.2) }); } },
  sell:      { win: 120, max: 2, dur: 0.4, play: (e, o) => { tone(e, { f0: V(e, 1568, 0.02), dur: 0.2, gain: G(e, o, 0.1) }); tone(e, { f0: V(e, 2093, 0.02), dur: 0.26, gain: G(e, o, 0.08), delay: 0.06 }); } },
  buy:       { win: 150, max: 1, dur: 0.3, play: (e, o) => { tone(e, { f0: V(e, 330, 0.03), f1: 250, dur: 0.07, gain: G(e, o, 0.25), type: 'triangle', lp: 800 }); tone(e, { f0: V(e, 1319, 0.02), dur: 0.2, gain: G(e, o, 0.08), delay: 0.05 }); } },
  upgrade:   { win: 300, max: 1, dur: 0.6, play: (e, o) => { tone(e, { f0: 523, dur: 0.18, gain: G(e, o, 0.16), type: 'triangle', lp: 2500 }); tone(e, { f0: 784, dur: 0.4, gain: G(e, o, 0.16), type: 'triangle', lp: 2500, delay: 0.13 }); } },
  claim:     { win: 400, max: 1, dur: 1.0, play: (e, o) => { tone(e, { f0: 587, dur: 0.5, gain: G(e, o, 0.13) }); tone(e, { f0: 880, dur: 0.7, gain: G(e, o, 0.13), delay: 0.12 }); } },
  build:     { win: 120, max: 2, dur: 0.25, play: (e, o) => { tone(e, { f0: V(e, 200, 0.06), f1: 130, dur: 0.09, gain: G(e, o, 0.45), type: 'triangle', lp: 700 }); noise(e, { type: 'lowpass', f0: 600, dur: 0.05, gain: G(e, o, 0.15) }); } },
  bridge:    { win: 600, max: 1, dur: 1.3, play: (e, o) => { for (let i = 0; i < 3; i++) tone(e, { f0: V(e, 190, 0.06), f1: 125, dur: 0.09, gain: G(e, o, 0.4), type: 'triangle', lp: 700, delay: i * 0.12 }); tone(e, { f0: 659, dur: 0.6, gain: G(e, o, 0.1), delay: 0.4 }); tone(e, { f0: 988, dur: 0.8, gain: G(e, o, 0.1), delay: 0.5 }); } },
  scan:      { win: 400, max: 1, dur: 0.7, play: (e, o) => { tone(e, { f0: 440, dur: 0.6, gain: G(e, o, 0.1) }); } },
  // timed levels (0.43): the last-10-s tick is a soft wooden tock (it repeats 10 times, so it stays dull and quiet); the cache countdown "3 - 2 - 1" is a soft
  // sine beep and "Kaiva!" a higher two-note one; entering a level is a low airy whoosh with one soft note (not for a cache: its countdown beeps start at once); the clock running out two falling notes; an emptied cache three rising ones
  tick:      { win: 400, max: 1, dur: 0.06, play: (e, o) => tone(e, { f0: V(e, 1150, 0.02), f1: 900, dur: 0.04, gain: G(e, o, 0.07), type: 'triangle', lp: 1800 }) },
  count:     { win: 400, max: 1, dur: 0.2, play: (e, o) => tone(e, { f0: 523, dur: 0.16, gain: G(e, o, 0.1), attack: 0.006 }) },
  go:        { win: 400, max: 1, dur: 0.45, play: (e, o) => { tone(e, { f0: 659, dur: 0.14, gain: G(e, o, 0.1) }); tone(e, { f0: 988, dur: 0.3, gain: G(e, o, 0.1), delay: 0.1 }); } },
  enter:     { win: 800, max: 1, dur: 0.6, play: (e, o) => { noise(e, { type: 'bandpass', f0: 900, f1: 300, q: 0.7, dur: 0.45, gain: G(e, o, 0.05), attack: 0.12 }); tone(e, { f0: 392, dur: 0.5, gain: G(e, o, 0.06), attack: 0.03, delay: 0.12 }); } },
  timeUp:    { win: 800, max: 1, dur: 0.7, play: (e, o) => { tone(e, { f0: 523, dur: 0.22, gain: G(e, o, 0.12), type: 'triangle', lp: 1500 }); tone(e, { f0: 392, dur: 0.45, gain: G(e, o, 0.12), type: 'triangle', lp: 1500, delay: 0.2 }); } },
  fanfare:   { win: 800, max: 1, dur: 0.9, play: (e, o) => { [523, 659, 784].forEach((f, i) => tone(e, { f0: f, dur: i === 2 ? 0.55 : 0.18, gain: G(e, o, 0.1), type: 'triangle', lp: 2500, delay: i * 0.1 })); } },
  click:     { win: 60, max: 1, dur: 0.05, play: (e, o) => tone(e, { f0: V(e, 880, 0.05), f1: 700, dur: 0.03, gain: G(e, o, 0.05) }) },
};
