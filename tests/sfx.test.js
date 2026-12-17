import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../js/shared/audio/limiter.js';
import { createAudioSettings, loadAudioSettings, AUDIO_DEFAULTS } from '../js/shared/audio/settings.js';
import { createSfx, volumeGain, DRILL_HUM } from '../js/shared/audio/sfx.js';
import { sfx } from '../js/shared/audio/sfx.js';
import { SOUNDS } from '../js/shared/audio/sounds.js';
import { createObserver } from '../js/shared/audio/observe.js';
import { digSound, pickupBlip, blastGain, initAudio, createBlipGate, BLIP_GAP } from '../js/shared/audio/wire.js';
import { MAT_INDEX } from '../js/mine/data/materials.js';

// A recording fake AudioContext: every node is a Proxy that accepts any call / property and counts oscillator + buffer-source starts.
function fakeCtxClass(log) {
  const node = (kind) => {
    const param = () => new Proxy({ value: 0 }, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
    const t = { kind, started: 0, gain: param(), frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() };
    return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (k === 'start' ? () => { log.starts++; } : () => {})), set: (o, k, v) => { o[k] = v; return true; } });
  };
  return class {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 8000; this.destination = node('dest'); log.ctx++; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createGain() { return node('gain'); } createOscillator() { return node('osc'); } createBiquadFilter() { return node('bq'); } createDynamicsCompressor() { return node('comp'); } createBufferSource() { return node('src'); }
    createBuffer(c, n) { return { getChannelData: () => new Float32Array(n), length: n }; }
  };
}
const mk = (opts = {}) => {
  const log = { ctx: 0, starts: 0 }, store = {}, settings = createAudioSettings((k, d) => (k in store ? store[k] : d), (k, v) => { store[k] = v; });
  let now = 0;
  const s = createSfx({ makeCtx: () => fakeCtxClass(log), clock: () => now, rnd: () => 0.5, settings, ...opts });
  return { s, log, store, settings, tick: (ms) => { now += ms; } };
};

test('module loads in node and everything is a no-op without AudioContext', () => {
  assert.equal(typeof globalThis.AudioContext, 'undefined');
  assert.equal(sfx.play('pickStone'), false);
  sfx.unlock(); sfx.setLoop('drill'); sfx.setLoop(null); sfx.setHidden(true); sfx.setHidden(false);
  assert.equal(sfx.ctx, null);
  assert.equal(initAudio(), null);          // no window / document
});

test('limiter: same id limited per window, window slides, global cap', () => {
  const L = createLimiter();
  let ok = 0; for (let i = 0; i < 10; i++) if (L.allow('a', i * 5, 60, 2)) ok++;
  assert.equal(ok, 2);                                   // 10 triggers in 50 ms -> 2
  assert.equal(L.allow('a', 70, 60, 2), true);           // the window has moved on
  assert.equal(L.allow('b', 10, 60, 1), true);           // other ids are independent
  const C = createLimiter(); let n = 0; for (let i = 0; i < 40; i++) if (C.allow('x' + i, 0, 60, 1, 1, 24)) n++;
  assert.equal(n, 24);                                   // never more than 24 live voices
  assert.equal(C.allow('late', 2000, 60, 1, 1, 24), true); // they end
});

test('settings: defaults, clamping, persistence and notifications', () => {
  assert.deepEqual(AUDIO_DEFAULTS, { on: true, vol: 0.6, drill: true });
  const store = {}, S = createAudioSettings((k, d) => (k in store ? store[k] : d), (k, v) => { store[k] = v; });
  assert.deepEqual(S.get(), AUDIO_DEFAULTS);
  let calls = 0; S.subscribe(() => calls++);
  S.set('on', false); S.set('vol', 1.7); S.set('drill', false); S.set('vol', 1); S.set('nope', 1);
  assert.equal(calls, 3);                                // the repeated value and the unknown key notify nobody
  assert.deepEqual(S.get(), { on: false, vol: 1, drill: false });
  assert.deepEqual(loadAudioSettings((k, d) => (k in store ? store[k] : d)), { on: false, vol: 1, drill: false });   // a "reload"
  assert.deepEqual(loadAudioSettings(() => 'garbage'), { on: true, vol: 0.6, drill: true });
  assert.deepEqual(loadAudioSettings((k) => (k === 'audio.vol' ? 9 : undefined)).vol, 1);
});

test('engine: lazy context, plays after unlock, throttles rapid triggers, muted when off or hidden', async () => {
  const { s, log, settings, tick } = mk();
  assert.equal(log.ctx, 0); assert.equal(s.play('pickStone'), false);       // nothing before a gesture
  s.unlock(); await Promise.resolve(); await Promise.resolve();
  assert.equal(log.ctx, 1);
  let played = 0; for (let i = 0; i < 20; i++) { tick(2); if (s.play('pickStone')) played++; }
  assert.equal(played, 2);                                                  // 20 hits in 40 ms
  tick(500); assert.equal(s.play('pickStone'), true);
  settings.set('on', false); tick(500);
  assert.equal(s.play('pickStone'), false);                                 // off: silent
  settings.set('on', true); tick(500); assert.equal(s.play('pickStone'), true);
  s.setHidden(true); tick(500); assert.equal(s.play('pickStone'), false);   // hidden tab: muted
  s.setHidden(false); await Promise.resolve(); tick(500); assert.equal(s.play('pickStone'), true);
  assert.equal(s.play('doesNotExist'), false);
});

test('engine: nothing is created when sound is off', () => {
  const { s, log, settings } = mk(); settings.set('on', false); s.unlock(); assert.equal(log.ctx, 0);
});

test('drill hum: quiet by design, follows the setting and fades out', async () => {
  for (const k of Object.keys(DRILL_HUM)) { assert.ok(DRILL_HUM[k].lp <= 200); assert.ok(DRILL_HUM[k].gain <= 0.6); assert.ok(DRILL_HUM[k].hum < 100); }
  const { s, settings } = mk(); s.unlock(); await Promise.resolve(); await Promise.resolve();
  s.setLoop('drill'); assert.ok(s.drillNode); assert.ok(s.stats.drillGain > 0 && s.stats.drillGain <= 0.6);
  s.setLoop(null); assert.equal(s.stats.drillGain, 0);
  s.setLoop('jackhammer'); assert.equal(s.stats.drillKind, 'jackhammer');
  settings.set('drill', false); assert.equal(s.stats.drillGain, 0);
  s.setLoop('drill'); assert.equal(s.stats.drillGain, 0);                    // Poran ääni off: no hum at all
  settings.set('drill', true); s.setLoop('drill'); assert.ok(s.stats.drillGain > 0);
  assert.ok(volumeGain(0.6) < 0.35 && volumeGain(0) === 0 && volumeGain(1) <= 0.85);
});

test('every sound recipe runs against the fake context without throwing and drills have no per-hit sound', async () => {
  const { s, tick } = mk(); s.unlock(); await Promise.resolve(); await Promise.resolve();
  for (const id of Object.keys(SOUNDS)) { tick(1000); assert.equal(s.play(id, { f: 700, base: 800, sparkle: true, gain: 0.5 }), true, id); }
  assert.equal(digSound('drill', MAT_INDEX.soil) !== null, true);            // (hold hits are filtered by the 'dig' handler: e.hold)
});

test('cue mapping: dig sound by tool and material, pickup blips by rarity, blast distance', () => {
  assert.equal(digSound('shovel', MAT_INDEX.soil), 'shovel');
  assert.equal(digSound('axe', MAT_INDEX.soil), 'wood'); assert.equal(digSound('pickaxe', 'wood'), 'wood');
  assert.equal(digSound('pickaxe', MAT_INDEX.soil), 'pickSoil');
  assert.equal(pickupBlip(MAT_INDEX.soil, 'pickaxe'), null);
  assert.equal(pickupBlip('rope', 'pickaxe'), null);
  const ids = Object.keys(MAT_INDEX), byR = {};
  for (const id of ids) { const b = pickupBlip(MAT_INDEX[id], 'pickaxe'); if (b) byR[id] = b; }
  assert.ok(Object.values(byR).some((b) => b.id === 'chime'));              // Legendary: a chime
  assert.ok(Math.max(...Object.values(byR).filter((b) => b.id === 'blip').map((b) => b.f)) > Math.min(...Object.values(byR).filter((b) => b.id === 'blip').map((b) => b.f)));
  assert.ok(blastGain(0) === 1 && blastGain(500) === 0.2 && blastGain(20) < blastGain(5));
});

test('pickup sounds are gated per material: a long dig through one vein pings about once per BLIP_GAP s', () => {
  const g = createBlipGate(); let n = 0;
  for (let t = 0; t < 60; t += 0.5) if (g(7, 'blip', false, t)) n++;          // pickaxe hit every 0.5 s on the same ore
  assert.ok(n <= Math.ceil(60 / BLIP_GAP.pick) && n >= 30, String(n));
  assert.equal(g(8, 'blip', false, 60), true);                               // another material sounds at once
  let d = 0; for (let t = 0; t < 60; t += 0.25) if (g(9, 'blip', true, t)) d++;  // drill batches every 0.25 s
  assert.ok(d <= Math.ceil(60 / BLIP_GAP.hold), String(d));
  let c = 0; for (let t = 0; t < 30; t += 0.25) if (g(10, 'chime', true, t)) c++;
  assert.ok(c <= Math.ceil(30 / BLIP_GAP.chime), String(c));
});

test('observer: landing, steps, ladder, hook, jam, and the hold-tool loop with a gap hysteresis', () => {
  const o = createObserver(), P = { x: 10, y: 10, vy: 0, onGround: true, climbing: false };
  const ids = (r) => r.cues.map((c) => c.id);
  o.step({ ...P }, 'pickaxe', 0.016);
  let all = []; for (let i = 1; i <= 40; i++) all.push(...ids(o.step({ ...P, x: 10 + i * 0.4 }, 'pickaxe', 0.016)));
  assert.equal(all.filter((x) => x === 'step').length, 5);   // a step every 7 frames of 0.4 cells
  o.step({ ...P, onGround: false, vy: 40 }, 'pickaxe', 0.016);
  const r = o.step({ ...P, onGround: true, vy: 0 }, 'pickaxe', 0.016);
  assert.deepEqual(ids(r), ['land']); assert.ok(r.cues[0].gain > 0.4);
  o.reset(); o.step({ ...P, climbing: true, onGround: false }, 'pickaxe', 0.016);
  let l = 0; for (let i = 1; i <= 10; i++) l += ids(o.step({ ...P, climbing: true, onGround: false, y: 10 - i * 0.5 }, 'pickaxe', 0.016)).filter((x) => x === 'ladder').length;
  assert.equal(l, 3);
  o.reset(); o.step({ ...P }, 'hook', 0.016);
  assert.deepEqual(ids(o.step({ ...P, hookFire: 0.3 }, 'hook', 0.016)), ['hookFire']);
  assert.deepEqual(ids(o.step({ ...P, hookFire: 0.2, hook: { cx: 1 } }, 'hook', 0.016)), ['hookHit']);
  o.reset(); o.step({ ...P }, 'drill', 0.016);
  assert.deepEqual(ids(o.step({ ...P, jam: true }, 'drill', 0.016)), ['jam']);
  assert.deepEqual(ids(o.step({ ...P, jam: true }, 'drill', 0.016)), []);   // one thunk, not an alarm
  o.reset();
  assert.equal(o.step({ ...P, holding: true }, 'drill', 0.016).loop, 'drill');
  assert.equal(o.step({ ...P, holding: false }, 'drill', 0.1).loop, 'drill');   // short gap: still humming
  assert.equal(o.step({ ...P, holding: false }, 'drill', 0.15).loop, null);
  assert.equal(o.step({ ...P, holding: true }, 'pickaxe', 0.016).loop, null);   // other tools never hum
  assert.equal(o.step({ ...P, holding: true }, 'drill', 0.016, false).loop, null);   // behind a menu
});

test('timed-level sounds (0.43) exist, and the 10-s tick can never chatter', () => {
  for (const id of ['tick', 'count', 'go', 'enter', 'timeUp', 'fanfare']) assert.equal(typeof SOUNDS[id].play, 'function', id);
  const { s, tick } = mk(); s.unlock(); tick(10);
  return Promise.resolve().then(() => {
    let n = 0; for (let i = 0; i < 20; i++) { if (s.play('tick')) n++; tick(50); }   // 20 triggers in 1 s
    assert.ok(n >= 2 && n <= 3, 'tick plays at most once per 400 ms, got ' + n);
  });
});
